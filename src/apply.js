import { constants } from 'node:fs';
import { appendFile, open, readFile, realpath, truncate, unlink } from 'node:fs/promises';
import { extname } from 'node:path';

/** Append a verified CSS patch, restoring the original if verification fails. */
export async function applyStylesheet({ file, css, verify, signal }) {
  if (typeof file !== 'string' || extname(file).toLowerCase() !== '.css') {
    throw new Error('The configured stylesheet must be an existing CSS file.');
  }
  if (typeof css !== 'string' || !css.trim() || typeof verify !== 'function') {
    throw new Error('A CSS patch and verification function are required.');
  }
  signal?.throwIfAborted();
  const target = await realpath(file);
  const lock = `${target}.releaselens-lock`;
  let handle;
  try {
    handle = await open(lock, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Another repair holds ${lock}. If its process has stopped, remove the stale lock and retry.`);
    throw error;
  }
  let verified = false;
  let failure;
  try {
    await handle.close();
    const original = await readFile(target);
    const patch = Buffer.from(`\n/* ReleaseLens verified patch */\n${css.trim()}\n`);
    if (original.includes(patch)) throw new Error('This patch is already present.');
    const updated = Buffer.concat([original, patch]);
    signal?.throwIfAborted();
    try {
      // Append without replacing existing bytes, even if another editor writes
      // between our initial read and the append.
      await appendFile(target, patch, { flag: constants.O_WRONLY | constants.O_APPEND });
    } catch (error) {
      // An append can fail after writing some bytes. Remove only a partial
      // patch that still matches the original snapshot and our own bytes.
      const current = await readFile(target);
      const suffix = current.subarray(original.length);
      if (current.subarray(0, original.length).equals(original) && suffix.length <= patch.length &&
          suffix.equals(patch.subarray(0, suffix.length))) {
        if (suffix.length) await truncate(target, original.length);
      } else {
        throw new Error('Stylesheet changed while applying. The concurrent edit was preserved; inspect the file manually.', { cause: error });
      }
      throw error;
    }
    // Once written, always finish verification or rollback, even on abort.
    try {
      if (!(await readFile(target)).equals(updated)) {
        throw new Error('Stylesheet changed during verification.');
      }
      if (await verify() !== true) throw new Error('Stylesheet verification failed.');
      if (!(await readFile(target)).equals(updated)) {
        throw new Error('Stylesheet changed during verification.');
      }
      verified = true;
    } catch (error) {
      if (!(await readFile(target)).equals(updated)) {
        throw new Error('Stylesheet changed during verification. The concurrent edit was preserved; inspect the file manually.', { cause: error });
      }
      await truncate(target, original.length);
      throw error;
    }
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      await unlink(lock);
    } catch (error) {
      const cleanup = new Error(`Could not remove repair lock ${lock}.`, { cause: error });
      if (verified) cleanup.applied = true;
      if (failure) throw new AggregateError([failure, cleanup], 'Repair and lock cleanup failed.');
      throw cleanup;
    }
  }
}
