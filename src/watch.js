import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { validateConfig } from './config.js';
import { cachedFigmaReference } from './reference-cache.js';
import { saveRehearsalReport } from './report-store.js';
import { runRehearsal } from './rehearsal.js';
import { PNG } from 'pngjs';
import { validateIgnoreRegions } from './comparison-mask.js';
import { applyVerifiedRepair } from './verified-repair.js';
import { readWatchStatus } from './watch-status.js';

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function fingerprint(config, result) {
  const hash = createHash('sha256');
  function add(label, value) {
    const bytes = Buffer.isBuffer(value) || value instanceof Uint8Array
      ? Buffer.from(value) : Buffer.from(JSON.stringify(canonical(value)) ?? 'undefined');
    hash.update(`${label.length}:${label}${bytes.length}:`);
    hash.update(bytes);
  }
  function screens(label, items) {
    for (const [index, screen] of items.entries()) {
      const { reference, actual, diff, ...details } = screen;
      add(`${label}.${index}.details`, details);
      for (const [kind, image] of Object.entries({ reference, actual, diff })) {
        let pixels = image;
        if (screen.ignoreRegions?.length) {
          const png = PNG.sync.read(image);
          validateIgnoreRegions(screen.ignoreRegions, png.width, png.height);
          for (const { x, y, width, height } of screen.ignoreRegions) {
            for (let row = y; row < y + height; row++) {
              png.data.fill(0, (row * png.width + x) * 4, (row * png.width + x + width) * 4);
            }
          }
          pixels = png.data;
        }
        add(`${label}.${index}.${kind}`, pixels);
      }
    }
  }
  add('config', config);
  // A cache hit changes transport metadata, even when the reference is identical.
  add('references', (result.references ?? []).map(({ cached, ...reference }) => reference));
  screens('baseline', result.baseline);
  for (const [index, attempt] of result.attempts.entries()) {
    const { screens: items, ...details } = attempt;
    add(`attempt.${index}.details`, details);
    screens(`attempt.${index}.screens`, items);
  }
  add('accepted', result.accepted ? { name: result.accepted.name, css: result.accepted.css } : null);
  return hash.digest('hex');
}

