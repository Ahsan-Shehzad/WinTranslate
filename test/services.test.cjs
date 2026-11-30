const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServices, parseTranslation, parseBatchexecute, parseTtsBatchexecute, splitText, addRomanization } = require('../src/services.cjs');
const { parseAcpResponse, parseImageJson, detectImageMime, buildTranslationPrompt } = require('../src/acp.cjs');

test('translation chunks preserve unicode and whitespace within the byte limit', () => {
  const input = 'Hello there\n' + '你好'.repeat(1250) + '\nthank you';
  const chunks = splitText(input);
  assert.equal(chunks.join(''), input);
  assert.ok(chunks.every(chunk => Buffer.byteLength(chunk) <= 1800));
});

test('Google translation concatenates response segments and reports detected language', () => {
  assert.deepEqual(parseTranslation([[['你好', 'Hello'], [null], ['世界', 'world']], null, 'en']), { text: '你好世界', detected: 'en' });
  assert.throws(() => parseTranslation({ error: 'unavailable' }), /unexpected/);
});

test('optional Google details include pinyin, dictionary entries, and unique alternatives', () => {
  const response = [
    [['你好', 'Hello'], [null, null, 'Nǐ hǎo', 'həˈlō']],
    [['interjection', ['你好', '喂']]], 'en', null, null,
    [['Hello', null, [['你好'], ['您好'], ['您好']]]]
  ];
  assert.deepEqual(parseTranslation(response, true), {
    text: '你好', detected: 'en', romanized: 'Nǐ hǎo', sourceRomanized: 'həˈlō',
    dictionary: [{ part: 'interjection', terms: ['你好', '喂'] }], alternatives: ['您好']
  });
});

test('Google batchexecute MkEWBc parser joins segments with proper spacing and detects source language', () => {
  const inner = [
    [null, null, 'zh-CN'],
    [[[null, null, null, null, null, [
      ['Good morning.', null, null],
      ['How are you?', null, true]
    ]]], 'en', 1, 'zh-CN'],
    'zh-CN'
  ];
  const raw = ")]}'\n\n" + JSON.stringify([['wrb.fr', 'MkEWBc', JSON.stringify(inner)]]);
  assert.deepEqual(parseBatchexecute(raw), { text: 'Good morning. How are you?', detected: 'zh-CN' });
  assert.throws(() => parseBatchexecute('invalid'), /unexpected/);
});

test('Google translation prefers batchexecute and falls back to translate_a/single when batchexecute fails', async () => {
  const calls = [];
  const service = createServices(async url => {
    calls.push(url);
    if (url.includes('batchexecute')) {
      return { ok: false, status: 503, body: { cancel: async () => {} } };
    }
    const query = new URL(url).searchParams;
    assert.equal(query.get('sl'), 'auto');
    assert.equal(query.get('tl'), 'zh-CN');
    assert.equal(query.get('q'), 'Hello');
    return { ok: true, json: async () => [[['你好', 'Hello']], null, 'en'] };
  });
  assert.deepEqual(await service.translate({ text: ' Hello ', from: 'auto', to: 'zh-CN', engine: 'google' }), { text: '你好', detected: 'en' });
  assert.ok(calls[0].includes('batchexecute'));
  assert.ok(calls[1].includes('translate_a/single'));
  assert.deepEqual(await service.translate({ text: 'Same', from: 'en', to: 'en', engine: 'google' }), { text: 'Same', detected: 'en' });
  await assert.rejects(service.translate({ text: 'Hello', from: 'en', to: 'auto', engine: 'google' }), /supported language/);
});

test('ACP translation parses JSON details, preserves batch markers, and adds Chinese romanization', async () => {
  const parsed = parseAcpResponse('```json\n{"text":"你好","detected":"en","alternatives":["您好","你好"]}\n```', true, 'auto');
  assert.deepEqual(parsed, { text: '你好', detected: 'en', alternatives: ['您好'] });
  assert.match(buildTranslationPrompt('[[1]] Hello\n[[2]] World', 'en', 'zh-CN', false), /\[\[N\]\]/);

  const mockAcp = {
    translate: async (text, from, to, { details }) => ({
      text: '大家早上好。',
      detected: 'en',
      alternatives: details ? ['各位早上好。'] : undefined
    }),
    status: async () => ({ available: true, authenticated: true, tier: 'Google AI Pro' }),
    login: async () => ({ available: true, authenticated: true }),
    logout: async () => ({ available: true, authenticated: false }),
    close: () => {}
  };
  const service = createServices(async () => ({ ok: true }), '', () => {}, { acp: mockAcp });
  const res = await service.translate({ text: 'Good morning, everyone.', from: 'auto', to: 'zh-CN', engine: 'acp', details: true });
  assert.equal(res.text, '大家早上好。');
  assert.equal(res.detected, 'en');
  assert.ok(res.romanized.length > 0);
  assert.deepEqual(addRomanization({ text: '你好', detected: 'en' }, 'Hello', 'en', 'zh-CN').romanized.length > 0, true);
});

