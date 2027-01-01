import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';
import { saveRehearsalReport } from '../src/report-store.js';
import { summarizeRehearsal } from '../src/report.js';

const png = PNG.sync.write(new PNG({ width: 1, height: 1 }));

function screen(name, ratio = 0.5) {
  return { name, ratio, differentPixels: ratio * 2, reference: png, actual: png, diff: png };
}

async function temporaryDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-report-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('writes standalone report, screenshots, previews and accepted repair', async t => {
  const directory = await temporaryDirectory(t);
  const name = 'Home <script>alert("x")</script>';
  const css = 'a::after { content: "</code><script>alert(1)</script>&"; }';
  const accepted = { name: 'Fix <b>&', css, accepted: true, screens: [screen(name, 0)] };
  const result = {
    references: [{ screen: name, version: '<v>', cached: true }],
    baseline: [screen(name)], attempts: [accepted], accepted,
  };
  const output = join(directory, 'nested', 'report');
  assert.equal(await saveRehearsalReport(result, output), resolve(output));
  assert.deepEqual(JSON.parse(await readFile(join(output, 'report.json'), 'utf8')), summarizeRehearsal(result));
  assert.equal(await readFile(join(output, 'repair.css'), 'utf8'), css);
  assert.equal(await readFile(join(output, 'attempt-1-fix-b', 'preview.css'), 'utf8'), css);
  assert.deepEqual(await readFile(join(output, 'baseline', '1-home-script-alert-x-script-reference.png')), png);
  assert.deepEqual(await readFile(join(output, 'attempt-1-fix-b', '1-home-script-alert-x-script-diff.png')), png);
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert.match(html, /Accepted candidate/);
  assert.match(html, /-50\.000 percentage points from baseline/);
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(html, /&lt;\/code&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;&amp;/);
  assert.doesNotMatch(html, /<script>/);
  assert.equal((html.match(/data:image\/png;base64,/g) ?? []).length, 6);
});

test('writes reports without an accepted candidate and never overwrites an output', async t => {
  const directory = await temporaryDirectory(t);
  const output = join(directory, 'report');
  const rejected = { name: '../bad', css: 'body {}', accepted: false, screens: [screen('Home')] };
  const result = { references: [], baseline: [screen('Home')], attempts: [rejected], accepted: null };
  await saveRehearsalReport(result, output);
  assert.equal((await readdir(output)).includes('repair.css'), false);
  assert.match(await readFile(join(output, 'report.html'), 'utf8'), /No candidate accepted/);
  assert.match(await readFile(join(output, 'report.html'), 'utf8'), /Rejected/);
  await writeFile(join(output, 'keep.txt'), 'original');
  await assert.rejects(saveRehearsalReport(result, output), { code: 'EEXIST' });
  assert.equal(await readFile(join(output, 'keep.txt'), 'utf8'), 'original');
});

test('annotates difference images and lists region coordinates and pixel counts', async t => {
  const directory = await temporaryDirectory(t);
  const image = PNG.sync.write(new PNG({ width: 100, height: 80 }));
  const baseline = {
    ...screen('Screen <one>'), diff: image, regionCount: 3,
    regions: [
      { x: 10, y: 20, width: 30, height: 40, pixels: 55 },
      { x: 60, y: 0, width: 5, height: 8, pixels: 10 },
      { x: '0%;color:red', y: 0, width: 1, height: 1, pixels: 1 },
    ],
  };
  const output = join(directory, 'report');
  await saveRehearsalReport({ references: [], baseline: [baseline], attempts: [], accepted: null }, output);
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert.match(html, /Screen &lt;one&gt;/);
  assert.match(html, /left:10%;top:25%;width:30%;height:50%/);
  assert.match(html, /<span>1<\/span>/);
  assert.match(html, /Showing 2 of 3 regions/);
  assert.match(html, /<td>10, 20<\/td><td>30 × 40<\/td><td>55<\/td>/);
  assert.doesNotMatch(html, /color:red/);
  assert.deepEqual(await readFile(join(output, 'baseline', '1-screen-one-diff.png')), image);
});

test('omits overlays when region data is absent or the image has no PNG dimensions', async t => {
  const directory = await temporaryDirectory(t);
  const output = join(directory, 'report');
  const baseline = [screen('No regions'), {
    ...screen('No dimensions'), diff: Buffer.from('not a PNG'),
    regions: [{ x: 0, y: 0, width: 1, height: 1, pixels: 1 }],
  }];
  await saveRehearsalReport({ references: [], baseline, attempts: [], accepted: null }, output);
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert.doesNotMatch(html, /class="region-overlay"|class="regions"/);
});

