import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { formatRehearsalReport } from './inspect-report.js';
import { reportScreenPrefix } from './report-store.js';
import { runRehearsal } from './rehearsal.js';
import { createIgnoreMask } from './comparison-mask.js';
import { validateConfig } from './config.js';

/** Compare decoded pixels, excluding saved ignored regions and optional demo antialias noise. */
export function sameSavedScreenshot(saved, current, ignoreRegions = [], maxAntialiasPixels = 0) {
  const a = PNG.sync.read(saved);
  const b = PNG.sync.read(current);
  if (a.width !== b.width || a.height !== b.height) return false;
  const { mask } = createIgnoreMask(a.width, a.height, ignoreRegions);
  if (mask) {
    for (let index = 0; index < mask.length; index++) {
      if (!mask[index]) continue;
      a.data.fill(0, index * 4, index * 4 + 4);
      b.data.fill(0, index * 4, index * 4 + 4);
    }
  }
  if (a.data.equals(b.data)) return true;
  // The local demo can opt into a small allowance for browser antialiasing.
  // Configured projects keep the exact comparison by default.
  if (!Number.isSafeInteger(maxAntialiasPixels) || maxAntialiasPixels < 1 || maxAntialiasPixels > 64) return false;
  let different = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] ||
        a.data[i + 2] !== b.data[i + 2] || a.data[i + 3] !== b.data[i + 3]) {
      if (++different > maxAntialiasPixels) return false;
    }
  }
  return pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.1 }) === 0;
}

/** Recheck a saved accepted patch against its original reference and baseline. */
export async function replaySavedReport({ config, baseDir = process.cwd(), reportDirectory,
  signal, run = runRehearsal, maxAntialiasPixels = 0 }) {
  signal?.throwIfAborted();
  validateConfig(config);
  if (typeof reportDirectory !== 'string' || !reportDirectory.trim()) throw new Error('A report directory is required.');
  const directory = resolve(reportDirectory);
  const report = JSON.parse(await readFile(resolve(directory, 'report.json'), 'utf8'));
  formatRehearsalReport(report);
  const accepted = report.attempts.filter(attempt => attempt.accepted && attempt.name === report.accepted);
  if (!report.accepted || accepted.length !== 1) throw new Error('The saved report has no unambiguous accepted candidate.');
  const css = await readFile(resolve(directory, 'repair.css'), 'utf8');
  if (!css.trim()) throw new Error('The saved repair.css is empty.');
  const attemptIndex = report.attempts.indexOf(accepted[0]);
  const preview = await readFile(resolve(directory, `attempt-${reportScreenPrefix(attemptIndex, report.accepted)}`, 'preview.css'), 'utf8');
  if (css !== preview) throw new Error('The saved repair.css differs from the accepted preview.');
  const snapshots = new Map();
  const references = new Map((Array.isArray(report.references) ? report.references : []).map(reference => [reference.screen, reference]));
  if (report.baseline.length !== config.screens.length) throw new Error('The config screens do not match the saved report.');
  for (const [index, screen] of report.baseline.entries()) {
    const configured = config.screens.find(item => item.name === screen.name);
    if (!configured || JSON.stringify(configured.ignoreRegions ?? []) !== JSON.stringify(screen.ignoreRegions ?? [])) {
      throw new Error(`The config for ${screen.name} does not match the saved report.`);
    }
    const prefix = resolve(directory, 'baseline', reportScreenPrefix(index, screen.name));
    snapshots.set(screen.name, { reference: await readFile(`${prefix}-reference.png`),
      actual: await readFile(`${prefix}-actual.png`), ignoreRegions: screen.ignoreRegions });
  }
  const replayConfig = { ...config, candidates: [{ name: report.accepted, css }],
    screens: config.screens.map(({ mappings: _mappings, ...screen }) => screen) };
  const result = await run(replayConfig, { baseDir, repair: true, signal,
    loadReference: async screen => ({ image: snapshots.get(screen.name).reference,
      version: references.get(screen.name)?.version, cached: references.get(screen.name)?.cached }),
  });
  signal?.throwIfAborted();
  for (const screen of result.baseline) {
    const saved = snapshots.get(screen.name);
    if (!saved || !sameSavedScreenshot(saved.actual, screen.actual, saved.ignoreRegions, maxAntialiasPixels)) {
      throw new Error(`The current ${screen.name} screen differs from the saved baseline. Run a new rehearsal.`);
    }
  }
  if (!result.accepted || result.accepted.name !== report.accepted) {
    throw new Error('The saved patch no longer passes the current screen checks. Run a new rehearsal.');
  }
  return result;
}
