const { test } = require('node:test');
const assert = require('node:assert/strict');
const { selectionGeometry, resultGeometry, parseBatch } = require('../src/snip-layout.cjs');
const { textRegions, mergeWinOcrResults } = require('../src/ocr.cjs');
const { selectWinOcrLanguages } = require('../src/win-ocr.cjs');

test('a selection maps from physical pixels to desktop coordinates on a scaled secondary monitor', () => {
  const display = { x: -1280, y: 160, width: 1280, height: 800 };
  const selection = selectionGeometry([0.25, 0.8, 0.75, 0.975], display, { width: 1600, height: 1000 });
  assert.deepEqual(selection, {
    crop: { x: 400, y: 800, width: 800, height: 175 },
    region: { x: -960, y: 800, width: 640, height: 140 }
  });
  const preview = resultGeometry(selection.region, display);
  assert.deepEqual(preview.bounds, { x: -960, y: 760, width: 640, height: 180 });
  assert.deepEqual(preview.picture, { x: 0, y: 40, width: 640, height: 140 });
  assert.equal(selectionGeometry([0.75, 0.75, 0.25, 0.25], display, { width: 1600, height: 1000 }), null);
});

test('a narrow region near a screen edge keeps its original position and the toolbar on-screen', () => {
  const preview = resultGeometry({ x: 1220, y: 28, width: 48, height: 30 }, { x: 0, y: 0, width: 1280, height: 720 });
  assert.equal(preview.bounds.x + preview.picture.x, 1220);
  assert.equal(preview.bounds.y + preview.picture.y, 28);
  assert.equal(preview.bounds.x + preview.bounds.width, 1280);
  assert.equal(preview.toolbar.y, 34);
});

test('OCR joins wrapped text and separates text across large vertical gaps', () => {
  const line = (text, y) => ({ text, bbox: { x0: 20, x1: 200, y0: y, y1: y + 15 } });
  const regions = textRegions([{ paragraphs: [{ lines: [line('Wrap this', 10), line('sentence.', 29), line('Separate title', 91)] }] }]);
  assert.deepEqual(regions.map(region => region.text), ['Wrap this sentence.', 'Separate title']);
  assert.equal(regions[0].boxes.length, 2);
});

test('batch translations are matched by ID and reject incomplete or ambiguous output', () => {
  assert.deepEqual(parseBatch('[[2]] Bye\n[[1]] Hello', 2), ['Hello', 'Bye']);
  assert.equal(parseBatch('[[1]] Hello\n[[1]] Bye', 2), null);
  assert.equal(parseBatch('[[1]] Hello', 2), null);
  assert.equal(parseBatch('Here is the translation\n[[1]] Hello\n[[2]] Bye', 2), null);
});

test('Windows OCR language selection and bilingual line merging scale coordinates back accurately', () => {
  assert.deepEqual(selectWinOcrLanguages('auto', ['en-US', 'zh-Hans-CN']), ['en-US', 'zh-Hans-CN']);
  assert.deepEqual(selectWinOcrLanguages('zh-CN', ['en-US', 'zh-Hans-CN']), ['zh-Hans-CN']);
  assert.deepEqual(selectWinOcrLanguages('ja', ['en-US', 'zh-Hans-CN']), []);

  const enPass = {
    language: 'en-US',
    lines: [
      { text: 'Settings -> Proxy', words: [{ text: 'Settings', x: 30, y: 30, w: 90, h: 30 }, { text: 'Proxy', x: 150, y: 30, w: 60, h: 30 }] },
      { text: 'lpx', words: [{ text: 'lpx', x: 30, y: 120, w: 450, h: 30 }] }
    ]
  };
  const zhPass = {
    language: 'zh-Hans-CN',
    lines: [
      { text: 'Sett1ngs -> Proxy', words: [{ text: 'Sett1ngs', x: 30, y: 30, w: 90, h: 30 }, { text: 'Proxy', x: 150, y: 30, w: 60, h: 30 }] },
      { text: '小 号 中文', words: [{ text: '小', x: 30, y: 120, w: 450, h: 30 }] }
    ]
  };
  const regions = mergeWinOcrResults([enPass, zhPass], 3, true);
  assert.equal(regions.length, 2);
  assert.equal(regions[0].text, 'Settings -> Proxy');
  assert.deepEqual(regions[0].boxes[0], { x0: 10, y0: 10, x1: 70, y1: 20 });
  assert.equal(regions[1].text, '小号中文');
  assert.deepEqual(regions[1].boxes[0], { x0: 10, y0: 40, x1: 160, y1: 50 });
});
