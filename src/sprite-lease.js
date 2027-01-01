import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const leaseMs = 10 * 60 * 1000;

function executeCommand(command, args) {
  return execFileAsync(command, args, { timeout: 15_000 });
}

function waitForRenewal(ms, signal) {
  return delay(ms, undefined, { signal });
}

/** Include nested work and cleanup errors in a CLI error message. */
export function formatLeaseError(error, seen = new Set()) {
  if (!(error instanceof Error)) return String(error);
  if (seen.has(error)) return '[circular error]';
  seen.add(error);
  const children = error instanceof AggregateError ? [...error.errors] : [];
  if (error.cause !== undefined) children.push(error.cause);
  return children.length
    ? `${error.message} (${children.map(child => formatLeaseError(child, new Set(seen))).join('; ')})`
    : error.message;
}

/**
 * Run cooperative work while holding a Sprite keep-awake lease.
 *
 * This replaces the Sprite's existing lease and releases it on exit. Use only
 * when the caller has opted in and owns the Sprite's keep-awake lifecycle.
 * Work must observe its signal to stop promptly if renewal fails or the caller
 * aborts. A process crash can leave the lease active until its expiry.
 */
export async function withSpriteLease({
  signal, onError = () => {}, execute = executeCommand,
  intervalMs = 5 * 60 * 1000, wait = waitForRenewal,
} = {}, work) {
  if (typeof work !== 'function') throw new TypeError('work must be a function.');
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1 || intervalMs >= leaseMs) {
    throw new RangeError('intervalMs must be a positive integer shorter than the 10-minute lease.');
  }
  signal?.throwIfAborted();
  const workController = new AbortController();
  const timerController = new AbortController();
  function abortFromCaller() {
    workController.abort(signal.reason);
    timerController.abort();
  }
  signal?.addEventListener('abort', abortFromCaller, { once: true });
  let acquired = false;
  let renewal;
  let renewalError;
  let workError;
  let workFailed = false;
  let releaseError;
  let value;

  try {
    await execute('sprite-env', ['keep-awake', '--for', '10m']);
    acquired = true;
    workController.signal.throwIfAborted();
    renewal = (async () => {
      try {
        while (!timerController.signal.aborted) {
          try {
            await wait(intervalMs, timerController.signal);
          } catch (error) {
            if (timerController.signal.aborted) return;
            throw error;
          }
          if (timerController.signal.aborted) break;
          await execute('sprite-env', ['keep-awake', '--for', '10m']);
        }
      } catch (error) {
        // A command already in flight can fail after work ends and the timer
        // is canceled. Preserve that failure for the caller.
        renewalError = new Error('Sprite keep-awake lease renewal failed.', { cause: error });
        workController.abort(renewalError);
        try {
          await onError(renewalError);
        } catch {
          // An observer must not prevent lease cleanup.
        }
      }
    })();
    value = await work(workController.signal);
    workController.signal.throwIfAborted();
  } catch (error) {
    workFailed = true;
    workError = error;
  } finally {
    timerController.abort();
    if (renewal) await renewal;
    if (acquired) {
      try {
        await execute('sprite-env', ['keep-awake', '--release']);
      } catch (error) {
        releaseError = new Error('Sprite keep-awake lease release failed.', { cause: error });
      }
    }
    signal?.removeEventListener('abort', abortFromCaller);
  }
  const errors = [];
  if (renewalError) errors.push(renewalError);
  else if (workFailed) errors.push(workError);
  if (releaseError) errors.push(releaseError);
  if (errors.length > 1) throw new AggregateError(errors, 'Sprite lease work and cleanup failed.');
  if (errors.length) throw errors[0];
  return value;
}
