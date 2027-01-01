import test from 'node:test';
import assert from 'node:assert/strict';
import { createIgnoreMask, validateIgnoreRegions } from '../src/comparison-mask.js';

test('matches a pixel-by-pixel reference across overlapping rectangle combinations', () => {
  let seed = 91273;
  const random = max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };
  for (let iteration = 0; iteration < 250; iteration++) {
    const width = 1 + random(12);
    const height = 1 + random(12);
    const regions = Array.from({ length: random(8) }, () => {
      const x = random(width);
      const y = random(height);
      return { x, y, width: 1 + random(width - x), height: 1 + random(height - y) };
    });
    const expected = Uint8Array.from({ length: width * height }, (_, index) => {
      const x = index % width;
      const y = Math.floor(index / width);
      return Number(regions.some(region => x >= region.x && y >= region.y &&
        x < region.x + region.width && y < region.y + region.height));
    });
    const count = expected.reduce((sum, value) => sum + value, 0);
    if (count === width * height) {
      assert.throws(() => validateIgnoreRegions(regions, width, height), /entire viewport/);
    } else {
      const result = createIgnoreMask(width, height, regions);
      assert.equal(result.ignoredPixels, count);
      assert.deepEqual(result.mask ?? new Uint8Array(width * height), expected);
    }
  }
});
