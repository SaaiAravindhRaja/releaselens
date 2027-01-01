import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PNG } from 'pngjs';
import { capturePage, compareImages, createCaptureSession } from '../src/visual.js';

function image(width, height, rgba) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set(rgba, i);
  return PNG.sync.write(png);
}

test('identical images produce a valid diff with no changed pixels', () => {
  const black = image(4, 4, [0, 0, 0, 255]);
  const result = compareImages(black, black);
  assert.equal(result.differentPixels, 0);
  assert.equal(result.totalPixels, 16);
  assert.equal(result.ratio, 0);
  const diff = PNG.sync.read(result.diff);
  assert.equal(diff.width, 4);
  assert.equal(diff.height, 4);
});

test('different images report the changed fraction', () => {
  const result = compareImages(image(4, 4, [0, 0, 0, 255]), image(4, 4, [255, 255, 255, 255]));
  assert.equal(result.differentPixels, 16);
  assert.equal(result.ratio, 1);
});

test('reports separate changed regions with pixel-accurate bounds', () => {
  const expected = image(128, 64, [0, 0, 0, 255]);
  const actual = PNG.sync.read(expected);
  function rectangle(x, y, width, height) {
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) {
        actual.data.set([255, 255, 255, 255], (row * actual.width + col) * 4);
      }
    }
  }
  rectangle(1, 2, 2, 2);
  rectangle(100, 40, 3, 2);
  const result = compareImages(expected, PNG.sync.write(actual));
  assert.equal(result.differentPixels, 10);
  assert.equal(result.regionCount, 2);
  assert.deepEqual(result.regions, [
    { x: 100, y: 40, width: 3, height: 2, pixels: 6 },
    { x: 1, y: 2, width: 2, height: 2, pixels: 4 },
  ]);
});

test('excludes overlapping dynamic regions from the count and ratio', () => {
  const black = image(4, 4, [0, 0, 0, 255]);
  const white = image(4, 4, [255, 255, 255, 255]);
  const result = compareImages(black, white, { ignoreRegions: [
    { x: 0, y: 0, width: 2, height: 4 },
    { x: 1, y: 0, width: 2, height: 4 },
  ] });
  assert.equal(result.totalPixels, 16);
  assert.equal(result.ignoredPixels, 12);
  assert.equal(result.comparedPixels, 4);
  assert.equal(result.differentPixels, 4);
  assert.equal(result.ratio, 1);
  assert.deepEqual(result.regions, [{ x: 3, y: 0, width: 1, height: 4, pixels: 4 }]);
});

test('ignored pixels cannot change antialias detection outside the mask', () => {
  const reference = [64, 64, 255, 192, 192, 0, 64, 128, 0, 255, 0, 255, 0, 255, 192, 255,
    0, 128, 0, 255, 255, 64, 0, 255, 255];
  const actual = [64, 64, 255, 192, 192, 0, 255, 0, 0, 255, 64, 0, 64, 64, 192, 255,
    0, 128, 0, 255, 255, 0, 0, 255, 255];
  function grayscale(values) {
    const png = new PNG({ width: 5, height: 5 });
    png.data.set(values.flatMap(value => [value, value, value, 255]));
    return PNG.sync.write(png);
  }
  const options = { ignoreRegions: [{ x: 2, y: 2, width: 1, height: 1 }] };
  const initial = compareImages(grayscale(reference), grayscale(actual), options);
  reference[12] = 128;
  const changedReference = compareImages(grayscale(reference), grayscale(actual), options);
  actual[12] = 255;
  const changedActual = compareImages(grayscale(reference), grayscale(actual), options);
  assert.ok(initial.differentPixels > 0);
  assert.deepEqual(changedReference, initial);
  assert.deepEqual(changedActual, initial);
});

test('rejects invalid or fully ignored comparison regions', () => {
  const black = image(4, 4, [0, 0, 0, 255]);
  for (const ignoreRegions of [null, [{ x: -1, y: 0, width: 1, height: 1 }],
    [{ x: 3, y: 0, width: 2, height: 1 }], [{ x: 0, y: 0, width: 4, height: 4 }]]) {
    assert.throws(() => compareImages(black, black, { ignoreRegions }), /ignoreRegions/);
  }
});

test('rejects different dimensions and invalid thresholds', () => {
  const black = image(4, 4, [0, 0, 0, 255]);
  assert.throws(() => compareImages(black, image(4, 5, [0, 0, 0, 255])), /dimensions must match/);
  assert.throws(() => compareImages(black, black, { threshold: -1 }), /threshold/);
  assert.throws(() => compareImages(black, black, { threshold: NaN }), /threshold/);
});

test('captures the viewport and applies candidate CSS only to the preview', async () => {
  const url = 'data:text/html,' + encodeURIComponent('<style>html,body{margin:0;background:#000}</style>');
  const original = await capturePage({ url, width: 32, height: 24 });
  const preview = await capturePage({ url, width: 32, height: 24, css: 'html,body{background:#fff!important}' });
  const originalImage = PNG.sync.read(original);
  assert.equal(originalImage.width, 32);
  assert.equal(originalImage.height, 24);
  assert.equal(compareImages(original, preview).differentPixels, 32 * 24);
});

test('rejects invalid capture dimensions before starting a browser', async () => {
  await assert.rejects(capturePage({ url: 'about:blank', width: 0, height: 20 }), /positive integers/);
});