test('bounds long filename slugs and displays escaped candidate errors', async t => {
  const directory = await temporaryDirectory(t);
  const name = 'A'.repeat(300);
  const error = 'Capture failed: <timeout> & "retry"';
  const attempt = { name, css: 'body {}', accepted: false, screens: [], error };
  const result = { references: [], baseline: [screen(name)], attempts: [attempt], accepted: null };
  const output = join(directory, 'report');
  await saveRehearsalReport(result, output);
  assert.deepEqual(await readFile(join(output, 'baseline', `1-${'a'.repeat(80)}-actual.png`)), png);
  assert.equal(await readFile(join(output, `attempt-1-${'a'.repeat(80)}`, 'preview.css'), 'utf8'), 'body {}');
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert.match(html, /Capture failed: &lt;timeout&gt; &amp; &quot;retry&quot;/);
  assert.doesNotMatch(html, /<timeout>/);
});

test('shows ignored regions separately from changed regions and validates bounds', async t => {
  const directory = await temporaryDirectory(t);
  const image = PNG.sync.write(new PNG({ width: 100, height: 80 }));
  const baseline = {
    ...screen('Masked'), diff: image, regionCount: 1,
    regions: [{ x: 10, y: 20, width: 30, height: 40, pixels: 55 }],
    ignoreRegions: [
      { x: 50, y: 0, width: 20, height: 8 },
      { x: 99, y: 0, width: 2, height: 1 },
      { x: '0%;color:red', y: 0, width: 1, height: 1 },
    ], ignoredPixels: 160, comparedPixels: 7840,
  };
  const output = join(directory, 'report');
  await saveRehearsalReport({ references: [], baseline: [baseline], attempts: [], accepted: null }, output);
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert.match(html, /class="ignored-box" style="left:50%;top:0%;width:20%;height:10%"/);
  assert.match(html, /class="region-box" style="left:10%;top:25%;width:30%;height:50%"/);
  assert.match(html, /1 region · 160 ignored pixels · 7840 compared pixels/);
  assert.match(html, /<th scope="row">I1<\/th><td>50, 0<\/td><td>20 × 8<\/td>/);
  assert.doesNotMatch(html, /color:red|<th scope="row">I2/);
});

test('renders ignored regions even when there are no changed regions', async t => {
  const directory = await temporaryDirectory(t);
  const baseline = [{ ...screen('Unchanged', 0), regions: [], regionCount: 0,
    ignoreRegions: [{ x: 0, y: 0, width: 1, height: 1 }], ignoredPixels: 1, comparedPixels: 0 }];
  const output = join(directory, 'report');
  await saveRehearsalReport({ references: [], baseline, attempts: [], accepted: null }, output);
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert.match(html, /class="ignored-box"/);
  assert.match(html, /1 ignored pixel · 0 compared pixels/);
  assert.doesNotMatch(html, /class="region-box"/);
});

test('renders escaped baseline style diagnostics with matches and selector errors', async t => {
  const directory = await temporaryDirectory(t);
  const baseline = [{ ...screen('Home'), styleDiagnostics: [
    { selector: '.button[data-label="<x>"]', nodeId: '1:2', matchCount: 2, properties: [
      { name: 'color', expected: '#f00', normalizedExpected: 'rgb(255, 0, 0)',
        actualValues: ['rgb(255, 0, 0)', 'rgb(255, 0, 0)'], matches: true },
      { name: 'padding-left', expected: '8px', normalizedExpected: '8px',
        actualValues: ['8px', '<12px>'], matches: false },
    ] },
    { selector: '[<invalid>]', nodeId: '<node>', matchCount: 0, error: 'Invalid <selector>.', properties: [
      { name: 'color', expected: 'bad', normalizedExpected: null, actualValues: [], matches: false },
    ] },
    { selector: '.missing', nodeId: '1:3', matchCount: 0, error: 'No elements matched selector.', properties: [] },
  ] }];
  const output = join(directory, 'report');
  await saveRehearsalReport({ references: [], baseline, attempts: [], accepted: null }, output);
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert.match(html, /Baseline style diagnostics/);
  assert.match(html, /\.button\[data-label=&quot;&lt;x&gt;&quot;\]/);
  assert.match(html, /Design node <code>1:2<\/code> · 2 matched elements/);
  assert.match(html, /Computed: <code>rgb\(255, 0, 0\)<\/code>/);
  assert.match(html, /<code>8px<\/code>, <code>&lt;12px&gt;<\/code><\/td><td>Mismatch/);
  assert.match(html, /<td>Match<\/td>/);
  assert.match(html, /Invalid &lt;selector&gt;\./);
  assert.match(html, /No elements matched selector\./);
  assert.match(html, /<td>No values<\/td><td>Unavailable/);
  assert.doesNotMatch(html, /<invalid>|<node>|<12px>/);
});