async function readState(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeState(file, state) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function reportExists(directory) {
  if (typeof directory !== 'string') return false;
  try {
    await access(resolve(directory, 'report.html'));
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function previousApplication(state) {
  if (state?.lastApplied) return state.lastApplied;
  // Preserve applications recorded by earlier watcher versions on restart.
  if (state?.application?.status === 'applied' && typeof state.reportDir === 'string') {
    return { fingerprint: state.fingerprint, reportDir: state.reportDir, application: state.application, at: null };
  }
}

export async function validateApplyStylesheet(config, baseDir) {
  if (!config.stylesheet || extname(config.stylesheet).toLowerCase() !== '.css') {
    throw new Error('Watch apply requires a configured CSS stylesheet.');
  }
  const file = resolve(baseDir, config.stylesheet);
  if (!(await stat(file)).isFile()) throw new Error('Watch apply requires an existing CSS file.');
}

/** Run a preview and save a report only when its content changes. */
export async function runWatchCycle({
  configPath, directory, refresh = false, apply = false, retryFailed = false, signal, run = runRehearsal, save = saveRehearsalReport,
  applyRepair = applyVerifiedRepair,
}) {
  if (typeof configPath !== 'string' || !configPath.trim()) throw new TypeError('configPath is required.');
  if (typeof directory !== 'string' || !directory.trim()) throw new TypeError('directory is required.');
  signal?.throwIfAborted();
  const configFile = resolve(configPath);
  const baseDir = dirname(configFile);
  const output = resolve(directory);
  const config = validateConfig(JSON.parse(await readFile(configFile, 'utf8')));
  if (apply) await validateApplyStylesheet(config, baseDir);
  const result = await run(config, {
    baseDir,
    repair: true,
    signal,
    figma: (key, { signal } = {}) => cachedFigmaReference(key, {
      directory: resolve(baseDir, '.releaselens', 'references'), refresh, signal,
    }),
  });
  signal?.throwIfAborted();
  const hash = fingerprint(config, result);
  const stateFile = resolve(output, 'state.json');
  const previous = await readState(stateFile);
  const priorApplied = previousApplication(previous);
  const failedApply = apply && !retryFailed && previous?.failedApply?.fingerprint === hash ? previous.failedApply : null;
  const retryingFailure = apply && retryFailed && previous?.failedApply?.fingerprint === hash;
  if (failedApply && await reportExists(failedApply.reportDir)) {
    return { status: 'unchanged', fingerprint: hash, reportDir: failedApply.reportDir, application: failedApply.application };
  }
  if (!failedApply && !retryingFailure && previous?.fingerprint === hash && Boolean(previous.apply) === Boolean(apply) &&
      await reportExists(previous.reportDir)) {
    if (previous.failedApply || (priorApplied && !previous.lastApplied)) {
      const { failedApply: _obsoleteFailure, ...current } = previous;
      await writeState(stateFile, { ...current, ...(priorApplied && { lastApplied: priorApplied }) });
    }
    return { status: 'unchanged', fingerprint: hash, reportDir: previous.reportDir,
      ...(previous.application && { application: previous.application }) };
  }
  await mkdir(output, { recursive: true });
  const reportDir = resolve(output, 'reports', `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`);
  await save(result, reportDir);
  signal?.throwIfAborted();
  let application;
  if (apply && result.accepted) {
    if (failedApply) {
      application = failedApply.application;
    } else {
      try {
        const applied = await applyRepair({ config, result, baseDir, output: reportDir, signal });
        application = { status: 'applied', ...(applied?.cleanupWarning && { cleanupWarning: applied.cleanupWarning }) };
      } catch (error) {
        if (signal?.aborted && error === signal.reason) throw error;
        const message = error?.message ?? String(error);
        application = error?.applied ? { status: 'applied', artifactError: message } : { status: 'failed', error: message };
      }
    }
    if (application.status === 'failed') {
      // Keep the last successful state while remembering the failed attempt.
      await writeState(stateFile, { ...previous, ...(priorApplied && { lastApplied: priorApplied }),
        failedApply: { fingerprint: hash, reportDir, application } });
      return { status: 'changed', fingerprint: hash, reportDir, application };
    }
  } else if (apply) {
    application = { status: 'no-accepted-patch' };
  }
  const lastApplied = application?.status === 'applied'
    ? { fingerprint: hash, reportDir, application, at: new Date().toISOString() }
    : priorApplied;
  await writeState(stateFile, { fingerprint: hash, reportDir, ...(apply && { apply: true, application }),
    ...(lastApplied && { lastApplied }) });
  return { status: 'changed', fingerprint: hash, reportDir, ...(application && { application }) };
}

async function waitForInterval(ms, signal) {
  // Node timers accept at most 2^31 - 1 milliseconds per timer.
  while (ms > 0) {
    const chunk = Math.min(ms, 2 ** 31 - 1);
    await delay(chunk, undefined, { signal });
    ms -= chunk;
  }
}

/** Watch sequentially until aborted. Failed cycles are reported and retried. */
export async function watchRehearsals({
  configPath, directory, intervalMs, refresh = false, apply = false, retryFailed = false, signal,
  onEvent = () => {}, run = runRehearsal, save = saveRehearsalReport,
  applyRepair = applyVerifiedRepair, wait = waitForInterval,
}) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1) {
    throw new RangeError('intervalMs must be a positive integer.');
  }
  if (typeof directory !== 'string' || !directory.trim()) throw new TypeError('directory is required.');
  const output = resolve(directory);
  const heartbeat = resolve(output, 'heartbeat.json');
  let lastSuccessAt = null;
  let lastError = null;
  let consecutiveFailures = 0;
  let statusWarning = false;
  try {
    const previous = await readWatchStatus(output);
    lastSuccessAt = previous?.lastSuccessAt ?? null;
    lastError = previous?.lastError ?? null;
    consecutiveFailures = Number.isSafeInteger(previous?.consecutiveFailures) ? previous.consecutiveFailures : 0;
  } catch {
    // A missing or incomplete heartbeat must not prevent a new watch session.
  }
  async function record(phase) {
    try {
      await mkdir(output, { recursive: true });
      await writeState(heartbeat, { phase, intervalMs, updatedAt: new Date().toISOString(),
        lastSuccessAt, lastError, consecutiveFailures });
      statusWarning = false;
    } catch (error) {
      if (!statusWarning) console.error('Could not save watcher heartbeat:', error.message);
      statusWarning = true;
    }
  }
  let started = false;
  try {
    while (!signal?.aborted) {
      started = true;
      await record('checking');
      let result;
      let failure;
      let failed = false;
      try {
        result = await runWatchCycle({ configPath, directory, refresh, apply, retryFailed, signal, run, save, applyRepair });
        retryFailed = false;
      } catch (error) {
        failed = true;
        failure = error;
      }
      if (signal?.aborted) break;
      if (failed) {
        consecutiveFailures++;
        lastError = failure?.message ?? String(failure);
      } else {
        lastSuccessAt = new Date().toISOString();
        lastError = null;
        consecutiveFailures = 0;
      }
      await record('waiting');
      if (failed) await onEvent({ type: 'error', error: failure });
      else await onEvent({ type: 'cycle', ...result });
      if (signal?.aborted) break;
      try {
        await wait(intervalMs, signal);
      } catch (error) {
        if (signal?.aborted) break;
        throw error;
      }
    }
  } finally {
    if (started) await record('stopped');
  }
}