test('does not compare an HTTP error page as a valid screen', async t => {
  const server = createServer((_request, response) => {
    response.writeHead(503, { 'content-type': 'text/html' });
    response.end('Unavailable');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  await assert.rejects(capturePage({
    url: `http://127.0.0.1:${server.address().port}`, width: 100, height: 100,
  }), /HTTP 503/);
});

test('waits for a visible readiness marker before capturing', async () => {
  const html = `<style>html,body{margin:0;background:white}</style><script>
    setTimeout(() => {
      document.documentElement.style.background = 'black';
      document.body.style.background = 'black';
      document.body.innerHTML = '<span class="ready">Ready</span>';
    }, 150);
  </script>`;
  const image = await capturePage({
    url: 'data:text/html,' + encodeURIComponent(html), width: 32, height: 24, readySelector: '.ready',
  });
  assert.deepEqual([...PNG.sync.read(image).data.subarray(0, 4)], [0, 0, 0, 255]);
  await assert.rejects(capturePage({ url: 'about:blank', width: 1, height: 1, readySelector: '' }), /readySelector/);
});

test('reuses the browser and closes each context even when a capture fails', async () => {
  const events = [];
  let launches = 0;
  const session = createCaptureSession({ launch: async () => {
    launches++;
    return {
      async newContext(options) {
        events.push(['context', options.viewport]);
        return {
          async newPage() {
            return {
              async goto(url) {
                if (url === 'bad') return { ok: () => false, status: () => 503 };
                return null;
              },
              async addStyleTag() { events.push('css'); },
              on() {},
              locator() { return { async click() { events.push('click'); } }; },
              async evaluate() {},
              async screenshot() { return Buffer.from('image'); },
            };
          },
          async close() { events.push('context closed'); },
        };
      },
      async close() { events.push('browser closed'); },
    };
  } });
  const options = { url: 'good', width: 20, height: 10 };
  assert.equal((await session.capturePage({
    ...options, css: 'button{}', actions: [{ type: 'click', selector: 'button' }],
  })).toString(), 'image');
  await assert.rejects(session.capturePage({ ...options, url: 'bad' }), /HTTP 503/);
  await session.close();
  await session.close();
  assert.equal(launches, 1);
  assert.deepEqual(events, [
    ['context', { width: 20, height: 10 }], 'css', 'click', 'context closed',
    ['context', { width: 20, height: 10 }], 'context closed', 'browser closed',
  ]);
  await assert.rejects(session.capturePage(options), /session is closed/);
});

test('captures an interactive state after the configured actions', async () => {
  const html = `<style>body{margin:0;background:white}</style>
    <button onclick="document.body.style.background='black'">Open</button>`;
  const image = await capturePage({
    url: 'data:text/html,' + encodeURIComponent(html), width: 80, height: 60,
    actions: [{ type: 'click', selector: 'button' }],
  });
  const pixel = PNG.sync.read(image).data.subarray((59 * 80 + 79) * 4, (59 * 80 + 80) * 4);
  assert.deepEqual([...pixel], [0, 0, 0, 255]);
});

test('keeps preview CSS on the final page after an action navigates', async t => {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(request.url === '/next'
      ? '<!doctype html><style>html,body{margin:0;background:white}</style><div id="done">Done</div>'
      : '<!doctype html><a id="next" href="/next">Next</a>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const image = await capturePage({
    url: `http://127.0.0.1:${server.address().port}`, width: 80, height: 60,
    css: 'html,body{background:red!important}', startSelector: '#next', readySelector: '#done',
    actions: [{ type: 'click', selector: '#next' }],
  });
  const pixel = PNG.sync.read(image).data.subarray((59 * 80 + 79) * 4, (59 * 80 + 80) * 4);
  assert.deepEqual([...pixel], [255, 0, 0, 255]);
});

test('close drains pending captures once even when called concurrently', async () => {
  let launch;
  const gate = new Promise(resolve => { launch = resolve; });
  const events = [];
  const session = createCaptureSession({ launch: () => gate });
  const capture = session.capturePage({ url: 'page', width: 10, height: 10 });
  const firstClose = session.close();
  assert.equal(session.close(), firstClose);
  launch({
    async newContext() {
      return {
        async newPage() { return { async goto() {}, async evaluate() {}, async screenshot() { return Buffer.from('ok'); } }; },
        async close() { events.push('context closed'); },
      };
    },
    async close() { events.push('browser closed'); },
  });
  assert.equal((await capture).toString(), 'ok');
  await firstClose;
  assert.deepEqual(events, ['context closed', 'browser closed']);
});

test('a failed browser launch can be retried in the same session', async () => {
  let launches = 0;
  const session = createCaptureSession({ launch: async () => {
    if (++launches === 1) throw new Error('launch failed');
    return {
      async newContext() {
        return {
          async newPage() { return { async goto() {}, async evaluate() {}, async screenshot() { return Buffer.from('ok'); } }; },
          async close() {},
        };
      },
      async close() {},
    };
  } });
  try {
    const options = { url: 'page', width: 10, height: 10 };
    await assert.rejects(session.capturePage(options), /launch failed/);
    assert.equal((await session.capturePage(options)).toString(), 'ok');
    assert.equal(launches, 2);
  } finally {
    await session.close();
  }
});
