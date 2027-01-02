import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { runRehearsal } from './rehearsal.js';
import { cachedFigmaReference } from './reference-cache.js';
import { startFixtureServer } from '../examples/storefront/server.js';
import { demoConfig } from './demo-config.js';
import { summarizeRehearsal } from './report.js';
import { reportScreenPrefix, saveRehearsalReport } from './report-store.js';
import { renderConsolePage } from './console-page.js';
import { isWatchReportId, readWatchHistory } from './watch-history.js';
import { readWatchStatus } from './watch-status.js';
import { replaySavedReport } from './replay-report.js';
import { applyVerifiedRepair } from './verified-repair.js';
import { focusRegion, regionFrames } from './visual-focus.js';

const reportIdPattern = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const reportRoute = new RegExp(`^/reports/(${reportIdPattern})(?:/(verification|apply))?$`);
const screenImageRoute = new RegExp(`^/reports/(${reportIdPattern})(/verification)?/screens/(\\d{1,5})/(reference|actual|difference|repaired|candidates/\\d{1,5}(?:/difference)?)$`);
const consoleAssets = new Map([
  ['console.css', 'text/css; charset=utf-8'], ['console-client.js', 'text/javascript; charset=utf-8'],
  ['sample.json', 'application/json; charset=utf-8'], ['instrument-sans.ttf', 'font/ttf'], ['newsreader.ttf', 'font/ttf'],
  ...['home', 'checkout'].flatMap(screen => ['reference', 'actual', 'repaired', 'difference', 'shared', 'shared-difference', 'repaired-difference']
    .map(kind => [`sample-${screen}-${kind}.png`, 'image/png'])),
]);

// Only describe a verification when every measured screen has all three values.
function verificationSummary(result, verified) {
  const baseline = result?.baseline;
  const preview = result?.accepted?.screens;
  const actual = verified?.baseline;
  if (![baseline, preview, actual].every(items => Array.isArray(items) && items.length > 0) ||
      baseline.length !== preview.length || baseline.length !== actual.length) return null;
  const valid = screen => screen && typeof screen.name === 'string' && screen.name.length > 0 &&
    Number.isFinite(screen.ratio) && screen.ratio >= 0 && screen.ratio <= 1;
  if (![baseline, preview, actual].every(items => items.every(valid) &&
      new Set(items.map(screen => screen.name)).size === items.length)) return null;
  const previews = new Map(preview.map(screen => [screen.name, screen.ratio]));
  const verifiedRatios = new Map(actual.map(screen => [screen.name, screen.ratio]));
  if (baseline.some(screen => !previews.has(screen.name) || !verifiedRatios.has(screen.name))) return null;
  return { screens: baseline.map(screen => ({
    name: screen.name, beforeRatio: screen.ratio, previewRatio: previews.get(screen.name),
    verifiedRatio: verifiedRatios.get(screen.name),
  })) };
}

const execFileAsync = promisify(execFile);

async function probeFigmaConnector() {
  try {
    const { stdout } = await execFileAsync('sprite-env', ['connectors', 'find', 'figma'], { timeout: 5_000 });
    const parsed = JSON.parse(stdout);
    const match = ['connected', 'available', 'restricted'].includes(parsed?.match) ? parsed.match : 'unavailable';
    return { provider: 'figma', status: match };
  } catch {
    return { provider: 'figma', status: 'unavailable' };
  }
}

