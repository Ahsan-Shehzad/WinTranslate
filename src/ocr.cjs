const ocrCodes = {
  'zh-CN': 'chi_sim', 'zh-TW': 'chi_tra', yue: 'chi_tra', en: 'eng', es: 'spa', fr: 'fra', de: 'deu', ja: 'jpn',
  ko: 'kor', it: 'ita', pt: 'por', 'pt-PT': 'por', ru: 'rus', ar: 'ara', hi: 'hin', tr: 'tur', th: 'tha',
  vi: 'vie', nl: 'nld', pl: 'pol', uk: 'ukr', id: 'ind', sv: 'swe', no: 'nor', da: 'dan', fi: 'fin',
  cs: 'ces', el: 'ell', iw: 'heb', fa: 'fas', bn: 'ben', ta: 'tam', te: 'tel', ur: 'urd', ro: 'ron',
  hu: 'hun', bg: 'bul', sr: 'srp', hr: 'hrv', sw: 'swa', ms: 'msa', ne: 'nep', km: 'khm', my: 'mya'
};

function ocrLanguages(source) {
  if (source === 'auto') return ['eng', 'chi_sim', 'chi_tra'];
  if (!Object.hasOwn(ocrCodes, source)) throw new Error('OCR is unavailable for this source language.');
  return [ocrCodes[source]];
}

function cleanOcrText(text) {
  return text
    .replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, '$1')
    .replace(/(\p{Script=Han})\s+([，。！？；：、）】》」])/gu, '$1$2')
    .replace(/([（【《「])\s+(\p{Script=Han})/gu, '$1$2');
}

function joinLines(lines) {
  return {
    text: cleanOcrText(lines.map(line => line.text).join(' ')),
    boxes: lines.map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 }))
  };
}

function groupLinesToRegions(lines) {
  if (!lines.length) return [];
  const sorted = [...lines].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const regions = [];
  let group = [];
  for (const line of sorted) {
    const previous = group.at(-1);
    if (previous && (
      line.y0 - previous.y1 > 1.4 * Math.max(8, previous.y1 - previous.y0) ||
      Math.abs(line.x0 - previous.x0) > 2.2 * Math.max(8, previous.y1 - previous.y0) ||
      group.reduce((count, item) => count + item.text.length + 1, 0) + line.text.length > 1600
    )) {
      regions.push(joinLines(group));
      group = [];
    }
    group.push(line);
  }
  if (group.length) regions.push(joinLines(group));
  return regions;
}

function scaleBox(box, scale = 1) {
  return {
    x0: Math.round(box.x0 / scale),
    y0: Math.round(box.y0 / scale),
    x1: Math.round(box.x1 / scale),
    y1: Math.round(box.y1 / scale)
  };
}

function textRegions(blocks, scale = 1) {
  const regions = [];
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      const lines = paragraph.lines.flatMap(line => {
        const text = line.text.trim();
        const { x0, y0, x1, y1 } = line.bbox;
        return text && x1 > x0 && y1 > y0 ? [{ text, ...scaleBox({ x0, y0, x1, y1 }, scale) }] : [];
      });
      regions.push(...groupLinesToRegions(lines));
    }
  }
  return regions;
}

function toLineItem(line, scale = 1) {
  const words = Array.isArray(line?.words) ? line.words : [];
  if (!words.length) return null;
  const x0 = Math.min(...words.map(word => word.x));
  const y0 = Math.min(...words.map(word => word.y));
  const x1 = Math.max(...words.map(word => word.x + word.w));
  const y1 = Math.max(...words.map(word => word.y + word.h));
  const text = cleanOcrText(String(line.text || '').trim());
  if (!text || x1 <= x0 || y1 <= y0) return null;
  return { text, ...scaleBox({ x0, y0, x1, y1 }, scale) };
}

function overlapRatio(a, b) {
  const xOverlap = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const yOverlap = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  if (!xOverlap || !yOverlap) return 0;
  const intersection = xOverlap * yOverlap;
  const minArea = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0));
  return minArea > 0 ? intersection / minArea : 0;
}

function mergeWinOcrResults(results, scale = 1, layout = false) {
  if (!Array.isArray(results) || !results.length) return layout ? [] : '';
  const isGenuineCjk = text => {
    const cjk = (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || []).length;
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    return cjk >= 2 && cjk >= latin * 0.4;
  };
  let merged = [];
  for (const pass of results) {
    const passLines = (pass.lines || []).map(line => toLineItem(line, scale)).filter(Boolean);
    if (!merged.length) {
      merged = passLines;
      continue;
    }
    for (const candidate of passLines) {
      const idx = merged.findIndex(existing => overlapRatio(existing, candidate) >= 0.45);
      if (idx === -1) {
        merged.push(candidate);
      } else if (isGenuineCjk(candidate.text) && !isGenuineCjk(merged[idx].text)) {
        merged[idx] = candidate;
      }
    }
  }
  merged.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  if (!layout) return merged.map(line => line.text).join('\n');
  return groupLinesToRegions(merged);
}

module.exports = { ocrLanguages, textRegions, mergeWinOcrResults, groupLinesToRegions, cleanOcrText };
