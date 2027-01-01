/** Validate rectangular areas excluded from a screen comparison. */
export function validateIgnoreRegions(regions = [], width, height) {
  if (!Array.isArray(regions)) throw new TypeError('ignoreRegions must be an array.');
  for (const [index, region] of regions.entries()) {
    const { x, y, width: w, height: h } = region ?? {};
    if (![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || w < 1 || h < 1 ||
        x + w > width || y + h > height) {
      throw new RangeError(`ignoreRegions[${index}] must be a positive rectangle inside the viewport.`);
    }
  }
  if (regions.length && coversViewport(regions, width, height)) {
    throw new RangeError('ignoreRegions cannot cover the entire viewport.');
  }
}

function coversViewport(regions, width, height) {
  const edges = [...new Set([0, width, ...regions.flatMap(({ x, width: w }) => [x, x + w])])]
    .sort((a, b) => a - b);
  for (let index = 0; index < edges.length - 1; index++) {
    const left = edges[index];
    const right = edges[index + 1];
    const spans = regions.filter(({ x, width: w }) => x <= left && x + w >= right)
      .map(({ y, height: h }) => [y, y + h]).sort((a, b) => a[0] - b[0]);
    let covered = 0;
    for (const [start, end] of spans) {
      if (start > covered) break;
      covered = Math.max(covered, end);
    }
    if (covered < height) return false;
  }
  return true;
}

/** Build a pixel mask, counting overlaps only once. */
export function createIgnoreMask(width, height, regions = []) {
  validateIgnoreRegions(regions, width, height);
  if (!regions.length) return { mask: undefined, ignoredPixels: 0 };
  const mask = new Uint8Array(width * height);
  let ignoredPixels = 0;
  for (const { x, y, width: w, height: h } of regions) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) {
        const index = row * width + col;
        if (!mask[index]) {
          mask[index] = 1;
          ignoredPixels++;
        }
      }
    }
  }
  return { mask, ignoredPixels };
}
