import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { buildStyleChecks, inspectStyleChecks } from '../src/style-diagnostics.js';

const design = {
  id: 'root',
  children: [
    { id: '1:2', paddingLeft: 8, cornerRadius: 4, style: { fontWeight: 600 },
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 } }] },
  ],
};

test('builds checks from the same supported design properties as preview CSS', () => {
  assert.deepEqual(buildStyleChecks(design, [{
    selector: '.button', nodeId: '1-2', properties: ['paddingLeft', 'color', 'fontWeight', 'cornerRadius'],
  }]), [{
    selector: '.button', nodeId: '1-2', properties: [
      { name: 'padding-left', expected: '8px' },
      { name: 'color', expected: 'rgba(255, 0, 0, 1)' },
      { name: 'font-weight', expected: '600' },
      { name: 'border-radius', expected: '4px' },
    ],
  }]);
  assert.throws(() => buildStyleChecks(design, [
    { selector: '.missing', nodeId: 'absent', properties: ['paddingLeft'] },
  ]), /absent/);
});

test('compares computed styles, normalizes colors and reports missing or invalid selectors', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <style>
        .button { color: #f00; padding-left: 8px; font-weight: 600; border-radius: 4px; }
        .different { padding-left: 12px; }
      </style>
      <button class="button">First</button><button class="button different">Second</button>
    `);
    const checks = buildStyleChecks(design, [
      { selector: '.button', nodeId: '1:2', properties: ['paddingLeft', 'color', 'fontWeight', 'cornerRadius'] },
      { selector: '.missing', nodeId: '1:2', properties: ['paddingLeft'] },
      { selector: '[', nodeId: '1:2', properties: ['paddingLeft'] },
      { selector: 'span', nodeId: '1:2', properties: ['paddingLeft'] },
    ]);
    const results = await inspectStyleChecks(page, checks);
    assert.equal(results[0].matchCount, 2);
    assert.deepEqual(results[0].properties[0].actualValues, ['8px', '12px']);
    assert.equal(results[0].properties[0].matches, false);
    assert.equal(results[0].properties[1].normalizedExpected, 'rgb(255, 0, 0)');
    assert.equal(results[0].properties[1].matches, true);
    assert.equal(results[0].properties[2].matches, true);
    assert.equal(results[0].properties[3].matches, true);
    assert.equal(results[1].matchCount, 0);
    assert.match(results[1].error, /No elements/);
    assert.equal(results[1].properties[0].matches, false);
    assert.match(results[2].error, /Invalid selector/);
    assert.equal(results[3].matchCount, 0);
    assert.equal(await page.locator('span').count(), 0);
  } finally {
    await browser.close();
  }
});