test('image OCR and ACP Vision image/snip translation work end-to-end', async () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(detectImageMime(pngBytes), 'image/png');
  assert.deepEqual(
    parseImageJson('```json\n{"original":"Tiny 10px text","text":"微小10px文本","detected":"en"}\n```', 'auto'),
    { original: 'Tiny 10px text', text: '微小10px文本', detected: 'en' }
  );

  const mockAcp = {
    translate: async () => ({ text: 'ok', detected: 'en' }),
    translateImage: async (img, from, to) => ({ original: 'Tiny 10px text', text: '微小10px文本', detected: 'en' }),
    translateSnipBatch: async (img, regions) => ({ text: '[[1]] 微小文本', detected: 'en' }),
    close: () => {}
  };
  const mockWinOcr = {
    recognize: async () => [{ language: 'en-US', lines: [{ text: 'Tiny 10px text', words: [{ text: 'Tiny', x: 0, y: 0, w: 60, h: 30 }] }] }],
    close: () => {}
  };
  const service = createServices(
    async () => ({ ok: true, text: async () => ")]}'\n\n" + JSON.stringify([['wrb.fr', 'MkEWBc', JSON.stringify([null, [[[null, null, null, null, null, [['微小10px文本', null, null]]]], 'zh-CN', 1, 'en'], 'en'])]]) }),
    '',
    () => {},
    { acp: mockAcp, winOcr: mockWinOcr, upscaleImage: image => ({ image, scale: 3 }) }
  );

  const ocrRegions = await service.ocr({ image: pngBytes, source: 'auto', layout: true });
  assert.equal(ocrRegions[0].text, 'Tiny 10px text');
  assert.deepEqual(ocrRegions[0].boxes[0], { x0: 0, y0: 0, x1: 20, y1: 10 });

  const acpImg = await service.translateImage({ image: pngBytes, from: 'auto', to: 'zh-CN', engine: 'acp' });
  assert.deepEqual(acpImg, { original: 'Tiny 10px text', text: '微小10px文本', detected: 'en' });

  const googleImg = await service.translateImage({ image: pngBytes, from: 'auto', to: 'zh-CN', engine: 'google' });
  assert.equal(googleImg.original, 'Tiny 10px text');
  assert.equal(googleImg.text, '微小10px文本');

  const snipRes = await service.translateSnipBatch({ image: pngBytes, regions: ocrRegions, from: 'auto', to: 'zh-CN', engine: 'acp' });
  assert.equal(snipRes.text, '[[1]] 微小文本');
});

test('natural TTS uses batchexecute jQ1olc and falls back to translate_tts', async () => {
  const mp3Stub = Buffer.from('ID3-mp3-audio');
  const raw = ")]}'\n\n" + JSON.stringify([['wrb.fr', 'jQ1olc', JSON.stringify([mp3Stub.toString('base64')])]]);
  assert.deepEqual(Buffer.from(parseTtsBatchexecute(raw)), mp3Stub);
  assert.throws(() => parseTtsBatchexecute('invalid'), /No voice/);

  const calls = [];
  const service = createServices(async url => {
    calls.push(url);
    if (url.includes('jQ1olc')) return { ok: true, text: async () => raw };
    throw new Error('unexpected fallback');
  });
  const spoken = await service.speak({ text: '大家早上好。', language: 'zh-CN', slow: false });
  assert.equal(spoken.mime, 'audio/mpeg');
  assert.equal(spoken.audio.length, 1);
  assert.deepEqual(Buffer.from(spoken.audio[0]), mp3Stub);
  assert.ok(calls[0].includes('jQ1olc'));

  const fallbackCalls = [];
  const fallbackService = createServices(async url => {
    fallbackCalls.push(url);
    if (url.includes('jQ1olc')) return { ok: false, status: 429, body: { cancel: async () => {} } };
    return {
      ok: true,
      headers: { get: name => name.toLowerCase() === 'content-type' ? 'audio/mpeg' : null },
      arrayBuffer: async () => mp3Stub
    };
  });
  const fallbackSpoken = await fallbackService.speak({ text: 'Hello', language: 'en', slow: false });
  assert.deepEqual(Buffer.from(fallbackSpoken.audio[0]), mp3Stub);
  assert.ok(fallbackCalls[1].includes('translate_tts'));
});
