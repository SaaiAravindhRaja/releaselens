import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { runWatchCycle, watchRehearsals } from '../src/watch.js';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'releaselens-watch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = join(root, 'config.json');
  const directory = join(root, 'watch');
  const config = {
    screens: [{ name: 'home', url: 'local:home', width: 100, height: 100, reference: { file: 'home.png' } }],
  };
  await writeFile(configPath, JSON.stringify(config));
  return { root, configPath, directory, config };
}

function result({ cached = false, version = '1', image = 'actual', css = '.button{}' } = {}) {
  const screen = {
    name: 'home', ratio: 0.2, differentPixels: 2000,
    reference: Buffer.from('reference'), actual: Buffer.from(image), diff: Buffer.from('diff'),
  };
  const attempt = { name: 'mapped', css, accepted: true, screens: [{ ...screen, ratio: 0 }] };
  return {
    baseline: [screen], attempts: [attempt], accepted: attempt,
    references: [{ screen: 'home', version, cached }],
  };
}

async function saveStub(_result, directory) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'report.html'), 'report');
}

test('persists and deduplicates across restarts, ignoring cache hits and JSON key order', async t => {
  const { root, configPath, directory, config } = await fixture(t);
  let saved = 0;
  let current = result();
  const run = async (_config, options) => {
    assert.equal(options.baseDir, root);
    assert.equal(options.repair, true);
    assert.equal(typeof options.figma, 'function');
    return current;
  };
  const save = async (...args) => { saved++; await saveStub(...args); };
  const first = await runWatchCycle({ configPath, directory, run, save });
  assert.equal(first.status, 'changed');
  assert.equal(dirname(first.reportDir), join(directory, 'reports'));
  assert.equal(await readFile(join(first.reportDir, 'report.html'), 'utf8'), 'report');
  current = result({ cached: true });
  await writeFile(configPath, JSON.stringify({ screens: config.screens }, null, 4));
  const second = await runWatchCycle({ configPath, directory, run, save });
  assert.deepEqual(second, { ...first, status: 'unchanged' });
  assert.equal(saved, 1);
  assert.equal((await readdir(join(directory, 'reports'))).length, 1);
  const state = JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'));
  assert.equal(state.fingerprint, first.fingerprint);
});

test('changes in versions, screenshots, candidate CSS and config each save a new report', async t => {
  const { configPath, directory, config } = await fixture(t);
  let current = result();
  const options = { configPath, directory, run: async () => current, save: saveStub };
  let previous = await runWatchCycle(options);
  for (const next of [
    result({ version: '2' }),
    result({ version: '2', image: 'different' }),
    result({ version: '2', image: 'different', css: '.button{padding:2px}' }),
  ]) {
    current = next;
    const cycle = await runWatchCycle(options);
    assert.equal(cycle.status, 'changed');
    assert.notEqual(cycle.fingerprint, previous.fingerprint);
    assert.notEqual(cycle.reportDir, previous.reportDir);
    previous = cycle;
  }
  config.maxIncrease = 0.1;
  await writeFile(configPath, JSON.stringify(config));
  const last = await runWatchCycle(options);
  assert.equal(last.status, 'changed');
  assert.notEqual(last.fingerprint, previous.fingerprint);
  assert.equal((await readdir(join(directory, 'reports'))).length, 5);
});

test('a failed save leaves the last successful state intact', async t => {
  const { configPath, directory } = await fixture(t);
  const first = await runWatchCycle({ configPath, directory, run: async () => result(), save: saveStub });
  await assert.rejects(runWatchCycle({
    configPath, directory, run: async () => result({ image: 'new' }),
    save: async () => { throw new Error('disk unavailable'); },
  }), /disk unavailable/);
  const state = JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'));
  assert.equal(state.fingerprint, first.fingerprint);
  assert.equal(state.reportDir, first.reportDir);
});

test('recreates a missing report even when the fingerprint is unchanged', async t => {
  const { configPath, directory } = await fixture(t);
  const options = { configPath, directory, run: async () => result(), save: saveStub };
  const first = await runWatchCycle(options);
  await rm(first.reportDir, { recursive: true });
  const second = await runWatchCycle(options);
  assert.equal(second.status, 'changed');
  assert.equal(second.fingerprint, first.fingerprint);
  assert.notEqual(second.reportDir, first.reportDir);
});

