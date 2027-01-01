import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { formatRehearsalReport, inspectRehearsalReport } from '../src/inspect-report.js';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));

function report() {
  return {
    baseline: [
      { name: 'Home', ratio: 0, differentPixels: 0 },
      { name: 'Checkout', ratio: 0.02, differentPixels: 20 },
    ],
    attempts: [
      { name: 'Shared', accepted: false, decision: { reason: 'regression' }, screens: [
        { name: 'Home', ratio: 0.01, differentPixels: 10 },
        { name: 'Checkout', ratio: 0, differentPixels: 0 },
      ] },
      { name: 'Scoped', accepted: true, decision: { reason: 'improved' }, screens: [
        { name: 'Home', ratio: 0, differentPixels: 0 },
        { name: 'Checkout', ratio: 0, differentPixels: 0 },
      ] },
    ],
    accepted: 'Scoped',
  };
}

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'releaselens-inspect-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test('formats baseline, candidate decisions and screen changes', () => {
  const text = formatRehearsalReport(report());
  assert.match(text, /Accepted candidate: Scoped/);
  assert.match(text, /Checkout: 2\.000% different \(20 pixels\)/);
  assert.match(text, /Shared: rejected \(regression\)/);
  assert.match(text, /\+1\.000 percentage points from baseline/);
  assert.match(text, /Scoped: accepted \(improved\)/);
  assert.match(text, /-2\.000 percentage points from baseline/);
});

test('handles comparison-only and failed previews', () => {
  const value = report();
  value.accepted = null;
  value.attempts = [{ name: 'Broken', accepted: false, screens: [], error: 'Page timed out',
    decision: { reason: 'preview-failed' } }];
  assert.match(formatRehearsalReport(value), /Preview error: Page timed out/);
  value.attempts = [];
  assert.match(formatRehearsalReport(value), /Accepted candidate: none[\s\S]*Candidates: none/);
});

test('CLI inspects a saved report and reports invalid inputs with a nonzero exit', async t => {
  const path = await directory(t);
  await writeFile(join(path, 'report.json'), JSON.stringify(report()));
  assert.equal(await inspectRehearsalReport(path), formatRehearsalReport(report()));
  assert.match((await run(process.execPath, [cli, 'inspect', path])).stdout, /Scoped: accepted/);
  await assert.rejects(run(process.execPath, [cli, 'inspect']), error =>
    error.code === 1 && error.stderr.includes('Usage:'));
  await assert.rejects(run(process.execPath, [cli, 'inspect', join(path, 'missing')]), error =>
    error.code === 1 && error.stderr.includes('No report.json found'));
  await writeFile(join(path, 'report.json'), '{');
  await assert.rejects(run(process.execPath, [cli, 'inspect', path]), error =>
    error.code === 1 && error.stderr.includes('Invalid JSON'));
  await writeFile(join(path, 'report.json'), JSON.stringify({ baseline: [] }));
  await assert.rejects(run(process.execPath, [cli, 'inspect', path]), error =>
    error.code === 1 && error.stderr.includes('Report must contain'));
});
