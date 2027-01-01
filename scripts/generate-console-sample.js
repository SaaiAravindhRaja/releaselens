import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { startFixtureServer, designDocument } from '../examples/storefront/server.js';
import { demoConfig } from '../src/demo-config.js';
import { stylesFor } from '../src/styles.js';
import { compareImages } from '../src/visual.js';
import { focusRegion, regionFrames } from '../src/visual-focus.js';

// Rebuild the console's recorded example from the same local storefront used by rehearsals.
const output = resolve('src/preview-assets');
await mkdir(output, { recursive: true });
const fixture = await startFixtureServer();
const browser = await chromium.launch();
try {
  const config = demoConfig(fixture.baseUrl);
  const screens = [];
  const shared = [];
  for (const screen of config.screens) {
    async function capture(url, css) {
      const page = await browser.newPage({ viewport: { width: screen.width, height: screen.height },
        deviceScaleFactor: 2, reducedMotion: 'reduce' });
      try {
        await page.goto(url);
        if (css) await page.addStyleTag({ content: css });
        await page.evaluate(() => document.fonts.ready);
        return await page.screenshot({ type: 'png', animations: 'disabled' });
      } finally { await page.close(); }
    }
    const reference = await capture(screen.reference.url);
    const actual = await capture(screen.url);
    const sharedImage = await capture(screen.url, config.candidates[0].css);
    const repaired = await capture(screen.url, stylesFor(designDocument, screen.mappings));
    const before = compareImages(reference, actual);
    const after = compareImages(reference, repaired);
    const sharedResult = compareImages(reference, sharedImage);
    const width = screen.width * 2, height = screen.height * 2;
    const focus = focusRegion(before.regions, width, height, 56);
    const images = {};
    for (const [kind, bytes] of Object.entries({ reference, actual, repaired, difference: before.diff })) {
      const file = `sample-${screen.name}-${kind}.png`;
      await writeFile(resolve(output, file), bytes);
      images[kind] = `/console/assets/${file}`;
    }
    screens.push({ name: screen.name, width, height, pixelRatio: 2, ratio: before.ratio, repairedRatio: after.ratio, focus,
      regions: regionFrames(before.regions, width, height, 56), ...images });
    const sharedFile = `sample-${screen.name}-shared.png`;
    await writeFile(resolve(output, sharedFile), sharedImage);
    shared.push({ name: screen.name, ratio: sharedResult.ratio, image: `/console/assets/${sharedFile}`,
      difference: `/console/assets/sample-${screen.name}-shared-difference.png`,
      regions: regionFrames(sharedResult.regions, width, height, 56) });
    await writeFile(resolve(output, `sample-${screen.name}-shared-difference.png`), sharedResult.diff);
    await writeFile(resolve(output, `sample-${screen.name}-repaired-difference.png`), after.diff);
  }
  function decision(name, items) {
    const regressions = items.filter((item, index) => item.ratio > screens[index].ratio).map(item => item.name);
    const improvements = items.filter((item, index) => item.ratio < screens[index].ratio).map(item => item.name);
    return { name, accepted: !regressions.length && Boolean(improvements.length), regressions, improvements, screens: items };
  }
  const decisions = [decision('Shared padding', shared),
    decision('Mapped styles', screens.map(screen => ({ name: screen.name, ratio: screen.repairedRatio, image: screen.repaired,
      difference: `/console/assets/sample-${screen.name}-repaired-difference.png`, regions: [] })))];
  await writeFile(resolve(output, 'sample.json'), JSON.stringify({ screens, decisions }, null, 2) + '\n');
  console.log('Recorded the local storefront comparison in', output);
} finally {
  await browser.close();
  await fixture.close();
}
