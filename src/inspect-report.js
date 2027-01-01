import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

function validScreen(screen) {
  return screen && typeof screen.name === 'string' && screen.name.trim() &&
    Number.isFinite(screen.ratio) && screen.ratio >= 0 && screen.ratio <= 1 &&
    Number.isSafeInteger(screen.differentPixels) && screen.differentPixels >= 0;
}

function validateReport(report) {
  if (!report || !Array.isArray(report.baseline) || !report.baseline.length ||
      !report.baseline.every(validScreen) || !Array.isArray(report.attempts) ||
      !(report.accepted === null || typeof report.accepted === 'string')) {
    throw new Error('Report must contain baseline screens, attempts and an accepted candidate name or null.');
  }
  const names = new Set(report.baseline.map(screen => screen.name));
  if (names.size !== report.baseline.length) throw new Error('Report baseline screen names must be unique.');
  for (const attempt of report.attempts) {
    if (!attempt || typeof attempt.name !== 'string' || !attempt.name.trim() ||
        typeof attempt.accepted !== 'boolean' || !Array.isArray(attempt.screens) ||
        !attempt.screens.every(validScreen)) {
      throw new Error('Report contains an invalid candidate or candidate screen.');
    }
  }
  return report;
}

function percentage(ratio) {
  return `${(ratio * 100).toFixed(3)}%`;
}

/** Format a saved report without opening a browser or modifying its files. */
export function formatRehearsalReport(report) {
  validateReport(report);
  const baseline = new Map(report.baseline.map(screen => [screen.name, screen]));
  const lines = [`Accepted candidate: ${report.accepted ?? 'none'}`, 'Baseline'];
  for (const screen of report.baseline) {
    lines.push(`  ${screen.name}: ${percentage(screen.ratio)} different (${screen.differentPixels} pixels)`);
  }
  if (!report.attempts.length) lines.push('Candidates: none');
  for (const attempt of report.attempts) {
    const reason = typeof attempt.decision?.reason === 'string' ? ` (${attempt.decision.reason})` : '';
    lines.push(`${attempt.name}: ${attempt.accepted ? 'accepted' : 'rejected'}${reason}`);
    if (attempt.error) lines.push(`  Preview error: ${attempt.error}`);
    for (const screen of attempt.screens) {
      const original = baseline.get(screen.name);
      const delta = original ? (screen.ratio - original.ratio) * 100 : null;
      const change = delta === null ? '' : `, ${delta > 0 ? '+' : ''}${delta.toFixed(3)} percentage points from baseline`;
      lines.push(`  ${screen.name}: ${percentage(screen.ratio)} different (${screen.differentPixels} pixels${change})`);
    }
  }
  return lines.join('\n');
}

/** Read report.json from a saved rehearsal directory. */
export async function inspectRehearsalReport(directory) {
  if (typeof directory !== 'string' || !directory.trim()) throw new Error('A report directory is required.');
  const file = join(resolve(directory), 'report.json');
  let contents;
  try {
    contents = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`No report.json found in ${resolve(directory)}.`);
    throw error;
  }
  let report;
  try {
    report = JSON.parse(contents);
  } catch {
    throw new Error(`Invalid JSON in ${file}.`);
  }
  return formatRehearsalReport(report);
}
