import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { applyStylesheet } from './apply.js';
import { saveRehearsalReport } from './report-store.js';
import { runRehearsal } from './rehearsal.js';

function indexScreens(screens, label) {
  if (!Array.isArray(screens) || !screens.length) throw new Error(`Missing ${label} screens.`);
  const indexed = new Map();
  for (const screen of screens) {
    if (!screen || typeof screen.name !== 'string' || !screen.name ||
        !Number.isFinite(screen.ratio) || screen.ratio < 0 || screen.ratio > 1 || indexed.has(screen.name)) {
      throw new Error(`Invalid ${label} screens.`);
    }
    indexed.set(screen.name, screen);
  }
  return indexed;
}

function appliedArtifactError(message, cause) {
  const error = new Error(message, { cause });
  error.applied = true;
  return error;
}

/** Apply an accepted patch and verify it against the original reference snapshots. */
export async function applyVerifiedRepair({ config, result, baseDir = process.cwd(), output, signal, run = runRehearsal }) {
  if (typeof config?.stylesheet !== 'string' || !config.stylesheet.trim()) {
    throw new Error('--apply requires a stylesheet path in the config.');
  }
  if (!result?.accepted || typeof result.accepted.css !== 'string' || !result.accepted.css.trim()) {
    throw new Error('No verified preview is available to apply.');
  }
  if (typeof output !== 'string' || !output.trim()) throw new Error('An output directory is required.');
  const tolerance = config.maxIncrease ?? 0;
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 1) {
    throw new Error('maxIncrease must be between 0 and 1.');
  }
  const baseline = indexScreens(result.baseline, 'baseline');
  const preview = indexScreens(result.accepted.screens, 'preview');
  if (baseline.size !== preview.size || [...baseline.values()].some(screen =>
    !screen.reference || !preview.has(screen.name))) {
    throw new Error('The accepted preview must cover every baseline screen and reference.');
  }
  const file = resolve(baseDir, config.stylesheet);
  const applicationFile = resolve(output, 'application.json');
  const writeApplication = data => writeFile(applicationFile, JSON.stringify(data, null, 2) + '\n');
  let verified;
  let cleanupWarning;
  try {
    await applyStylesheet({
      file, css: result.accepted.css, signal,
      verify: async () => {
        verified = await run(config, {
          baseDir, repair: false,
          loadReference: async screen => {
            const original = baseline.get(screen.name);
            if (!original) throw new Error(`Missing reference snapshot for ${screen.name}.`);
            return { image: original.reference };
          },
        });
        const actual = indexScreens(verified.baseline, 'verification');
        if (actual.size !== baseline.size || [...baseline.keys()].some(name => !actual.has(name))) {
          return false;
        }
        const noRegression = [...actual].every(([name, screen]) =>
          screen.ratio <= baseline.get(name).ratio + tolerance &&
          screen.ratio <= preview.get(name).ratio + tolerance);
        const improved = [...actual].some(([name, screen]) => screen.ratio < baseline.get(name).ratio);
        return noRegression && improved;
      },
    });
  } catch (error) {
    if (signal?.aborted && error === signal.reason) throw error;
    if (error.applied) {
      cleanupWarning = error.message;
    } else {
      try {
        await writeApplication({ file, status: 'failed', error: error.message });
      } catch (artifactError) {
        throw new Error(`${error.message} Application record could not be saved: ${artifactError.message}`, { cause: error });
      }
      throw error;
    }
  }

  const screens = verified.baseline.map(({ name, ratio, differentPixels }) => ({ name, ratio, differentPixels }));
  try {
    await saveRehearsalReport(verified, resolve(output, 'verification'));
  } catch (error) {
    try {
      await writeApplication({ file, status: 'applied', screens, verificationReport: null, artifactError: error.message });
    } catch {
      // The original artifact error is still reported below.
    }
    throw appliedArtifactError(`Stylesheet was applied and verified, but verification artifacts could not be saved: ${error.message}`, error);
  }
  try {
    await writeApplication({ file, status: 'applied', verificationReport: 'verification/report.html', screens,
      ...(cleanupWarning && { cleanupWarning }) });
  } catch (error) {
    throw appliedArtifactError(`Stylesheet was applied and verified, but the application record could not be saved: ${error.message}`, error);
  }
  return { file, verified, ...(cleanupWarning && { cleanupWarning }) };
}
