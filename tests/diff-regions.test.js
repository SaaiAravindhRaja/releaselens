import test from 'node:test';
import assert from 'node:assert/strict';
import { findDiffRegions } from '../src/diff-regions.js';

test('preserves every changed pixel across deterministic sparse images', () => {
  let seed = 10983;
  const random = max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };
  for (let iteration = 0; iteration < 40; iteration++) {
    const width = 65 + random(80);
    const height = 65 + random(80);
    const data = new Uint8Array(width * height * 4);
    let changed = 0;
    for (let pixel = 0; pixel < width * height; pixel++) {
      if (random(100) === 0) {
        data.set([255, 0, 0, 255], pixel * 4);
        changed++;
      } else if (random(100) === 0) {
        data.set([255, 255, 0, 255], pixel * 4);
      }
    }
    const result = findDiffRegions(data, width, height, 1000);
    assert.equal(result.regionCount, result.regions.length);
    assert.equal(result.regions.reduce((sum, region) => sum + region.pixels, 0), changed);
    for (const region of result.regions) {
      assert.ok(region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0);
      assert.ok(region.x + region.width <= width && region.y + region.height <= height);
    }
  }
});
