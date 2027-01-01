import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyVerifiedRepair } from '../src/verified-repair.js';

async function fixture(t) {
  const baseDir = await mkdtemp(join(tmpdir(), 'releaselens-verified-'));
  t.after(() => rm(baseDir, { recursive: true, force: true }));
  const output = join(baseDir, 'report');
  await mkdir(output);
  const file = join(baseDir, 'app.css');
  const original = '.button { padding: 4px; }\n';
  await writeFile(file, original);
  const image = Buffer.from('reference');
  const screen = (name, ratio) => ({
    name, ratio, differentPixels: ratio * 100, reference: image,
    actual: Buffer.from('actual'), diff: Buffer.from('diff'),
  });
  const config = { stylesheet: 'app.css', maxIncrease: 0.01 };
  const result = {
    baseline: [screen('home', 0.5), screen('checkout', 0.1)],
    accepted: { css: '.button { padding: 8px; }', screens: [screen('home', 0.2), screen('checkout', 0.1)] },
  };
  const run = async (received, options) => {
    assert.equal(received, config);
    assert.equal(options.baseDir, baseDir);
    assert.equal(options.repair, false);
    assert.equal((await options.loadReference({ name: 'home' })).image, image);
    assert.match(await readFile(file, 'utf8'), /padding: 8px/);
    return { baseline: [screen('home', 0.2), screen('checkout', 0.1)], attempts: [], accepted: null };
  };
  return { baseDir, output, file, original, config, result, run, screen };
}

test('applies and records verification using the original reference snapshots', async t => {
  const f = await fixture(t);
  const { file, verified } = await applyVerifiedRepair(f);
  assert.equal(file, f.file);
  assert.equal(verified.baseline[0].ratio, 0.2);
  assert.match(await readFile(file, 'utf8'), /padding: 8px/);
  const application = JSON.parse(await readFile(join(f.output, 'application.json'), 'utf8'));
  assert.equal(application.status, 'applied');
  assert.equal(application.verificationReport, 'verification/report.html');
  assert.match(await readFile(join(f.output, application.verificationReport), 'utf8'), /ReleaseLens rehearsal report/);
  const report = JSON.parse(await readFile(join(f.output, 'verification', 'report.json'), 'utf8'));
  assert.equal(report.baseline[0].ratio, 0.2);
});

test('rolls back when verification exceeds the preview bound or fails to improve', async t => {
  for (const ratios of [[0.3, 0.1], [0.5, 0.1]]) {
    const f = await fixture(t);
    await assert.rejects(applyVerifiedRepair({
      ...f, run: async () => ({
        baseline: [f.screen('home', ratios[0]), f.screen('checkout', ratios[1])],
      }),
    }), /verification failed/i);
    assert.equal(await readFile(f.file, 'utf8'), f.original);
    const application = JSON.parse(await readFile(join(f.output, 'application.json'), 'utf8'));
    assert.equal(application.status, 'failed');
  }
});

test('preserves a concurrent stylesheet edit and reports failure', async t => {
  const f = await fixture(t);
  await assert.rejects(applyVerifiedRepair({
    ...f, run: async () => {
      await writeFile(f.file, 'concurrent edit');
      return { baseline: [f.screen('home', 0.2), f.screen('checkout', 0.1)] };
    },
  }), /concurrent edit was preserved/i);
  assert.equal(await readFile(f.file, 'utf8'), 'concurrent edit');
  assert.equal(JSON.parse(await readFile(join(f.output, 'application.json'), 'utf8')).status, 'failed');
});

test('rejects incomplete verification and restores the stylesheet', async t => {
  const f = await fixture(t);
  await assert.rejects(applyVerifiedRepair({
    ...f, run: async () => ({ baseline: [f.screen('home', 0.2)] }),
  }), /verification failed/i);
  assert.equal(await readFile(f.file, 'utf8'), f.original);
});

test('records the applied state when verification artifacts cannot be saved', async t => {
  const f = await fixture(t);
  await mkdir(join(f.output, 'verification'));
  await assert.rejects(applyVerifiedRepair(f), error => {
    assert.match(error.message, /applied and verified, but verification artifacts could not be saved/);
    assert.equal(error.applied, true);
    return true;
  });
  assert.match(await readFile(f.file, 'utf8'), /padding: 8px/);
  const application = JSON.parse(await readFile(join(f.output, 'application.json'), 'utf8'));
  assert.equal(application.status, 'applied');
  assert.equal(application.verificationReport, null);
  assert.ok(application.artifactError);
});

test('validates the patch and snapshots before changing the stylesheet', async t => {
  const f = await fixture(t);
  await assert.rejects(applyVerifiedRepair({ ...f, config: {} }), /stylesheet path/);
  await assert.rejects(applyVerifiedRepair({ ...f, result: { ...f.result, accepted: null } }), /No verified preview/);
  await assert.rejects(applyVerifiedRepair({
    ...f, result: { ...f.result, accepted: { ...f.result.accepted, screens: [] } },
  }), /Missing preview screens/);
  assert.equal(await readFile(f.file, 'utf8'), f.original);
});