test('ignores changes inside excluded pixels when deduplicating reports', async t => {
  const { configPath, directory, config } = await fixture(t);
  config.screens[0].ignoreRegions = [{ x: 0, y: 0, width: 1, height: 1 }];
  await writeFile(configPath, JSON.stringify(config));
  function image(first, second) {
    const png = new PNG({ width: 2, height: 1 });
    png.data.set([first, 0, 0, 255, second, 0, 0, 255]);
    return PNG.sync.write(png);
  }
  function current(first, second) {
    const data = result();
    data.baseline[0].ignoreRegions = config.screens[0].ignoreRegions;
    for (const key of ['reference', 'actual', 'diff']) data.baseline[0][key] = image(first, second);
    data.attempts = [];
    data.accepted = null;
    return data;
  }
  let value = current(1, 2);
  const options = { configPath, directory, run: async () => value, save: saveStub };
  const initial = await runWatchCycle(options);
  value = current(99, 2);
  assert.equal((await runWatchCycle(options)).status, 'unchanged');
  value = current(99, 3);
  const changed = await runWatchCycle(options);
  assert.equal(changed.status, 'changed');
  assert.notEqual(changed.fingerprint, initial.fingerprint);
});

test('runs immediately, retries errors, and never overlaps cycles', async t => {
  const { configPath, directory } = await fixture(t);
  const controller = new AbortController();
  const events = [];
  let calls = 0;
  let active = 0;
  let waits = 0;
  await watchRehearsals({
    configPath, directory, intervalMs: 10, signal: controller.signal, save: saveStub,
    run: async () => {
      assert.equal(active++, 0);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      if (++calls === 1) throw new Error('temporary failure');
      return result();
    },
    wait: async ms => {
      assert.equal(ms, 10);
      if (++waits === 3) controller.abort();
    },
    onEvent: event => events.push(event),
  });
  assert.deepEqual(events.map(event => event.type === 'error' ? event.error.message : event.status),
    ['temporary failure', 'changed', 'unchanged']);
});

test('aborts a pending timer and validates intervals', async t => {
  const { configPath, directory } = await fixture(t);
  const controller = new AbortController();
  const events = [];
  await watchRehearsals({
    configPath, directory, intervalMs: 60_000, signal: controller.signal,
    run: async () => result(), save: saveStub,
    onEvent: event => {
      events.push(event);
      setImmediate(() => controller.abort());
    },
  });
  assert.equal(events.length, 1);
  await watchRehearsals({
    configPath, directory, intervalMs: 1, signal: controller.signal,
    run: async () => assert.fail('already aborted'),
  });
  for (const intervalMs of [0, -1, 1.5, NaN, Infinity]) {
    await assert.rejects(watchRehearsals({ configPath, directory, intervalMs }), /intervalMs/);
  }
});

async function withStylesheet(t) {
  const fixtureData = await fixture(t);
  const { root, configPath, config } = fixtureData;
  config.stylesheet = 'app.css';
  await writeFile(configPath, JSON.stringify(config));
  await writeFile(join(root, 'app.css'), 'body {}');
  return fixtureData;
}

test('applies only after saving a preview and deduplicates across restarts', async t => {
  const { root, configPath, directory } = await withStylesheet(t);
  let applied = 0;
  const options = { configPath, directory, run: async () => result(), save: saveStub,
    applyRepair: async ({ config, result: preview, baseDir, output }) => {
      applied++;
      assert.equal(baseDir, root);
      assert.equal(config.stylesheet, 'app.css');
      assert.equal(preview.accepted.name, 'mapped');
      assert.equal(await readFile(join(output, 'report.html'), 'utf8'), 'report');
    } };
  const preview = await runWatchCycle(options);
  assert.equal(preview.status, 'changed');
  assert.equal(applied, 0);
  const appliedCycle = await runWatchCycle({ ...options, apply: true });
  assert.deepEqual(appliedCycle.application, { status: 'applied' });
  assert.equal(applied, 1);
  assert.deepEqual(await runWatchCycle({ ...options, apply: true }), { ...appliedCycle, status: 'unchanged' });
  assert.equal(applied, 1);
});

