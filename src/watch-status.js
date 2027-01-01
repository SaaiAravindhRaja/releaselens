import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Read the watcher's last recorded activity; timestamps are observations, not a live connection. */
export async function readWatchStatus(directory, now = Date.now()) {
  let contents;
  try {
    contents = await readFile(resolve(directory, 'heartbeat.json'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const status = JSON.parse(contents);
  if (!status || !['checking', 'waiting', 'stopped'].includes(status.phase) ||
      !Number.isSafeInteger(status.intervalMs) || status.intervalMs < 1 ||
      !Number.isFinite(Date.parse(status.updatedAt))) {
    throw new Error('Invalid watcher heartbeat.');
  }
  const updated = Date.parse(status.updatedAt);
  const allowance = Math.max(300_000, status.intervalMs);
  const stale = status.phase === 'checking' ? now - updated > allowance
    : status.phase === 'waiting' ? now - updated > status.intervalMs + allowance : false;
  return { ...status, stale };
}
