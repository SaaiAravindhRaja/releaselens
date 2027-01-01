import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { PNG } from 'pngjs';
import { createReleaseLensServer } from '../src/server.js';
import { runRehearsal } from '../src/rehearsal.js';

async function listen(options) {
  const server = createReleaseLensServer(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}

const result = () => {
  const accepted = { name: 'spacing', accepted: true, css: 'body {}', screens: [
    { name: 'home', ratio: 0, differentPixels: 0, regions: [], diff: Buffer.from('image') },
  ] };
  return {
    references: [{ screen: 'home', cached: true }],
    baseline: [{ name: 'home', ratio: 0.2, differentPixels: 20, regions: [], actual: Buffer.from('image') }],
    attempts: [accepted],
    accepted,
  };
};

test('demo service reports status and runs a bounded fixture rehearsal', async () => {
  let closed = false;
  const service = await listen({
    configPath: '',
    saveReport: async () => {},
    startFixture: async () => ({ baseUrl: 'http://fixture', close: async () => { closed = true; } }),
    rehearse: async config => {
      assert.equal(config.screens[0].url, 'http://fixture/home?version=candidate');
      return result();
    },
  });
  try {
    assert.deepEqual(await (await fetch(`${service.url}/health`)).json(), { status: 'ok', mode: 'demo', demoApplied: false });
    assert.equal((await (await fetch(service.url)).json()).name, 'ReleaseLens');
    assert.equal((await fetch(`${service.url}/unknown`)).status, 404);
    const response = await fetch(`${service.url}/rehearse`, { method: 'POST', body: 'ignored' });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.baseline, [{ name: 'home', ratio: 0.2, differentPixels: 20, regions: [] }]);
    assert.equal(body.accepted, 'spacing');
    assert.equal(body.patch, 'body {}');
    assert.match(body.reportUrl, /^\/reports\/[0-9a-f-]{36}$/);
    assert.equal(body.attempts[0].css, undefined);
    assert.equal(body.visuals[0].width, 1024);
    assert.equal(body.visuals[0].candidates[0].ratio, 0);
    assert.match(body.visuals[0].candidates[0].difference, /\/candidates\/0\/difference$/);
  } finally {
    await service.close();
  }
  assert.equal(closed, true);
});

test('configured service reads the fixed config and resolves its Figma cache relative to it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-server-'));
  const configPath = join(directory, 'config.json');
  const screens = [{ name: 'home', width: 1024, height: 720 }];
  await writeFile(configPath, JSON.stringify({ screens }));
  const service = await listen({
    configPath,
    saveReport: async () => {},
    cacheFigma: async (key, options) => {
      assert.deepEqual(key, { fileKey: 'abc', nodeId: '1:2' });
      assert.equal(options.directory, join(directory, '.releaselens', 'references'));
      return 'reference';
    },
    rehearse: async (config, options) => {
      assert.deepEqual(config.screens, screens);
      assert.equal(options.baseDir, directory);
      assert.equal(await options.figma({ fileKey: 'abc', nodeId: '1:2' }), 'reference');
      return result();
    },
  });
  try {
    assert.equal((await (await fetch(`${service.url}/health`)).json()).mode, 'configured');
    assert.equal((await fetch(`${service.url}/rehearse`, { method: 'POST' })).status, 200);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('overlapping rehearsals are rejected while the first is running', async () => {
  let release;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const service = await listen({
    configPath: '',
    saveReport: async () => {},
    startFixture: async () => ({ baseUrl: 'http://fixture', close: async () => {} }),
    rehearse: async () => { started(); await gate; return result(); },
  });
  try {
    const first = fetch(`${service.url}/rehearse`, { method: 'POST' });
    await ready;
    assert.equal((await fetch(`${service.url}/rehearse`, { method: 'POST' })).status, 409);
    release();
    assert.equal((await first).status, 200);
  } finally {
    release();
    await service.close();
  }
});

test('a disconnected client cancels its rehearsal and releases the next request', { timeout: 5000 }, async () => {
  let started;
  let stopped;
  const ready = new Promise(resolve => { started = resolve; });
  const canceled = new Promise(resolve => { stopped = resolve; });
  let runs = 0;
  let saves = 0;
  const service = await listen({ configPath: '',
    startFixture: async () => ({ baseUrl: 'http://fixture', close: async () => {} }),
    saveReport: async () => { saves++; },
    rehearse: async (_config, { signal }) => {
      if (++runs > 1) return result();
      started();
      return new Promise((_, reject) => signal.addEventListener('abort', () => {
        stopped();
        reject(signal.reason);
      }, { once: true }));
    },
  });
  try {
    const controller = new AbortController();
    const first = fetch(`${service.url}/rehearse`, { method: 'POST', signal: controller.signal });
    const rejected = assert.rejects(first, { name: 'AbortError' });
    await ready;
    controller.abort();
    await rejected;
    await canceled;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await fetch(`${service.url}/rehearse`, { method: 'POST' })).status, 200);
    assert.equal(saves, 1);
  } finally {
    await service.close();
  }
});