test('preserves successful state and suppresses retries of an unchanged failed apply', async t => {
  const { configPath, directory } = await withStylesheet(t);
  let current = result();
  let attempts = 0;
  const options = { configPath, directory, apply: true, run: async () => current, save: saveStub,
    applyRepair: async () => { if (++attempts > 1) throw new Error('verification failed'); } };
  const first = await runWatchCycle(options);
  current = result({ image: 'new' });
  const failure = await runWatchCycle(options);
  assert.deepEqual(failure.application, { status: 'failed', error: 'verification failed' });
  assert.equal(await readFile(join(failure.reportDir, 'report.html'), 'utf8'), 'report');
  const state = JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'));
  assert.equal(state.fingerprint, first.fingerprint);
  assert.equal(state.reportDir, first.reportDir);
  assert.equal(state.failedApply.fingerprint, failure.fingerprint);
  assert.deepEqual(await runWatchCycle(options), { ...failure, status: 'unchanged' });
  assert.equal(attempts, 2);
  await rm(failure.reportDir, { recursive: true });
  const restored = await runWatchCycle(options);
  assert.deepEqual(restored.application, failure.application);
  assert.equal(attempts, 2);
});

test('validates the stylesheet before running and skips unaccepted patches', async t => {
  const { configPath, directory, config } = await fixture(t);
  let runs = 0;
  const options = { configPath, directory, apply: true, save: saveStub,
    run: async () => { runs++; return { ...result(), attempts: [], accepted: null }; },
    applyRepair: async () => assert.fail('unaccepted patch must not be applied') };
  await assert.rejects(runWatchCycle(options), /configured CSS stylesheet/);
  config.stylesheet = 'missing.css';
  await writeFile(configPath, JSON.stringify(config));
  await assert.rejects(runWatchCycle(options), { code: 'ENOENT' });
  assert.equal(runs, 0);
  await writeFile(join(dirname(configPath), 'missing.css'), '');
  const cycle = await runWatchCycle(options);
  assert.deepEqual(cycle.application, { status: 'no-accepted-patch' });
  assert.equal(runs, 1);
});

test('reports applied patches even when artifact saving fails after verification', async t => {
  const { configPath, directory } = await withStylesheet(t);
  let applied = 0;
  const options = { configPath, directory, apply: true, run: async () => result(), save: saveStub,
    applyRepair: async () => { applied++; throw Object.assign(new Error('artifact unavailable'), { applied: true }); } };
  const cycle = await runWatchCycle(options);
  assert.deepEqual(cycle.application, { status: 'applied', artifactError: 'artifact unavailable' });
  assert.deepEqual(await runWatchCycle(options), { ...cycle, status: 'unchanged' });
  assert.equal(applied, 1);
});

test('forwards opt-in apply and its failure in watch cycle events', async t => {
  const { configPath, directory } = await withStylesheet(t);
  const controller = new AbortController();
  const events = [];
  await watchRehearsals({ configPath, directory, intervalMs: 1, apply: true, signal: controller.signal,
    run: async () => result(), save: saveStub, applyRepair: async () => { throw new Error('failed'); },
    wait: async () => controller.abort(), onEvent: event => events.push(event) });
  assert.equal(events[0].type, 'cycle');
  assert.deepEqual(events[0].application, { status: 'failed', error: 'failed' });
});

test('clears a failed application when the watcher returns to its previous successful result', async t => {
  const { configPath, directory } = await withStylesheet(t);
  let current = result({ image: 'A' });
  let applications = 0;
  const options = {
    configPath, directory, apply: true, save: saveStub,
    run: async () => current,
    applyRepair: async () => {
      if (++applications === 2) throw new Error('verification failed');
    },
  };
  const first = await runWatchCycle(options);
  current = result({ image: 'B' });
  const failed = await runWatchCycle(options);
  assert.equal(failed.application.status, 'failed');
  current = result({ image: 'A' });
  const recovered = await runWatchCycle(options);
  assert.equal(recovered.fingerprint, first.fingerprint);
  assert.equal(recovered.application.status, 'applied');
  const state = JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'));
  assert.equal(state.fingerprint, first.fingerprint);
  assert.equal(state.failedApply, undefined);
  current = result({ image: 'B' });
  const retried = await runWatchCycle(options);
  assert.equal(retried.fingerprint, failed.fingerprint);
  assert.equal(retried.application.status, 'applied');
  assert.equal(applications, 3);
});