test('omits style diagnostics when no checks are supplied', async t => {
  const directory = await temporaryDirectory(t);
  const output = join(directory, 'report');
  await saveRehearsalReport({ references: [], baseline: [screen('Home')], attempts: [], accepted: null }, output);
  assert.doesNotMatch(await readFile(join(output, 'report.html'), 'utf8'), /Baseline style diagnostics/);
});

test('explains candidate decisions and escapes affected screen names', async t => {
  const directory = await temporaryDirectory(t);
  const attempts = [
    { name: 'Improved', accepted: true, decision: {
      reason: 'improved', improvements: ['Home <one>'], regressions: [], maxIncrease: 0.005,
    } },
    { name: 'Regression', accepted: false, decision: {
      reason: 'regression', improvements: ['Home'], regressions: ['Checkout & more'], maxIncrease: 0,
    } },
    { name: 'Unchanged', accepted: false, decision: {
      reason: 'no-improvement', improvements: [], regressions: [], maxIncrease: 0,
    } },
    { name: 'Failed', accepted: false, decision: {
      reason: 'preview-failed', improvements: [], regressions: [], maxIncrease: 0,
    } },
    { name: 'Legacy', accepted: false },
  ].map(attempt => ({ ...attempt, css: 'body {}', screens: [] }));
  const output = join(directory, 'report');
  await saveRehearsalReport({ references: [], baseline: [screen('Home')], attempts, accepted: attempts[0] }, output);
  const html = await readFile(join(output, 'report.html'), 'utf8');
  assert.match(html, /Accepted because at least one screen improved/);
  assert.match(html, /Allowed increase from baseline per screen · 0\.5 percentage points/);
  assert.match(html, /<li>Home &lt;one&gt;<\/li>/);
  assert.match(html, /<li>Checkout &amp; more<\/li>/);
  assert.match(html, /Rejected because at least one screen exceeded/);
  assert.match(html, /Rejected because no screen improved/);
  assert.match(html, /Rejected because the preview could not be evaluated/);
  assert.equal((html.match(/class="decision"/g) ?? []).length, 4);
});

test('inspects screenshots offline with keyboard navigation and restores focus', async t => {
  const directory = await temporaryDirectory(t);
  const image = PNG.sync.write(new PNG({ width: 800, height: 600 }));
  const baseline = [{ ...screen('Home <screen>'), reference: image, actual: image, diff: image,
    regions: [{ x: 10, y: 20, width: 30, height: 40, pixels: 5 }], regionCount: 1 }];
  const output = join(directory, 'report');
  await saveRehearsalReport({ references: [], baseline, attempts: [], accepted: null }, output);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 500, height: 400 } });
    await page.goto(pathToFileURL(join(output, 'report.html')).href);
    const trigger = page.getByRole('button', { name: 'View Reference for Home <screen> full size' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('heading').textContent(), 'Home <screen> · Reference');
    assert.equal(await dialog.locator('img').evaluate(img => img.naturalWidth), 800);
    assert.equal(await dialog.getByRole('button', { name: 'Previous' }).isDisabled(), true);
    await page.keyboard.press('ArrowRight');
    assert.equal(await dialog.getByRole('heading').textContent(), 'Home <screen> · Actual');
    await dialog.getByRole('button', { name: 'Next' }).click();
    assert.equal(await dialog.getByRole('heading').textContent(), 'Home <screen> · Difference');
    assert.equal(await dialog.locator('.region-box').count(), 1);
    assert.equal(await dialog.getByRole('button', { name: 'Next' }).isDisabled(), true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
  } finally {
    await browser.close();
  }
});
