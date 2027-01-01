import { access, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

// Watch reports are named by run time and a UUID. Keep the identifier intact
// so links continue to open the same report after the watcher restarts.
const reportId = /^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;

export function isWatchReportId(id) {
  return typeof id === 'string' && reportId.test(id);
}

function reportTime(id) {
  const match = reportId.exec(id);
  if (!match) return null;
  const iso = `${match[1]}:${match[2]}:${match[3]}.${match[4]}Z`;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && date.toISOString() === iso ? iso : null;
}

async function optionalFile(file, read = false) {
  try {
    return read ? await readFile(file, 'utf8') : await access(file).then(() => true);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Return recent completed watch reports, newest first. Partial runs are skipped. */
export async function readWatchHistory(directory, { limit = 20 } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid history limit.');
  const reports = resolve(directory, 'reports');
  let names;
  try {
    names = await readdir(reports, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const ids = names.filter(entry => entry.isDirectory() && reportTime(entry.name))
    .map(entry => entry.name).sort().reverse();
  const entries = [];
  for (const id of ids) {
    if (entries.length === limit) break;
    const folder = resolve(reports, id);
    const [contents, html] = await Promise.all([
      optionalFile(resolve(folder, 'report.json'), true), optionalFile(resolve(folder, 'report.html')),
    ]);
    if (!contents || !html) continue;
    let report;
    try { report = JSON.parse(contents); } catch { continue; }
    if (!Array.isArray(report?.baseline) || !report.baseline.length ||
        !report.baseline.every(screen => typeof screen?.name === 'string' &&
          Number.isFinite(screen.ratio) && screen.ratio >= 0 && screen.ratio <= 1)) continue;
    const [applicationFile, verification] = await Promise.all([
      optionalFile(resolve(folder, 'application.json'), true),
      optionalFile(resolve(folder, 'verification', 'report.html')),
    ]);
    let application;
    if (applicationFile) {
      try {
        const { status } = JSON.parse(applicationFile);
        if (status === 'applied' || status === 'failed') application = status;
      } catch { /* A partial application record does not invalidate the report. */ }
    }
    const base = `/agent/history/${id}`;
    entries.push({ id, at: reportTime(id), accepted: typeof report.accepted === 'string' ? report.accepted : null,
      baseline: report.baseline.map(({ name, ratio }) => ({ name, ratio })),
      ...(application && { application }), reportUrl: `${base}/report`,
      ...(verification && { verificationUrl: `${base}/verification` }),
    });
  }
  return entries;
}
