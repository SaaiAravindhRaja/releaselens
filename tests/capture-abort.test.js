import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createCaptureSession } from '../src/visual.js';
import { runRehearsal } from '../src/rehearsal.js';

const config = {
  screens: [{ name: 'home', url: 'app', width: 10, height: 10, reference: { url: 'reference' } }],
  candidates: [{ name: 'fix', css: '.button { padding: 8px; }' }],
};

test('aborting an active navigation closes its context and preserves the abort reason', async () => {
  const controller = new AbortController();
  const reason = new Error('stop capture');
  const events = [];
  let navigating;
  let rejectNavigation;
  const started = new Promise(resolve => { navigating = resolve; });
  const navigation = new Promise((_, reject) => { rejectNavigation = reject; });
  const session = createCaptureSession({ launch: async () => ({
    async newContext() {
      return {
        async newPage() {
          return { async goto() { navigating(); return navigation; } };
        },
        async close() { events.push('context closed'); rejectNavigation(new Error('context closed')); },
      };
    },
    async close() { events.push('browser closed'); },
  }) });
  const capture = session.capturePage({ url: 'app', width: 10, height: 10, signal: controller.signal });
  await started;
  controller.abort(reason);
  await assert.rejects(capture, error => error === reason);
  await session.close();
  assert.deepEqual(events, ['context closed', 'browser closed']);
});

test('abort during context creation closes the newly created context', async () => {
  const controller = new AbortController();
  const reason = new Error('stop before page');
  let creating;
  let complete;
  const started = new Promise(resolve => { creating = resolve; });
  const context = new Promise(resolve => { complete = resolve; });
  let closed = 0;
  const session = createCaptureSession({ launch: async () => ({
    async newContext() { creating(); return context; },
    async close() {},
  }) });
  const capture = session.capturePage({ url: 'app', width: 10, height: 10, signal: controller.signal });
  await started;
  controller.abort(reason);
  complete({
    async newPage() { assert.fail('page must not be created after abort'); },
    async close() { closed++; },
  });
  await assert.rejects(capture, error => error === reason);
  await session.close();
  assert.equal(closed, 1);
});

test('an aborted preview propagates cancellation instead of trying another candidate', async () => {
  const controller = new AbortController();
  const reason = new Error('stop rehearsal');
  const calls = [];
  await assert.rejects(runRehearsal({
    ...config, candidates: [...config.candidates, { name: 'second', css: 'second' }],
  }, {
    signal: controller.signal,
    capture: async ({ url, css, signal }) => {
      assert.equal(signal, controller.signal);
      calls.push([url, css]);
      if (css) {
        controller.abort(reason);
        throw new Error('page closed');
      }
      return Buffer.from(url);
    },
    compare: () => ({ ratio: 0.5, differentPixels: 1, diff: Buffer.from('diff') }),
  }), error => error === reason);
  assert.deepEqual(calls, [['reference', undefined], ['app', undefined], ['app', config.candidates[0].css]]);
});

test('a pre-aborted rehearsal does not start loading references', async () => {
  const controller = new AbortController();
  const reason = new Error('already stopped');
  controller.abort(reason);
  await assert.rejects(runRehearsal(config, {
    signal: controller.signal,
    loadReference: async () => assert.fail('must not load'),
    capture: async () => assert.fail('must not capture'),
  }), error => error === reason);
});

test('a real browser can capture again after aborting a pending selector', { timeout: 15000 }, async () => {
  let requested;
  const requestSeen = new Promise(resolve => { requested = resolve; });
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><main>Ready</main>');
    requested();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const session = createCaptureSession();
  const controller = new AbortController();
  const reason = new Error('stop real capture');
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const capture = session.capturePage({ url, width: 120, height: 80,
      readySelector: '#never-present', signal: controller.signal });
    const rejected = assert.rejects(capture, error => error === reason);
    await requestSeen;
    controller.abort(reason);
    await rejected;
    const image = await session.capturePage({ url, width: 120, height: 80, readySelector: 'main' });
    assert.ok(image.length > 100);
  } finally {
    await session.close();
    await new Promise(resolve => server.close(resolve));
  }
});
