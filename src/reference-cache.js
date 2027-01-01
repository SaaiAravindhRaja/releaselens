import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { getFigmaReference } from './figma.js';

// Coordinate callers in this process. Atomic rename also protects readers from
// partial files, but separate processes can still fetch and replace in parallel.
const inFlight = new Map();

async function readCached(file, signal) {
  try {
    const saved = JSON.parse(await readFile(file, { encoding: 'utf8', signal }));
    signal?.throwIfAborted();
    return { ...saved, image: Buffer.from(saved.image, 'base64'), cached: true };
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function waitForEntry(entry, file, signal) {
  entry.waiters++;
  return new Promise((resolve, reject) => {
    let finished = false;
    function finish(callback, value) {
      if (finished) return;
      finished = true;
      signal?.removeEventListener('abort', abort);
      entry.waiters--;
      if (!entry.settled && entry.waiters === 0) {
        entry.controller.abort(new Error('All Figma reference callers aborted.'));
        if (inFlight.get(file) === entry) inFlight.delete(file);
      }
      callback(value);
    }
    function abort() { finish(reject, signal.reason); }
    signal?.addEventListener('abort', abort, { once: true });
    entry.promise.then(value => finish(resolve, value), error => finish(reject, error));
    if (signal?.aborted) abort();
  });
}

/** Keep an approved Figma snapshot stable across rehearsals until refreshed. */
export async function cachedFigmaReference(key, {
  directory, refresh = false, fetchReference = getFigmaReference, signal,
} = {}) {
  signal?.throwIfAborted();
  if (!directory || typeof key.fileKey !== 'string' || !/^[a-zA-Z0-9]+$/.test(key.fileKey) ||
      typeof key.nodeId !== 'string' || !/^\d+[:-]\d+$/.test(key.nodeId)) {
    throw new Error('A cache directory and valid Figma file key and node ID are required.');
  }
  const file = resolve(directory, `${key.fileKey}-${key.nodeId.replace(':', '-')}.json`);
  if (!refresh) {
    const saved = await readCached(file, signal);
    if (saved) return saved;
  }
  signal?.throwIfAborted();
  const active = inFlight.get(file);
  if (active) {
    const result = await waitForEntry(active, file, signal);
    // A refresh must fetch if the in-flight operation only read a saved copy.
    if (refresh && result.cached) {
      return cachedFigmaReference(key, { directory, refresh, fetchReference, signal });
    }
    return result;
  }

  const entry = { controller: new AbortController(), waiters: 0, settled: false };
  const sharedSignal = entry.controller.signal;
  entry.promise = (async () => {
    if (!refresh) {
      // Another fetch may have completed since the first cache read.
      const saved = await readCached(file, sharedSignal);
      if (saved) return saved;
    }
    sharedSignal.throwIfAborted();
    const reference = await fetchReference(key, { signal: sharedSignal });
    sharedSignal.throwIfAborted();
    await mkdir(directory, { recursive: true });
    sharedSignal.throwIfAborted();
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ ...reference, image: reference.image.toString('base64') }), { signal: sharedSignal });
      sharedSignal.throwIfAborted();
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
    return { ...reference, cached: false };
  })().finally(() => {
    entry.settled = true;
    if (inFlight.get(file) === entry) inFlight.delete(file);
  });
  inFlight.set(file, entry);
  return waitForEntry(entry, file, signal);
}
