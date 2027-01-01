/** Frame the largest measured difference with a little surrounding context. */
export function focusRegion(regions, width, height, padding = 10) {
  const region = Array.isArray(regions) ? regions[0] : null;
  if (!region || ![width, height, region.x, region.y, region.width, region.height, padding].every(Number.isSafeInteger) ||
      width < 1 || height < 1 || padding < 0 || region.x < 0 || region.y < 0 ||
      region.width < 1 || region.height < 1 || region.x + region.width > width || region.y + region.height > height) return null;
  const x = Math.max(0, region.x - padding), y = Math.max(0, region.y - padding);
  return { x, y, width: Math.min(width - x, region.x + region.width - x + padding),
    height: Math.min(height - y, region.y + region.height - y + padding), viewportWidth: width, viewportHeight: height };
}

export function regionFrames(regions, width, height, padding = 10) {
  return (Array.isArray(regions) ? regions : []).map(region => {
    const focus = focusRegion([region], width, height, padding);
    return focus ? { ...region, focus } : null;
  }).filter(Boolean);
}
