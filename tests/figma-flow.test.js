import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { capturePage } from '../src/visual.js';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('discovers a local Figma connector, caches and refreshes pinned exports', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-figma-flow-'));
  const calls = [];
  let version = 'v1';
  let limited = false;
  let image;
  let base;
  const server = createServer((request, response) => {
    const url = new URL(request.url, base);
    const json = (status, data) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(data));
    };
    if (url.pathname === '/app') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<!doctype html><style>html,body{margin:0;background:#123456}</style>');
      return;
    }
    calls.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
    if (url.pathname === '/gateway/v1/files/abc123/nodes') {
      if (limited) return json(429, { err: 'Rate limited' });
      return json(200, { version, nodes: { '12:34': { document: { id: '12:34', type: 'FRAME' } } } });
    }
    if (url.pathname === '/gateway/v1/images/abc123') {
      return json(200, { images: { '12:34': `${base}/render/${version}.png` } });
    }
    if (url.pathname.startsWith('/render/')) {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(image);
      return;
    }
    json(404, {});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  base = `http://127.0.0.1:${server.address().port}`;
  image = await capturePage({ url: `${base}/app`, width: 80, height: 60 });

  const discoveryLog = join(directory, 'discovery.log');
  await writeFile(join(directory, 'sprite-env'), `#!/bin/sh
if [ "$*" != "connectors find figma" ]; then exit 1; fi
printf '%s\\n' "$*" >> "$DISCOVERY_LOG"
printf '{"match":"connected","connector":{"gateway_base_url":"%s/gateway"}}\\n' "$TEST_GATEWAY_URL"
`, { mode: 0o755 });
  const config = join(directory, 'config.json');
  await writeFile(config, JSON.stringify({ screens: [{
    name: 'Frame', url: `${base}/app`, width: 80, height: 60,
    reference: { figma: { fileKey: 'abc123', nodeId: '12-34' } },
  }] }));
  const env = { ...process.env, PATH: `${directory}${delimiter}${process.env.PATH}`,
    DISCOVERY_LOG: discoveryLog, TEST_GATEWAY_URL: base };
  const check = (name, refresh = false) => run(process.execPath,
    [cli, 'check', config, '--out', join(directory, name), ...(refresh ? ['--refresh'] : [])], { env });
  const report = async name => JSON.parse(await readFile(join(directory, name, 'report.json'), 'utf8'));

  await check('first');
  assert.deepEqual((await report('first')).references, [{ screen: 'Frame', version: 'v1', cached: false }]);
  assert.equal((await report('first')).baseline[0].differentPixels, 0);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], { path: '/gateway/v1/files/abc123/nodes', query: { ids: '12:34' } });
  assert.deepEqual(calls[1], { path: '/gateway/v1/images/abc123', query: {
    ids: '12:34', format: 'png', scale: '1', use_absolute_bounds: 'true', version: 'v1',
  } });
  assert.equal(calls[2].path, '/render/v1.png');

  version = 'v2';
  await check('cached');
  assert.deepEqual((await report('cached')).references, [{ screen: 'Frame', version: 'v1', cached: true }]);
  assert.equal(calls.length, 3);
  await check('refreshed', true);
  assert.deepEqual((await report('refreshed')).references, [{ screen: 'Frame', version: 'v2', cached: false }]);
  assert.equal(calls.length, 6);
  assert.equal(calls[4].query.version, 'v2');
  assert.equal(calls[5].path, '/render/v2.png');

  limited = true;
  await assert.rejects(check('limited', true), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Figma node lookup failed \(HTTP 429\)/);
    return true;
  });
  await check('after-failure');
  assert.deepEqual((await report('after-failure')).references, [{ screen: 'Frame', version: 'v2', cached: true }]);
  assert.equal(calls.length, 7);
  assert.deepEqual((await readFile(discoveryLog, 'utf8')).trim().split('\n'),
    Array(3).fill('connectors find figma'));
});