test('rehearsal persists a standalone report and serves it by URL', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-reports-'));
  const image = Buffer.from('test image');
  const screen = { name: 'home', ratio: 0.2, differentPixels: 20, reference: image, actual: image, diff: image };
  const rehearsal = {
    references: [], baseline: [screen], attempts: [], accepted: null,
  };
  const service = await listen({
    configPath: '', reportsDir: directory,
    startFixture: async () => ({ baseUrl: 'http://fixture', close: async () => {} }),
    rehearse: async () => rehearsal,
  });
  try {
    const response = await fetch(`${service.url}/rehearse`, { method: 'POST' });
    assert.equal(response.status, 200);
    const { reportUrl } = await response.json();
    assert.match(reportUrl, /^\/reports\/[0-9a-f-]{36}$/);
    const report = await fetch(`${service.url}${reportUrl}`);
    assert.equal(report.status, 200);
    assert.match(report.headers.get('content-type'), /text\/html/);
    const html = await report.text();
    assert.equal(html, await readFile(join(directory, reportUrl.split('/').at(-1), 'report.html'), 'utf8'));
    assert.match(html, /home/);
    assert.equal((await fetch(`${service.url}/reports/not-a-uuid`)).status, 404);
    assert.equal((await fetch(`${service.url}/reports/00000000-0000-4000-8000-000000000000`)).status, 404);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('serves the latest persisted watcher report and failed application state', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-agent-'));
  const service = await listen({ configPath: '', watchDir: directory });
  try {
    assert.deepEqual(await (await fetch(`${service.url}/agent`)).json(), { status: 'waiting' });
    assert.equal((await fetch(`${service.url}/agent/report`)).status, 404);
    const reportDir = join(directory, 'reports', 'first');
    await mkdir(reportDir, { recursive: true });
    await writeFile(join(reportDir, 'report.html'), '<h1>Persisted report</h1>');
    await writeFile(join(directory, 'state.json'), JSON.stringify({ fingerprint: 'one', reportDir }));
    const agent = await (await fetch(`${service.url}/agent`)).json();
    assert.deepEqual(agent, { status: 'report-available', fingerprint: 'one', reportUrl: '/agent/report' });
    assert.equal(await (await fetch(`${service.url}${agent.reportUrl}`)).text(), '<h1>Persisted report</h1>');
    await writeFile(join(directory, 'state.json'), JSON.stringify({ fingerprint: 'one', reportDir,
      failedApply: { fingerprint: 'two', reportDir, application: { status: 'failed', error: 'verification failed' } } }));
    const failed = await (await fetch(`${service.url}/agent`)).json();
    assert.equal(failed.status, 'apply-failed');
    assert.equal(failed.fingerprint, 'two');
    assert.equal(failed.application.error, 'verification failed');
    assert.match((await (await fetch(service.url)).json()).routes.agent, /GET \/agent/);
    const verification = join(directory, 'reports', 'first', 'verification');
    await mkdir(verification, { recursive: true });
    await writeFile(join(verification, 'report.html'), '<h1>Verified application</h1>');
    await writeFile(join(directory, 'state.json'), JSON.stringify({ fingerprint: 'clean', reportDir,
      lastApplied: { at: '2026-12-30T15:00:00.000Z', reportDir,
        application: { status: 'applied', artifactError: 'application record unavailable' } } }));
    const clean = await (await fetch(`${service.url}/agent`)).json();
    assert.equal(clean.lastApplied.application.status, 'applied');
    assert.equal(await (await fetch(`${service.url}${clean.lastApplied.reportUrl}`)).text(), '<h1>Verified application</h1>');
    await rm(join(verification, 'report.html'));
    const missing = await (await fetch(`${service.url}/agent`)).json();
    assert.equal(missing.lastApplied.reportUrl, undefined);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a disconnected HTTP rehearsal closes a real browser capture and permits a new run', { timeout: 15000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-live-http-'));
  let requested;
  let stopped;
  const requestSeen = new Promise(resolve => { requested = resolve; });
  const captureStopped = new Promise(resolve => { stopped = resolve; });
  const app = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><main>Ready</main>');
    requested();
  });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  const configPath = join(directory, 'config.json');
  const image = new PNG({ width: 120, height: 80 });
  image.data.fill(255);
  await writeFile(join(directory, 'reference.png'), PNG.sync.write(image));
  const screen = { name: 'home', url: `http://127.0.0.1:${app.address().port}`,
    width: 120, height: 80, reference: { file: 'reference.png' }, readySelector: '#missing' };
  await writeFile(configPath, JSON.stringify({ screens: [screen] }));
  const service = await listen({ configPath, reportsDir: join(directory, 'reports'),
    rehearse: async (config, options) => {
      try { return await runRehearsal(config, options); }
      finally { if (options.signal.aborted) stopped(); }
    } });
  try {
    const controller = new AbortController();
    const first = fetch(`${service.url}/rehearse`, { method: 'POST', signal: controller.signal });
    const rejected = assert.rejects(first, { name: 'AbortError' });
    await requestSeen;
    controller.abort();
    await rejected;
    await captureStopped;
    await new Promise(resolve => setImmediate(resolve));
    screen.readySelector = 'main';
    await writeFile(configPath, JSON.stringify({ screens: [screen] }));
    const response = await fetch(`${service.url}/rehearse`, { method: 'POST' });
    assert.equal(response.status, 200);
    const report = await response.json();
    assert.equal((await fetch(`${service.url}${report.reportUrl}`)).status, 200);
  } finally {
    await service.close();
    await new Promise(resolve => app.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('demo application returns measured before, preview and verification ratios', { timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-receipt-'));
  const service = await listen({ configPath: '', reportsDir: directory });
  try {
    const rehearsalResponse = await fetch(`${service.url}/rehearse`, { method: 'POST' });
    assert.equal(rehearsalResponse.status, 200);
    const rehearsal = await rehearsalResponse.json();
    assert.ok(rehearsal.applyUrl);
    const applyResponse = await fetch(`${service.url}${rehearsal.applyUrl}`, { method: 'POST' });
    assert.equal(applyResponse.status, 200);
    const applied = await applyResponse.json();
    const id = applied.reportUrl.split('/').at(-1);
    const report = JSON.parse(await readFile(join(directory, id, 'report.json'), 'utf8'));
    const verified = JSON.parse(await readFile(join(directory, id, 'verification', 'report.json'), 'utf8'));
    const preview = report.attempts.find(attempt => attempt.name === report.accepted);
    assert.ok(preview);
    assert.deepEqual(applied.verification.screens.map(({ verifiedImageUrl, ...screen }) => screen), report.baseline.map(screen => ({
      name: screen.name,
      beforeRatio: screen.ratio,
      previewRatio: preview.screens.find(item => item.name === screen.name).ratio,
      verifiedRatio: verified.baseline.find(item => item.name === screen.name).ratio,
    })));
    assert.ok(applied.verification.screens.some(screen => screen.verifiedRatio < screen.beforeRatio));
    for (const screen of applied.verification.screens) {
      assert.match(screen.verifiedImageUrl, new RegExp(`^/reports/${id}/verification/screens/[0-9]+/actual$`));
      const image = await fetch(`${service.url}${screen.verifiedImageUrl}`);
      assert.equal(image.status, 200);
      assert.equal(image.headers.get('content-type'), 'image/png');
      assert.ok(PNG.sync.read(Buffer.from(await image.arrayBuffer())).width > 0);
    }
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('status reports connector state and latest persists checks via POST /check', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-latest-'));
  let probeCalls = 0;
  const service = await listen({
    configPath: '',
    reportsDir: directory,
    saveReport: async () => {},
    startFixture: async () => ({ baseUrl: 'http://fixture', close: async () => {} }),
    rehearse: async () => result(),
    checkConnector: async () => {
      probeCalls += 1;
      return { provider: 'figma', status: 'connected' };
    },
  });
  try {
    assert.equal((await fetch(`${service.url}/latest`)).status, 404);
    const before = await (await fetch(`${service.url}/status`)).json();
    assert.deepEqual(before.connector, { provider: 'figma', status: 'connected' });
    assert.equal(before.hasLatest, false);
    assert.equal(probeCalls, 1);

    const checkRes = await fetch(`${service.url}/check`, { method: 'POST' });
    assert.equal(checkRes.status, 200);
    const checked = await checkRes.json();
    assert.ok(checked.checkedAt);
    assert.equal(checked.accepted, 'spacing');

    const latestRes = await fetch(`${service.url}/latest`);
    assert.equal(latestRes.status, 200);
    const latest = await latestRes.json();
    assert.equal(latest.reportUrl, checked.reportUrl);
    assert.equal(latest.checkedAt, checked.checkedAt);

    const after = await (await fetch(`${service.url}/status`)).json();
    assert.equal(after.hasLatest, true);
    assert.equal(after.latestAt, checked.checkedAt);
    assert.equal(probeCalls, 1);
  } finally {
    await service.close();
    await rm(directory, { recursive: true, force: true });
  }
});
