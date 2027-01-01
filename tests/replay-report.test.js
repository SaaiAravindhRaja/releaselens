import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { runRehearsal } from '../src/rehearsal.js';
import { saveRehearsalReport } from '../src/report-store.js';
import { replaySavedReport, sameSavedScreenshot } from '../src/replay-report.js';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('saved baseline comparison is exact outside ignored regions', () => {
  const image = new PNG({ width: 2, height: 1 });
  image.data.fill(255);
  const original = PNG.sync.write(image);
  image.data[0] = 254;
  const changed = PNG.sync.write(image);
  assert.equal(sameSavedScreenshot(original, changed), false);
  assert.equal(sameSavedScreenshot(original, changed, [{ x: 0, y: 0, width: 1, height: 1 }]), true);
});

test('replays a saved patch, refuses stale screens, and applies only after a fresh check', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-replay-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const stylesheet = join(directory, 'app.css');
  const original = 'body{margin:0}.box{display:inline-block;padding:4px;background:#123;color:white}';
  await writeFile(stylesheet, original);
  const server = createServer(async (request, response) => {
    if (request.url === '/app.css') {
      response.writeHead(200, { 'content-type': 'text/css', 'cache-control': 'no-store' });
      response.end(await readFile(stylesheet));
    } else {
      response.writeHead(200, { 'content-type': 'text/html' });
      const style = request.url === '/reference'
        ? '<style>body{margin:0}.box{display:inline-block;padding:12px;background:#123;color:white}</style>'
        : '<link rel="stylesheet" href="/app.css">';
      response.end(`<!doctype html>${style}<span class="box">Continue</span>`);
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const config = { stylesheet: 'app.css', screens: [{ name: 'home', url: `${base}/app`,
    width: 160, height: 100, reference: { url: `${base}/reference` } }],
    candidates: [{ name: 'padding', css: '.box{padding:12px}' }] };
  const configPath = join(directory, 'config.json');
  await writeFile(configPath, JSON.stringify(config));
  const saved = join(directory, 'saved');
  await saveRehearsalReport(await runRehearsal(config, { baseDir: directory }), saved);
  const patchFile = join(saved, 'repair.css');
  const patch = await readFile(patchFile, 'utf8');
  await writeFile(patchFile, '.box{padding:99px}');
  await assert.rejects(replaySavedReport({ config, baseDir: directory, reportDirectory: saved }), /differs from the accepted preview/);
  await writeFile(patchFile, patch);
  // Replay must use the saved PNG even when the configured provider is unavailable.
  config.screens[0].reference = { figma: { fileKey: 'abc', nodeId: '1:2' } };
  await writeFile(configPath, JSON.stringify(config));
  const preview = join(directory, 'preview');
  await run(process.execPath, [cli, 'replay', configPath, saved, '--out', preview]);
  assert.equal(await readFile(stylesheet, 'utf8'), original);
  assert.equal(JSON.parse(await readFile(join(preview, 'report.json'), 'utf8')).accepted, 'padding');

  await writeFile(stylesheet, original.replace('4px', '6px'));
  await assert.rejects(replaySavedReport({ config, baseDir: directory, reportDirectory: saved }), /differs from the saved baseline/);
  assert.match(await readFile(stylesheet, 'utf8'), /6px/);
  await writeFile(stylesheet, original);
  const applied = join(directory, 'applied');
  await run(process.execPath, [cli, 'replay', configPath, saved, '--out', applied, '--apply']);
  const record = JSON.parse(await readFile(join(applied, 'application.json'), 'utf8'));
  assert.equal(record.status, 'applied');
  assert.equal(record.screens[0].ratio, 0);
  assert.match(await readFile(stylesheet, 'utf8'), /ReleaseLens verified patch/);
});

test('rejects reports without an accepted candidate before loading a browser', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-replay-invalid-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'report.json'), JSON.stringify({ baseline: [{ name: 'home', ratio: 0, differentPixels: 0 }], attempts: [], accepted: null }));
  const config = { screens: [{ name: 'home', url: 'app', width: 1, height: 1, reference: { file: 'ref.png' } }] };
  await assert.rejects(replaySavedReport({ config, reportDirectory: directory,
    run: async () => assert.fail('must not start a browser') }), /no unambiguous accepted candidate/);
});