test('explicit retry overrides a matching successful fingerprint and failed attempt', async t => {
  const { configPath, directory } = await withStylesheet(t);
  let applications = 0;
  const options = {
    configPath, directory, apply: true, save: saveStub,
    run: async () => result(), applyRepair: async () => { applications++; },
  };
  const first = await runWatchCycle(options);
  const stateFile = join(directory, 'state.json');
  const state = JSON.parse(await readFile(stateFile, 'utf8'));
  state.failedApply = {
    fingerprint: first.fingerprint, reportDir: first.reportDir,
    application: { status: 'failed', error: 'previous failure' },
  };
  await writeFile(stateFile, JSON.stringify(state));
  const retried = await runWatchCycle({ ...options, retryFailed: true });
  assert.equal(retried.status, 'changed');
  assert.equal(retried.application.status, 'applied');
  assert.equal(applications, 2);
  assert.equal(JSON.parse(await readFile(stateFile, 'utf8')).failedApply, undefined);
});

test('retries an unchanged failed apply only when explicitly requested', async t => {
  const { configPath, directory } = await withStylesheet(t);
  let calls = 0;
  const options = { configPath, directory, apply: true, run: async () => result(), save: saveStub,
    applyRepair: async () => { if (++calls === 1) throw new Error('temporary'); } };
  assert.equal((await runWatchCycle(options)).application.status, 'failed');
  assert.equal((await runWatchCycle(options)).status, 'unchanged');
  const retried = await runWatchCycle({ ...options, retryFailed: true });
  assert.equal(retried.application.status, 'applied');
  assert.equal((await runWatchCycle(options)).status, 'unchanged');
  assert.equal(calls, 2);
});

test('aborting a pending rehearsal prevents any subsequent apply or event', async t => {
  const { configPath, directory } = await withStylesheet(t);
  const controller = new AbortController();
  let started;
  let complete;
  const start = new Promise(resolve => { started = resolve; });
  const pending = new Promise(resolve => { complete = resolve; });
  const watching = watchRehearsals({ configPath, directory, intervalMs: 1, apply: true,
    signal: controller.signal, run: async () => { started(); return pending; },
    save: async () => assert.fail('must not save'),
    applyRepair: async () => assert.fail('must not apply'),
    onEvent: () => assert.fail('must not emit an event after abort') });
  await start;
  controller.abort();
  complete(result());
  await watching;
});

test('explicit startup retry survives a failed rehearsal and is consumed once', async t => {
  const { configPath, directory } = await withStylesheet(t);
  await runWatchCycle({ configPath, directory, apply: true, run: async () => result(), save: saveStub,
    applyRepair: async () => { throw new Error('temporary'); } });
  const controller = new AbortController();
  let runs = 0;
  let applies = 0;
  const events = [];
  await watchRehearsals({ configPath, directory, intervalMs: 1, apply: true, retryFailed: true,
    signal: controller.signal, save: saveStub,
    run: async () => { if (++runs === 1) throw new Error('capture failed'); return result(); },
    applyRepair: async () => { applies++; }, onEvent: event => events.push(event),
    wait: async () => { if (runs === 3) controller.abort(); } });
  assert.equal(applies, 1);
  assert.deepEqual(events.map(event => event.type === 'error' ? 'error' : event.status), ['error', 'changed', 'unchanged']);
});

test('keeps the last verified application after a later clean preview', async t => {
  const { configPath, directory } = await withStylesheet(t);
  let current = result();
  const options = { configPath, directory, apply: true, run: async () => current, save: saveStub,
    applyRepair: async () => ({}) };
  const applied = await runWatchCycle(options);
  current = { ...result({ image: 'clean' }), attempts: [], accepted: null };
  const clean = await runWatchCycle(options);
  assert.equal(clean.application.status, 'no-accepted-patch');
  const state = JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'));
  assert.equal(state.lastApplied.reportDir, applied.reportDir);
  assert.equal(state.lastApplied.fingerprint, applied.fingerprint);
  assert.equal(state.lastApplied.application.status, 'applied');
  assert.ok(!Number.isNaN(Date.parse(state.lastApplied.at)));
});

test('migrates an older applied state before a later clean preview', async t => {
  const { configPath, directory } = await withStylesheet(t);
  const first = await runWatchCycle({ configPath, directory, apply: true, run: async () => result(),
    save: saveStub, applyRepair: async () => ({}) });
  const stateFile = join(directory, 'state.json');
  const legacy = JSON.parse(await readFile(stateFile, 'utf8'));
  delete legacy.lastApplied;
  await writeFile(stateFile, JSON.stringify(legacy));
  const clean = { ...result({ image: 'clean' }), attempts: [], accepted: null };
  await runWatchCycle({ configPath, directory, apply: true, run: async () => clean, save: saveStub });
  const migrated = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.equal(migrated.lastApplied.reportDir, first.reportDir);
  assert.equal(migrated.lastApplied.at, null);
});
