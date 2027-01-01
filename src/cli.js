import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { runRehearsal } from './rehearsal.js';
import { applyVerifiedRepair } from './verified-repair.js';
import { cachedFigmaReference } from './reference-cache.js';
import { startFixtureServer } from '../examples/storefront/server.js';
import { demoConfig } from './demo-config.js';
import { saveRehearsalReport } from './report-store.js';
import { validateConfig } from './config.js';
import { validateApplyStylesheet, watchRehearsals } from './watch.js';
import { formatLeaseError, withSpriteLease } from './sprite-lease.js';
import { inspectRehearsalReport } from './inspect-report.js';
import { replaySavedReport } from './replay-report.js';

const usage = `ReleaseLens

  node src/cli.js demo [--out directory]
  node src/cli.js validate config.json
  node src/cli.js inspect report-directory
  node src/cli.js replay config.json report-directory [--out directory] [--apply]
  node src/cli.js check config.json [--out directory] [--refresh]
  node src/cli.js repair config.json [--out directory] [--refresh] [--apply]
  node src/cli.js watch config.json [--out directory] [--interval seconds]
      [--refresh] [--apply] [--retry-failed] [--keep-awake]

--apply writes and verifies an accepted CSS patch. Watch previews by default.
Replay rechecks a saved patch against its original baseline before applying it.
--retry-failed retries an unchanged failed watch apply once on startup.
--keep-awake holds a Sprite-wide lease and may increase usage charges.`;

async function replayCommand(args) {
  const [configPath, reportDirectory, ...options] = args;
  if (!configPath || !reportDirectory || configPath.startsWith('--') || reportDirectory.startsWith('--')) {
    throw new Error('Usage: node src/cli.js replay config.json report-directory [--out directory] [--apply]');
  }
  let apply = false;
  let output;
  const seen = new Set();
  while (options.length) {
    const flag = options.shift();
    if (seen.has(flag)) throw new Error(`Duplicate replay option ${flag}.`);
    seen.add(flag);
    if (flag === '--apply') apply = true;
    else if (flag === '--out') {
      const value = options.shift();
      if (!value || value.startsWith('--')) throw new Error('--out needs a directory.');
      output = resolve(value);
    } else throw new Error(`Unknown replay option ${flag}.`);
  }
  const file = resolve(configPath);
  const config = validateConfig(JSON.parse(await readFile(file, 'utf8')));
  if (apply && !config.stylesheet) throw new Error('--apply requires a stylesheet path in the config.');
  const baseDir = dirname(file);
  const result = await replaySavedReport({ config, baseDir, reportDirectory });
  output ??= resolve('artifacts', `replay-${randomUUID()}`);
  await saveRehearsalReport(result, output);
  console.log(`Revalidated ${result.accepted.name}.`);
  console.log(`Report: ${output}`);
  if (apply) {
    const { file: stylesheet, cleanupWarning } = await applyVerifiedRepair({ config, result, baseDir, output });
    console.log(`Applied and verified: ${stylesheet}`);
    if (cleanupWarning) console.error(cleanupWarning);
  }
}