/** Create the HTTP service without starting a listener. */
export function createReleaseLensServer({
  configPath = process.env.RELEASELENS_CONFIG,
  reportsDir = process.env.RELEASELENS_REPORTS_DIR || 'artifacts/rehearsals',
  watchDir = process.env.RELEASELENS_WATCH_DIR,
  rehearse = runRehearsal,
  saveReport = saveRehearsalReport,
  startFixture = startFixtureServer,
  cacheFigma = cachedFigmaReference,
  checkConnector = probeFigmaConnector,
} = {}) {
  let running = false;
  let demoPatch = '';
  let latestCheck = null;
  let latestLoaded = false;
  let connectorCache = null;
  const demoReports = new Set();
  const latestFile = () => resolve(reportsDir, 'latest.json');
  async function readLatestCheck() {
    if (latestCheck) return latestCheck;
    if (latestLoaded) return null;
    latestLoaded = true;
    try {
      const saved = JSON.parse(await readFile(latestFile(), 'utf8'));
      if (saved && Array.isArray(saved.visuals) && Array.isArray(saved.attempts)) {
        latestCheck = saved;
        if (!configPath && saved.demoApply && typeof saved.applyUrl === 'string') {
          const match = saved.applyUrl.match(reportRoute);
          if (match?.[2] === 'apply') demoReports.add(match[1]);
        }
        return saved;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Latest check read failed:', error.message);
    }
    return null;
  }
  async function getConnectorStatus() {
    const now = Date.now();
    if (connectorCache && now - connectorCache.at < 30_000) return connectorCache.value;
    const value = await checkConnector();
    connectorCache = { at: now, value };
    return value;
  }
  const send = (response, status, body) => {
    response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(body));
  };
  async function watchSnapshot() {
    try {
      const state = JSON.parse(await readFile(resolve(watchDir, 'state.json'), 'utf8'));
      return state;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
  function watchReportFile(reportDir, verification = false) {
    const name = typeof reportDir === 'string' ? basename(reportDir) : '';
    if (!name || name === '.' || name === '..') return null;
    return resolve(watchDir, 'reports', name, ...(verification ? ['verification'] : []), 'report.html');
  }
  async function fileExists(file) {
    if (!file) return false;
    try {
      await access(file);
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }
  async function verificationWithImages(result, verified, id, output) {
    const summary = verificationSummary(result, verified);
    if (!summary) return null;
    const indices = new Map(verified.baseline.map((screen, index) => [screen.name, index]));
    await Promise.all(summary.screens.map(async screen => {
      const index = indices.get(screen.name);
      const file = resolve(output, 'verification', 'baseline', `${reportScreenPrefix(index, screen.name)}-actual.png`);
      if (await fileExists(file).catch(() => false)) {
        screen.verifiedImageUrl = `/reports/${id}/verification/screens/${index}/actual`;
      }
    }));
    return summary;
  }

  return createServer(async (request, response) => {
    const path = request.url?.split('?')[0];
    const asset = request.method === 'GET' && path?.match(/^\/console\/assets\/([a-z.-]+)$/)?.[1];
    if (asset && consoleAssets.has(asset)) {
      const location = asset === 'console.css' || asset === 'console-client.js'
        ? `./${asset}` : `./preview-assets/${asset}`;
      try {
        const body = await readFile(new URL(location, import.meta.url));
        response.writeHead(200, { 'content-type': consoleAssets.get(asset) });
        return response.end(body);
      } catch (error) {
        console.error('Console asset read failed:', error.message);
        return send(response, 500, { error: 'Console asset unavailable.' });
      }
    }
    if (request.method === 'GET' && (path === '/console' ||
      (path === '/' && request.headers.accept?.includes('text/html')))) {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        vary: 'Accept',
      });
      return response.end(renderConsolePage({ watchEnabled: Boolean(watchDir) }));
    }
    if (request.method === 'GET' && path === '/health') {
      return send(response, 200, { status: 'ok', mode: configPath ? 'configured' : 'demo',
        ...(!configPath && { demoApplied: Boolean(demoPatch) }) });
    }
    if (request.method === 'GET' && path === '/status') {
      const [connector, latest] = await Promise.all([getConnectorStatus(), readLatestCheck()]);
      return send(response, 200, {
        status: 'ok', mode: configPath ? 'configured' : 'demo',
        ...(!configPath && { demoApplied: Boolean(demoPatch) }),
        connector,
        hasLatest: Boolean(latest),
        ...(latest?.checkedAt && { latestAt: latest.checkedAt }),
      });
    }
    if (request.method === 'GET' && path === '/latest') {
      const latest = await readLatestCheck();
      if (!latest) return send(response, 404, { error: 'No check recorded yet.' });
      return send(response, 200, latest);
    }
    if (request.method === 'POST' && path === '/demo/reset' && !configPath) {
      request.resume();
      if (running) return send(response, 409, { error: 'A check or application is already running.' });
      demoPatch = ''; demoReports.clear();
      return send(response, 200, { status: 'reset' });
    }
    if (request.method === 'GET' && path === '/') {
      return send(response, 200, {
        name: 'ReleaseLens', mode: configPath ? 'configured' : 'demo',
        routes: { console: 'GET /console', health: 'GET /health', status: 'GET /status', latest: 'GET /latest',
          check: 'POST /check', rehearse: 'POST /rehearse', report: 'GET /reports/:id',
          ...(watchDir && { agent: 'GET /agent', agentReport: 'GET /agent/report',
            agentVerification: 'GET /agent/verification', agentHistory: 'GET /agent/history',
            agentStatus: 'GET /agent/status' }) },
      });
    }
    if (watchDir && request.method === 'GET' && path === '/agent/status') {
      try {
        return send(response, 200, { heartbeat: await readWatchStatus(watchDir) });
      } catch (error) {
        console.error('Agent heartbeat read failed:', error.message);
        return send(response, 500, { error: 'Agent heartbeat could not be read.' });
      }
    }
    if (watchDir && request.method === 'GET' && path === '/agent/history') {
      try {
        return send(response, 200, { entries: await readWatchHistory(watchDir) });
      } catch (error) {
        console.error('Agent history read failed:', error.message);
        return send(response, 500, { error: 'Agent history could not be read.' });
      }
    }
    const historyReport = watchDir && request.method === 'GET' &&
      path?.match(/^\/agent\/history\/([^/]+)\/(report|verification)$/);
    if (historyReport && isWatchReportId(historyReport[1])) {
      const [, id, kind] = historyReport;
      try {
        const file = resolve(watchDir, 'reports', id, ...(kind === 'verification' ? ['verification'] : []), 'report.html');
        const html = await readFile(file, 'utf8');
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return response.end(html);
      } catch (error) {
        if (error.code === 'ENOENT') return send(response, 404, { error: 'No agent report yet.' });
        console.error('Agent history report read failed:', error.message);
        return send(response, 500, { error: 'Agent report could not be read.' });
      }
    }
    if (watchDir && request.method === 'GET' && ['/agent', '/agent/report', '/agent/verification'].includes(path)) {
      try {
        const state = await watchSnapshot();
        const snapshot = state?.failedApply ?? state;
        if (path === '/agent') {
          const hasVerification = await fileExists(watchReportFile(state?.lastApplied?.reportDir, true));
          return send(response, 200, snapshot ? {
            status: snapshot.application?.status === 'failed' ? 'apply-failed' : 'report-available',
            fingerprint: snapshot.fingerprint, application: snapshot.application,
            reportUrl: '/agent/report',
            ...(state.lastApplied && { lastApplied: {
              at: state.lastApplied.at, application: state.lastApplied.application,
              ...(hasVerification && { reportUrl: '/agent/verification' }),
            } }),
          } : { status: 'waiting' });
        }
        const reportDir = path === '/agent/verification' ? state?.lastApplied?.reportDir : snapshot?.reportDir;
        const file = watchReportFile(reportDir, path === '/agent/verification');
        if (!file) return send(response, 404, { error: 'No agent report yet.' });
        const html = await readFile(file, 'utf8');
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return response.end(html);
      } catch (error) {
        if (error.code === 'ENOENT') return send(response, 404, { error: 'No agent report yet.' });
        console.error('Agent report read failed:', error.message);
        return send(response, 500, { error: 'Agent report could not be read.' });
      }
    }
    const screenImage = request.method === 'GET' && path?.match(screenImageRoute);
    if (screenImage) {
      const [, id, verification, indexText, kind] = screenImage;
      try {
        const directory = resolve(reportsDir, id, ...(verification ? ['verification'] : []));
        const report = JSON.parse(await readFile(resolve(directory, 'report.json'), 'utf8'));
        const index = Number(indexText);
        const screen = report.baseline?.[index];
        if (!screen) return send(response, 404, { error: 'Screen not found.' });
        let folder = 'baseline', imageIndex = index, suffix = kind === 'difference' ? 'diff' : kind;
        if (kind === 'repaired' || kind.startsWith('candidates/')) {
          const attemptIndex = kind === 'repaired'
            ? report.attempts?.findIndex(attempt => attempt.accepted && attempt.name === report.accepted)
            : Number(kind.split('/')[1]);
          const attempt = report.attempts?.[attemptIndex];
          imageIndex = attempt?.screens?.findIndex(item => item.name === screen.name);
          if (attemptIndex == null || attemptIndex < 0 || imageIndex == null || imageIndex < 0) {
            return send(response, 404, { error: 'No verified preview for this screen.' });
          }
          folder = `attempt-${reportScreenPrefix(attemptIndex, attempt.name)}`;
          suffix = kind.endsWith('/difference') ? 'diff' : 'actual';
        }
        const file = resolve(directory, folder, `${reportScreenPrefix(imageIndex, screen.name)}-${suffix}.png`);
        const image = await readFile(file);
        response.writeHead(200, { 'content-type': 'image/png' });
        return response.end(image);
      } catch (error) {
        if (error.code === 'ENOENT') return send(response, 404, { error: 'Screen image not found.' });
        console.error('Screen image read failed:', error.message);
        return send(response, 500, { error: 'Screen image could not be read.' });
      }
    }
    const report = path?.match(reportRoute);
    if (report && request.method === 'GET' && report[2] !== 'apply') {
      try {
        const html = await readFile(resolve(reportsDir, report[1],
          ...(report[2] === 'verification' ? ['verification'] : []), 'report.html'), 'utf8');
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return response.end(html);
      } catch (error) {
        if (error.code === 'ENOENT') return send(response, 404, { error: 'Not found.' });
        console.error('Report read failed:', error.message);
        return send(response, 500, { error: 'Report could not be read. Check the service logs.' });
      }
    }
    if (report?.[2] === 'apply' && request.method === 'POST') {
      request.resume();
      if (!configPath && !demoReports.has(report[1])) {
        return send(response, 409, { error: 'This demo preview is no longer available. Run a new check.' });
      }
      if (running) return send(response, 409, { error: 'A rehearsal or application is already running.' });
      running = true;
      const controller = new AbortController();
      const onClose = () => {
        if (!response.writableEnded) controller.abort(new Error('The application client disconnected.'));
      };
      response.once('close', onClose);
      let fixture;
      try {
        if (!configPath) {
          fixture = await startFixture({ patch: demoPatch });
          const config = demoConfig(fixture.baseUrl);
          const result = await replaySavedReport({ config, reportDirectory: resolve(reportsDir, report[1]),
            signal: controller.signal, maxAntialiasPixels: 16 });
          const id = randomUUID(), output = resolve(reportsDir, id);
          await saveReport(result, output);
          fixture.setPatch(result.accepted.css);
          const original = new Map(result.baseline.map(screen => [screen.name, screen]));
          const preview = new Map(result.accepted.screens.map(screen => [screen.name, screen]));
          const verified = await runRehearsal(config, { repair: false, signal: controller.signal,
            loadReference: async screen => ({ image: original.get(screen.name).reference }) });
          const tolerance = config.maxIncrease ?? 0;
          const valid = verified.baseline.length === original.size && verified.baseline.every(screen =>
            original.has(screen.name) && preview.has(screen.name) &&
            screen.ratio <= original.get(screen.name).ratio + tolerance &&
            screen.ratio <= preview.get(screen.name).ratio + tolerance);
          const improved = verified.baseline.some(screen => screen.ratio < original.get(screen.name)?.ratio);
          if (!valid || !improved) throw new Error('The demo patch did not pass verification.');
          await saveReport(verified, resolve(output, 'verification'));
          controller.signal.throwIfAborted();
          demoPatch = result.accepted.css; demoReports.clear();
          const verification = await verificationWithImages(result, verified, id, output);
          send(response, 200, { status: 'applied', mode: 'demo', reportUrl: `/reports/${id}`,
            verificationUrl: `/reports/${id}/verification`, ...(verification && { verification }) });
          return;
        }
        const file = resolve(configPath);
        const baseDir = dirname(file);
        const config = JSON.parse(await readFile(file, 'utf8'));
        if (typeof config.stylesheet !== 'string' || !config.stylesheet.trim()) {
          return send(response, 409, { error: 'The configured project has no stylesheet to apply.' });
        }
        const result = await replaySavedReport({ config, baseDir,
          reportDirectory: resolve(reportsDir, report[1]), signal: controller.signal });
        controller.signal.throwIfAborted();
        const id = randomUUID();
        const output = resolve(reportsDir, id);
        await saveReport(result, output);
        controller.signal.throwIfAborted();
        let warning, verification;
        try {
          const applied = await applyVerifiedRepair({ config, result, baseDir, output, signal: controller.signal });
          warning = applied.cleanupWarning;
          verification = await verificationWithImages(result, applied.verified, id, output);
        } catch (error) {
          if (!error.applied) throw error;
          warning = error.message;
        }
        const hasVerification = await fileExists(resolve(output, 'verification', 'report.html'));
        if (!controller.signal.aborted) send(response, 200, { status: 'applied', reportUrl: `/reports/${id}`,
          ...(hasVerification && { verificationUrl: `/reports/${id}/verification` }),
          ...(verification && { verification }), ...(warning && { warning }) });
      } catch (error) {
        if (!controller.signal.aborted) send(response, 409, { error: error.message ?? 'The patch could not be applied.' });
      } finally {
        if (fixture) {
          try { await fixture.close(); }
          catch (error) { console.error('Demo fixture close failed:', error.message); }
        }
        response.off('close', onClose);
        running = false;
      }
      return;
    }
    if (request.method !== 'POST' || (path !== '/check' && path !== '/rehearse')) {
      return send(response, 404, { error: 'Not found.' });
    }
    request.resume();
    if (running) return send(response, 409, { error: 'A check is already running.' });
    running = true;
    const controller = new AbortController();
    const onClose = () => {
      if (!response.writableEnded) controller.abort(new Error('The client disconnected.'));
    };
    response.once('close', onClose);
    let fixture;
    try {
      let config;
      let baseDir = process.cwd();
      if (configPath) {
        const file = resolve(configPath);
        baseDir = dirname(file);
        config = JSON.parse(await readFile(file, 'utf8'));
      } else {
        fixture = await startFixture({ patch: demoPatch });
        config = demoConfig(fixture.baseUrl);
      }
      let result;
      try {
        controller.signal.throwIfAborted();
        result = await rehearse(config, {
          baseDir,
          signal: controller.signal,
          figma: (key, { signal } = {}) => cacheFigma(key, { directory: resolve(baseDir, '.releaselens', 'references'), signal }),
        });
      } finally {
        if (fixture) await fixture.close();
      }
      controller.signal.throwIfAborted();
      const id = randomUUID();
      await saveReport(result, resolve(reportsDir, id));
      controller.signal.throwIfAborted();
      if (!configPath && result.accepted) {
        demoReports.add(id);
        if (demoReports.size > 100) demoReports.delete(demoReports.values().next().value);
      }
      const payload = {
        ...summarizeRehearsal(result), patch: result.accepted?.css ?? null, reportUrl: `/reports/${id}`,
        checkedAt: new Date().toISOString(),
        visuals: result.baseline.map((screen, index) => {
          const base = `/reports/${id}/screens/${index}`;
          const dimensions = config.screens[index];
          const preview = result.accepted?.screens.find(item => item.name === screen.name);
          return { name: screen.name, width: dimensions.width, height: dimensions.height, ratio: screen.ratio,
            ...(preview && { repairedRatio: preview.ratio }),
            focus: focusRegion(screen.regions, dimensions.width, dimensions.height, 28),
            regions: regionFrames(screen.regions, dimensions.width, dimensions.height, 28),
            candidates: result.attempts.flatMap((attempt, attemptIndex) => {
              const candidateScreen = attempt.screens.find(item => item.name === screen.name);
              return candidateScreen ? [{ index: attemptIndex, name: attempt.name, accepted: attempt.accepted,
                ratio: candidateScreen.ratio, image: `${base}/candidates/${attemptIndex}`,
                difference: `${base}/candidates/${attemptIndex}/difference`,
                regions: regionFrames(candidateScreen.regions, dimensions.width, dimensions.height, 28) }] : [];
            }),
            reference: `${base}/reference`, actual: `${base}/actual`,
            difference: `${base}/difference`, ...(result.accepted?.screens.some(item => item.name === screen.name) &&
              { repaired: `${base}/repaired` }) };
        }),
        ...((!configPath || config.stylesheet) && result.accepted && {
          applyUrl: `/reports/${id}/apply`, ...(!configPath && { demoApply: true }),
        }),
      };
      latestCheck = payload;
      latestLoaded = true;
      if (saveReport === saveRehearsalReport) {
        try {
          await mkdir(reportsDir, { recursive: true });
          await writeFile(latestFile(), JSON.stringify(payload));
        } catch (error) {
          console.error('Latest check write failed:', error.message);
        }
      }
      send(response, 200, payload);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error('Check failed:', error.message);
      send(response, 500, { error: 'Check failed. Check the service logs.' });
    } finally {
      response.off('close', onClose);
      running = false;
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.RELEASELENS_HOST ?? '127.0.0.1';
  createReleaseLensServer().listen(port, host, () => {
    console.log(`ReleaseLens listening on http://${host}:${port}`);
  });
}
