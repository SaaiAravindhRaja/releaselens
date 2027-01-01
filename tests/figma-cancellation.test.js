import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getFigmaReference } from '../src/figma.js';
import { cachedFigmaReference } from '../src/reference-cache.js';

const key = { fileKey: 'abc', nodeId: '1:2' };

test('bounds the entire Figma request including a stalled response body', async () => {
  let requestSignal;
  await assert.rejects(getFigmaReference({
    ...key, gatewayUrl: 'http://local.test',
    fetchImpl: async (_url, { signal }) => {
      requestSignal = signal;
      return { ok: true, json: () => new Promise(() => {}) };
    },
  }, { timeoutMs: 20 }), /timed out/);
  assert.equal(requestSignal.aborted, true);
  for (const timeoutMs of [0, -1, 1.5, Infinity]) {
    await assert.rejects(getFigmaReference(key, { timeoutMs }), /timeoutMs/);
  }
});

test('caller cancellation interrupts a noncooperative fetch and prevents later requests', async () => {
  const controller = new AbortController();
  const reason = new Error('stop Figma');
  let start;
  let finish;
  let requests = 0;
  const started = new Promise(resolve => { start = resolve; });
  const pending = new Promise(resolve => { finish = resolve; });
  const operation = getFigmaReference({
    ...key, gatewayUrl: 'http://local.test',
    fetchImpl: async () => { requests++; start(); return pending; },
  }, { signal: controller.signal });
  await started;
  controller.abort(reason);
  await assert.rejects(operation, error => error === reason);
  finish(Response.json({ nodes: { '1:2': { document: { id: '1:2' } } } }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 1);
});

test('one canceled cache caller does not cancel another caller sharing the fetch', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-figma-abort-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const reason = new Error('caller stopped');
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  let sharedSignal;
  let calls = 0;
  const options = { directory, refresh: true, fetchReference: async (_key, { signal }) => {
    calls++;
    sharedSignal = signal;
    return pending;
  } };
  const first = cachedFigmaReference(key, { ...options, signal: controller.signal });
  const second = cachedFigmaReference(key, options);
  controller.abort(reason);
  await assert.rejects(first, error => error === reason);
  assert.equal(sharedSignal.aborted, false);
  finish({ image: Buffer.from('image'), version: '1' });
  assert.equal((await second).version, '1');
  assert.equal(calls, 1);
});

test('all canceled callers abort the shared fetch and a fresh caller can retry', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-figma-abort-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  let finishOld;
  const old = new Promise(resolve => { finishOld = resolve; });
  let sharedSignal;
  const first = cachedFigmaReference(key, {
    directory, refresh: true, signal: controller.signal,
    fetchReference: async (_key, { signal }) => { sharedSignal = signal; return old; },
  });
  controller.abort(new Error('stop'));
  await assert.rejects(first, /stop/);
  assert.equal(sharedSignal.aborted, true);
  const next = await cachedFigmaReference(key, {
    directory, refresh: true, fetchReference: async () => ({ image: Buffer.from('new'), version: 'new' }),
  });
  assert.equal(next.version, 'new');
  finishOld({ image: Buffer.from('old'), version: 'old' });
  await new Promise(resolve => setImmediate(resolve));
  const saved = await cachedFigmaReference(key, { directory });
  assert.equal(saved.version, 'new');
});

test('a stalled real HTTP response is canceled by the Figma timeout', { timeout: 5000 }, async () => {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    response.writeHead(200, { 'content-type': 'application/json' });
    response.write('{"nodes":');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(getFigmaReference({ ...key, gatewayUrl: `http://127.0.0.1:${server.address().port}` },
      { timeoutMs: 1000 }), /timed out/);
    assert.equal(requests, 1);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
