import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, access, symlink } from 'node:fs/promises';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyStylesheet } from '../src/apply.js';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'app.css');
  await writeFile(file, '.button { padding: 4px; }\n');
  return file;
}

test('keeps a stylesheet patch only after verification passes', async t => {
  const file = await fixture(t);
  await applyStylesheet({ file, css: '.button { padding: 8px; }', verify: async () => {
    assert.match(await readFile(file, 'utf8'), /padding: 8px/);
    return true;
  } });
  assert.match(await readFile(file, 'utf8'), /padding: 8px/);
});

test('restores the original stylesheet when verification fails', async t => {
  const file = await fixture(t);
  await assert.rejects(applyStylesheet({
    file, css: '.button { padding: 8px; }', verify: async () => false,
  }), /verification failed/i);
  assert.equal(await readFile(file, 'utf8'), '.button { padding: 4px; }\n');
});

test('does not overwrite a concurrent edit during rollback', async t => {
  const file = await fixture(t);
  await assert.rejects(applyStylesheet({
    file, css: '.button { padding: 8px; }', verify: async () => {
      await writeFile(file, 'another edit');
      return false;
    },
  }), /changed during verification/i);
  assert.equal(await readFile(file, 'utf8'), 'another edit');
});

test('does not report success when the stylesheet changes during verification', async t => {
  const file = await fixture(t);
  await assert.rejects(applyStylesheet({
    file, css: '.button { padding: 8px; }', verify: async () => {
      await writeFile(file, 'another edit');
      return true;
    },
  }), /changed during verification/i);
  assert.equal(await readFile(file, 'utf8'), 'another edit');
});

test('serializes repairs of the same file, including through a symlink', async t => {
  const file = await fixture(t);
  const alias = join(dirname(file), 'alias.css');
  await symlink(file, alias);
  let enter;
  let finish;
  const entered = new Promise(resolve => { enter = resolve; });
  const finished = new Promise(resolve => { finish = resolve; });
  const first = applyStylesheet({ file, css: '.button { padding: 8px; }', verify: async () => {
    enter();
    return finished;
  } });
  await entered;
  await assert.rejects(applyStylesheet({ file: alias, css: '.button { padding: 8px; }',
    verify: async () => assert.fail('concurrent verification must not run') }), /Another repair holds/);
  finish(true);
  await first;
  assert.match(await readFile(file, 'utf8'), /padding: 8px/);
  await assert.rejects(access(`${file}.releaselens-lock`), { code: 'ENOENT' });
});

test('aborted repairs never write and failed verification releases the lock', async t => {
  const file = await fixture(t);
  const controller = new AbortController();
  controller.abort(new Error('stopped'));
  await assert.rejects(applyStylesheet({ file, css: '.button{}', signal: controller.signal,
    verify: async () => assert.fail('must not verify') }), /stopped/);
  await assert.rejects(applyStylesheet({ file, css: '.button{}', verify: async () => false }), /verification failed/);
  await assert.rejects(access(`${file}.releaselens-lock`), { code: 'ENOENT' });
  assert.equal(await readFile(file, 'utf8'), '.button { padding: 4px; }\n');
});

test('preserves original bytes on both successful application and rollback', async t => {
  const file = await fixture(t);
  const original = Buffer.from([0x2f, 0x2a, 0xff, 0x2a, 0x2f, 0x0a]);
  await writeFile(file, original);
  await assert.rejects(applyStylesheet({ file, css: '.button{}', verify: async () => false }), /verification failed/);
  assert.deepEqual(await readFile(file), original);
  await applyStylesheet({ file, css: '.button{}', verify: async () => true });
  const updated = await readFile(file);
  assert.deepEqual(updated.subarray(0, original.length), original);
  assert.match(updated.subarray(original.length).toString(), /ReleaseLens verified patch/);
});

test('rolls back a partial append after an I/O failure', async t => {
  const file = await fixture(t);
  const append = fsPromises.appendFile;
  const mock = t.mock.method(fsPromises, 'appendFile', async (target, bytes, options) => {
    await append(target, bytes.subarray(0, 7), options);
    throw new Error('simulated write failure');
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(applyStylesheet({ file, css: '.button{}', verify: async () => assert.fail('must not verify') }), /simulated write failure/);
    assert.equal(await readFile(file, 'utf8'), '.button { padding: 4px; }\n');
    await assert.rejects(access(`${file}.releaselens-lock`), { code: 'ENOENT' });
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('preserves an edit made after the snapshot and before append', async t => {
  const file = await fixture(t);
  const append = fsPromises.appendFile;
  const mock = t.mock.method(fsPromises, 'appendFile', async (target, bytes, options) => {
    await append(target, '/* concurrent edit */');
    return append(target, bytes, options);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(applyStylesheet({ file, css: '.button{}', verify: async () => assert.fail('must not verify') }), /concurrent edit was preserved/);
    assert.match(await readFile(file, 'utf8'), /concurrent edit/);
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});