async function watchCommand(args) {
  const configPath = args.shift();
  if (!configPath || configPath.startsWith('--')) {
    throw new Error('Usage: node src/cli.js watch config.json [--interval seconds] [--out directory] [--refresh] [--apply] [--keep-awake]');
  }
  let intervalMs = 60_000;
  let directory;
  let refresh = false;
  let apply = false;
  let retryFailed = false;
  let keepAwake = false;
  const seen = new Set();
  while (args.length) {
    const flag = args.shift();
    if (seen.has(flag)) throw new Error(`Duplicate watch option ${flag}.`);
    seen.add(flag);
    if (flag === '--refresh') {
      refresh = true;
    } else if (flag === '--apply') {
      apply = true;
    } else if (flag === '--retry-failed') {
      retryFailed = true;
    } else if (flag === '--keep-awake') {
      keepAwake = true;
    } else if (flag === '--interval' || flag === '--out') {
      const value = args.shift();
      if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value.`);
      if (flag === '--out') directory = resolve(value);
      else {
        const seconds = Number(value);
        if (!Number.isSafeInteger(seconds) || seconds < 1 || !Number.isSafeInteger(seconds * 1000)) {
          throw new Error('--interval must be a positive whole number of seconds.');
        }
        intervalMs = seconds * 1000;
      }
    } else throw new Error(`Unknown watch option ${flag}.`);
  }
  const file = resolve(configPath);
  const config = validateConfig(JSON.parse(await readFile(file, 'utf8')));
  if (retryFailed && !apply) throw new Error('--retry-failed requires --apply.');
  if (apply) await validateApplyStylesheet(config, dirname(file));
  if (!directory) {
    const id = createHash('sha256').update(file).digest('hex').slice(0, 8);
    directory = resolve('artifacts', 'watch', `${basename(file, extname(file)).slice(0, 80)}-${id}`);
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const watch = signal => watchRehearsals({
      configPath: file, directory, intervalMs, refresh, apply, retryFailed, signal,
      onEvent: event => {
        const message = event.type === 'error' ? { type: 'error', error: event.error?.message ?? String(event.error) } : event;
        console.log(JSON.stringify({ time: new Date().toISOString(), ...message }));
      },
    });
    if (keepAwake) {
      console.error('Holding a Sprite-wide keep-awake lease. This may increase usage charges.');
      try {
        await withSpriteLease({ signal: controller.signal, onError: error => console.error(error.message) }, watch);
      } catch (error) {
        if (error !== controller.signal.reason) throw error;
      }
    } else await watch(controller.signal);
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === '--help' || command === '-h' || command === 'help') {
    console.log(usage);
    return;
  }
  if (command === 'watch') return watchCommand(args);
  if (command === 'replay') return replayCommand(args);
  if (command === 'inspect') {
    if (args.length !== 1 || args[0].startsWith('--')) throw new Error('Usage: node src/cli.js inspect report-directory');
    console.log(await inspectRehearsalReport(args[0]));
    return;
  }
  if (command === 'validate') {
    if (args.length !== 1 || args[0].startsWith('--')) throw new Error('Usage: node src/cli.js validate config.json');
    validateConfig(JSON.parse(await readFile(resolve(args[0]), 'utf8')));
    console.log('Configuration is valid.');
    return;
  }
  if (!['demo', 'check', 'repair'].includes(command)) {
    throw new Error('Usage: node src/cli.js demo | check|repair|validate|watch config.json | inspect report-directory | replay config.json report-directory');
  }
  let configPath;
  if (command !== 'demo') {
    configPath = args.shift();
    if (!configPath || configPath.startsWith('--')) throw new Error('A config JSON path is required.');
  }
  const apply = args.includes('--apply');
  if (apply) {
    if (command !== 'repair') throw new Error('--apply is only available with repair.');
    args.splice(args.indexOf('--apply'), 1);
  }
  const refresh = args.includes('--refresh');
  if (refresh) {
    if (command === 'demo') throw new Error('--refresh is only available with check or repair.');
    args.splice(args.indexOf('--refresh'), 1);
  }
  let output;
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--out' || !args[1]) throw new Error('Expected --out directory.');
    output = resolve(args[1]);
  } else {
    output = resolve('artifacts', `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
  }

  const fixture = command === 'demo' ? await startFixtureServer() : null;
  try {
    const config = fixture
      ? demoConfig(fixture.baseUrl)
      : JSON.parse(await readFile(resolve(configPath), 'utf8'));
    const baseDir = configPath ? dirname(resolve(configPath)) : process.cwd();
    if (apply && !config.stylesheet) throw new Error('--apply requires a stylesheet path in the config.');
    const result = await runRehearsal(config, {
      baseDir,
      repair: command !== 'check',
      figma: (key, { signal } = {}) => cachedFigmaReference(key, {
        directory: resolve(baseDir, '.releaselens', 'references'), refresh, signal,
      }),
    });
    await saveRehearsalReport(result, output);
    console.log(`Report: ${output}`);
    for (const screen of result.baseline) {
      console.log(`${screen.name}: ${(screen.ratio * 100).toFixed(3)}% different`);
    }
    for (const attempt of result.attempts) {
      console.log(`${attempt.name}: ${attempt.accepted ? 'accepted' : 'rejected'}${attempt.decision ? ` (${attempt.decision.reason})` : ''}`);
      if (attempt.error) console.log(`Preview failed: ${attempt.error}`);
    }
    if (apply) {
      const { file, cleanupWarning } = await applyVerifiedRepair({ config, result, baseDir, output });
      console.log(`Applied and verified: ${file}`);
      if (cleanupWarning) console.error(cleanupWarning);
    }
    if (command === 'check' && result.baseline.some(screen => screen.differentPixels > 0)) process.exitCode = 1;
    if (command !== 'check' && result.baseline.some(screen => screen.differentPixels > 0) && !result.accepted) {
      process.exitCode = 1;
    }
  } finally {
    if (fixture) await fixture.close();
  }
}

main().catch(error => {
  console.error(error instanceof AggregateError ? formatLeaseError(error) : error.message);
  process.exitCode = 1;
});
