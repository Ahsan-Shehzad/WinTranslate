const toolbarWidth = 382;
const toolbarHeight = 36;
const gap = 4;

function selectionGeometry(region, display, image) {
  if (!Array.isArray(region) || region.length !== 4 ||
      region.some(value => !Number.isFinite(value) || value < 0 || value > 1)) return null;
  const [left, top, right, bottom] = region;
  const x = Math.round(left * display.width);
  const y = Math.round(top * display.height);
  const width = Math.round(right * display.width) - x;
  const height = Math.round(bottom * display.height) - y;
  if (width < 8 || height < 8) return null;

  const imageX = Math.round(x * image.width / display.width);
  const imageY = Math.round(y * image.height / display.height);
  const crop = {
    x: imageX, y: imageY,
    width: Math.round((x + width) * image.width / display.width) - imageX,
    height: Math.round((y + height) * image.height / display.height) - imageY
  };
  if (crop.width < 8 || crop.height < 8) return null;
  return { crop, region: { x: display.x + x, y: display.y + y, width, height } };
}

function resultGeometry(region, display) {
  const controlsWidth = Math.min(toolbarWidth, display.width);
  const controlsX = Math.min(region.x, display.x + display.width - controlsWidth);
  const strip = toolbarHeight + gap;
  let controlsY;
  if (region.y + region.height + strip <= display.y + display.height) {
    controlsY = region.y + region.height + gap;
  } else if (region.y - strip >= display.y) {
    controlsY = region.y - strip;
  } else {
    controlsY = Math.max(region.y, region.y + region.height - strip);
  }
  const x = Math.min(controlsX, region.x);
  const y = Math.min(controlsY, region.y);
  const right = Math.max(controlsX + controlsWidth, region.x + region.width);
  const bottom = Math.max(controlsY + toolbarHeight, region.y + region.height);
  return {
    bounds: { x, y, width: right - x, height: bottom - y },
    picture: { x: region.x - x, y: region.y - y, width: region.width, height: region.height },
    toolbar: { x: controlsX - x, y: controlsY - y, width: controlsWidth, height: toolbarHeight }
  };
}

function groupBatches(regions) {
  const batches = [];
  let batch = [];
  let length = 0;
  for (const region of regions) {
    if (batch.length && (batch.length >= 8 || length + region.text.length > 1000)) {
      batches.push(batch);
      batch = [];
      length = 0;
    }
    batch.push(region);
    length += region.text.length + 12;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

function parseBatch(output, size) {
  const markers = [...output.matchAll(/\[\[(\d+)\]\]/g)];
  if (!markers.length || markers.length !== size || output.slice(0, markers[0].index).trim()) return null;
  const results = new Array(size);
  for (const [index, marker] of markers.entries()) {
    const target = Number(marker[1]) - 1;
    const text = output.slice(marker.index + marker[0].length, markers[index + 1]?.index).trim();
    if (!text || target < 0 || target >= size || results[target]) return null;
    results[target] = text;
  }
  return results;
}

module.exports = { selectionGeometry, resultGeometry, groupBatches, parseBatch };
