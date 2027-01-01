import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { validateConfig } from '../src/config.js';
import { screenRenderOptions, validateRenderOptions } from '../src/render-options.js';
import { capturePage, compareImages } from '../src/visual.js';
import { runRehearsal } from '../src/rehearsal.js';
import { summarizeRehearsal } from '../src/report.js';

test('validates and merges global and screen rendering settings', () => {
  const config = { render: { locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light' } };
  assert.deepEqual(screenRenderOptions(config, { render: { colorScheme: 'dark', reducedMotion: 'reduce' } }),
    { locale: 'en-US', timezoneId: 'UTC', colorScheme: 'dark', reducedMotion: 'reduce' });
  assert.equal(screenRenderOptions({}, {}), undefined);
  for (const render of [null, [], { locale: '!' }, { timezoneId: 'Not/AZone' },
    { colorScheme: 'blue' }, { reducedMotion: 'yes' }, { unknown: 'x' }]) {
    assert.throws(() => validateRenderOptions(render), /render/);
  }
  const screen = { name: 'home', url: 'http://localhost', width: 10, height: 10, reference: { file: 'x.png' } };
  assert.throws(() => validateConfig({ screens: [{ ...screen, render: { locale: '!' } }] }), /config.screens\[0\].render.locale/);
});

test('applies the same settings to URL references and application captures', async () => {
  const calls = [];
  const config = { render: { locale: 'en-US', timezoneId: 'UTC' }, screens: [{
    name: 'home', url: 'app', width: 100, height: 80, reference: { url: 'reference' },
    render: { colorScheme: 'dark' },
  }] };
  const result = await runRehearsal(config, { capture: async options => {
    calls.push(options); return Buffer.from('image');
  }, compare: () => ({ ratio: 0, differentPixels: 0, diff: Buffer.from('diff') }) });
  assert.deepEqual(calls.map(({ url, render }) => [url, render]), [
    ['reference', { locale: 'en-US', timezoneId: 'UTC', colorScheme: 'dark' }],
    ['app', { locale: 'en-US', timezoneId: 'UTC', colorScheme: 'dark' }],
  ]);
  assert.deepEqual(summarizeRehearsal(result).baseline[0].render, calls[0].render);
});

test('real captures honor locale, timezone and color scheme', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><style>body{background:white;color:black}@media(prefers-color-scheme:dark){body{background:black;color:white}}</style>
      <main></main><script>document.querySelector('main').textContent=new Intl.DateTimeFormat().format(new Date('2026-01-01T01:00:00Z'))</script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const options = { url: `http://127.0.0.1:${server.address().port}`, width: 200, height: 100 };
  const render = { locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light', reducedMotion: 'reduce' };
  try {
    const first = await capturePage({ ...options, render });
    const repeat = await capturePage({ ...options, render });
    const changed = await capturePage({ ...options, render: { ...render, locale: 'de-DE', timezoneId: 'America/Los_Angeles', colorScheme: 'dark' } });
    assert.equal(compareImages(first, repeat).differentPixels, 0);
    assert.ok(compareImages(first, changed).differentPixels > 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
