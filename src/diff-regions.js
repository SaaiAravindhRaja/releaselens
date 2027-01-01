// Group changed pixels in neighboring 32px tiles into approximate regions.
// The input is Pixelmatch's diff image with red differences and yellow AA pixels.
export function findDiffRegions(data, width, height, limit = 8) {
  const tileSize = 32;
  const columns = Math.ceil(width / tileSize);
  const tiles = new Map();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (data[offset] !== 255 || data[offset + 1] !== 0 || data[offset + 2] !== 0) continue;
      const key = Math.floor(y / tileSize) * columns + Math.floor(x / tileSize);
      const tile = tiles.get(key);
      if (tile) {
        tile.minX = Math.min(tile.minX, x);
        tile.maxX = Math.max(tile.maxX, x);
        tile.minY = Math.min(tile.minY, y);
        tile.maxY = Math.max(tile.maxY, y);
        tile.pixels++;
      } else {
        tiles.set(key, { minX: x, maxX: x, minY: y, maxY: y, pixels: 1 });
      }
    }
  }

  const regions = [];
  while (tiles.size) {
    const first = tiles.keys().next().value;
    const queue = [first];
    const region = { minX: Infinity, maxX: -1, minY: Infinity, maxY: -1, pixels: 0 };
    for (let index = 0; index < queue.length; index++) {
      const key = queue[index];
      const tile = tiles.get(key);
      if (!tile) continue;
      tiles.delete(key);
      region.minX = Math.min(region.minX, tile.minX);
      region.maxX = Math.max(region.maxX, tile.maxX);
      region.minY = Math.min(region.minY, tile.minY);
      region.maxY = Math.max(region.maxY, tile.maxY);
      region.pixels += tile.pixels;
      const col = key % columns;
      const row = Math.floor(key / columns);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nextCol = col + dx;
          const nextRow = row + dy;
          if (nextCol < 0 || nextCol >= columns || nextRow < 0) continue;
          const next = nextRow * columns + nextCol;
          if (tiles.has(next)) queue.push(next);
        }
      }
    }
    regions.push({
      x: region.minX, y: region.minY, width: region.maxX - region.minX + 1,
      height: region.maxY - region.minY + 1, pixels: region.pixels,
    });
  }
  regions.sort((a, b) => b.pixels - a.pixels || a.y - b.y || a.x - b.x);
  return { regionCount: regions.length, regions: regions.slice(0, limit) };
}
