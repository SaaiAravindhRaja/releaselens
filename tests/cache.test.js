import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cachedFigmaReference } from '../src/reference-cache.js';

test('reuses the saved design reference until explicitly refreshed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-cache-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let calls = 0;
  const fetchReference = async () => ({
    image: Buffer.from(`image-${++calls}`), version: String(calls), document: { id: '1:2' },
  });
  const options = { directory, fetchReference };
  const key = { fileKey: 'abc', nodeId: '1:2' };
  assert.equal((await cachedFigmaReference(key, options)).version, '1');
  const cached = await cachedFigmaReference(key, options);
  assert.equal(cached.cached, true);
  assert.equal(cached.image.toString(), 'image-1');
  assert.equal(calls, 1);
  assert.equal((await cachedFigmaReference(key, { ...options, refresh: true })).version, '2');
  assert.equal(calls, 2);
});

test('coalesces concurrent initial fetches and refreshes for the same file', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-cache-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const key = { fileKey: 'abc', nodeId: '1:2' };
  let calls = 0;
  let started;
  let release;
  let entered = new Promise(resolve => { started = resolve; });
  let gate = new Promise(resolve => { release = resolve; });
  const fetchReference = async () => {
    const version = String(++calls);
    started();
    await gate;
    return { image: Buffer.from(`image-${version}`), version };
  };
  const options = { directory, fetchReference };
  const first = cachedFigmaReference(key, options);
  await entered;
  const second = cachedFigmaReference({ ...key, nodeId: '1-2' }, { ...options, refresh: true });
  release();
  const initial = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.deepEqual(initial.map(result => result.version), ['1', '1']);

  entered = new Promise(resolve => { started = resolve; });
  gate = new Promise(resolve => { release = resolve; });
  const refresh = cachedFigmaReference(key, { ...options, refresh: true });
  await entered;
  const anotherRefresh = cachedFigmaReference(key, { ...options, refresh: true });
  const cached = await cachedFigmaReference(key, options);
  assert.equal(cached.cached, true);
  assert.equal(cached.version, '1');
  release();
  const refreshed = await Promise.all([refresh, anotherRefresh]);
  assert.equal(calls, 2);
  assert.deepEqual(refreshed.map(result => result.version), ['2', '2']);
});

test('releases the in-flight entry after a failed fetch so a retry can succeed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-cache-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const key = { fileKey: 'abc', nodeId: '1:2' };
  let calls = 0;
  const fetchReference = async () => {
    if (++calls === 1) throw new Error('fetch failed');
    return { image: Buffer.from('image'), version: '2' };
  };
  await assert.rejects(cachedFigmaReference(key, { directory, fetchReference }), /fetch failed/);
  assert.equal((await cachedFigmaReference(key, { directory, fetchReference })).version, '2');
  assert.equal(calls, 2);
});
