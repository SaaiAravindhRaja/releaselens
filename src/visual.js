import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { findDiffRegions } from './diff-regions.js';
import { performScreenActions } from './screen-actions.js';
import { createIgnoreMask } from './comparison-mask.js';
import { inspectStyleChecks } from './style-diagnostics.js';
import { validateRenderOptions } from './render-options.js';

function validateCapture({ url, width, height, css, readySelector, startSelector, render }) {
  validateRenderOptions(render);
  if (typeof url !== 'string' || !url.trim()) {
    throw new TypeError('url must be a non-empty string');
  }
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError('width and height must be positive integers');
  }
  if (css !== undefined && typeof css !== 'string') {
    throw new TypeError('css must be a string');
  }
  if (readySelector !== undefined && (typeof readySelector !== 'string' || !readySelector.trim())) {
    throw new TypeError('readySelector must be a non-empty string');
  }
  if (startSelector !== undefined && (typeof startSelector !== 'string' || !startSelector.trim())) {
    throw new TypeError('startSelector must be a non-empty string');
  }
}

/** Reuse one browser while keeping each capture in a fresh context. */
export function createCaptureSession({ launch = () => chromium.launch() } = {}) {
  let browserPromise;
  let closed = false;
  let closingPromise;
  const inFlight = new Set();
  async function browserForCapture() {
    if (closed) throw new Error('Capture session is closed.');
    if (!browserPromise) {
      browserPromise = Promise.resolve().then(launch).catch(error => {
        browserPromise = undefined;
        throw error;
      });
    }
    return browserPromise;
  }
  async function capture(options) {
    validateCapture(options);
    const { url, width, height, css, readySelector, startSelector, actions, styleChecks, onStyles, signal, render } = options;
    signal?.throwIfAborted();
    let context;
    let contextClosing;
    function closeContext() {
      if (!context) return Promise.resolve();
      contextClosing ??= Promise.resolve().then(() => context.close());
      return contextClosing;
    }
    function abortCapture() {
      // Closing the context interrupts pending navigation, locator waits and screenshots.
      void closeContext().catch(() => {});
    }
    signal?.addEventListener('abort', abortCapture, { once: true });
    try {
      const browser = await browserForCapture();
      signal?.throwIfAborted();
      context = await browser.newContext({ viewport: { width, height }, ...render });
      signal?.throwIfAborted();
      const page = await context.newPage();
      const response = await page.goto(url);
      if (response && !response.ok()) {
        throw new Error(`Page failed to load (HTTP ${response.status()}).`);
      }
      let needsStyle = false;
      if (css) {
        page.on('framenavigated', frame => {
          if (frame === page.mainFrame()) needsStyle = true;
        });
        await page.addStyleTag({ content: css });
      }
      async function restoreStyle() {
        if (needsStyle) {
          await page.addStyleTag({ content: css });
          needsStyle = false;
        }
      }
      if (startSelector) await page.locator(startSelector).waitFor({ state: 'visible' });
      await performScreenActions(page, actions, { afterAction: restoreStyle });
      if (readySelector) await page.locator(readySelector).waitFor({ state: 'visible' });
      // Navigation can replace the document while actions or readiness checks run.
      await restoreStyle();
      if (styleChecks?.length) {
        const diagnostics = await inspectStyleChecks(page, styleChecks);
        if (onStyles) onStyles(diagnostics);
      }
      await page.evaluate(() => document.fonts.ready);
      const image = await page.screenshot({ type: 'png', animations: 'disabled' });
      signal?.throwIfAborted();
      return image;
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abortCapture);
      try {
        await closeContext();
      } catch (error) {
        if (!signal?.aborted) throw error;
      }
      signal?.throwIfAborted();
    }
  }
  async function capturePage(options = {}) {
    if (closed) throw new Error('Capture session is closed.');
    const operation = capture(options);
    inFlight.add(operation);
    try {
      return await operation;
    } finally {
      inFlight.delete(operation);
    }
  }
  function close() {
    if (closingPromise) return closingPromise;
    closed = true;
    closingPromise = (async () => {
      await Promise.allSettled([...inFlight]);
      if (browserPromise) {
        const browser = await browserPromise;
        browserPromise = undefined;
        await browser.close();
      }
    })();
    return closingPromise;
  }
  return { capturePage, close };
}

/** Capture one viewport with an isolated browser session. */
export async function capturePage(options = {}) {
  const session = createCaptureSession();
  try {
    return await session.capturePage(options);
  } finally {
    await session.close();
  }
}

/** Compare equal-sized PNG buffers. The ratio is a fraction, not a percentage. */
export function compareImages(expectedBuffer, actualBuffer, { threshold = 0.1, ignoreRegions = [] } = {}) {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new RangeError('threshold must be between 0 and 1');
  }
  const expected = PNG.sync.read(expectedBuffer);
  const actual = PNG.sync.read(actualBuffer);
  if (expected.width !== actual.width || expected.height !== actual.height) {
    throw new RangeError(
      `PNG dimensions must match: expected ${expected.width}×${expected.height}, got ${actual.width}×${actual.height}`,
    );
  }
  const { width, height } = expected;
  const { mask, ignoredPixels } = createIgnoreMask(width, height, ignoreRegions);
  // Pixelmatch examines neighboring pixels when detecting antialiasing. Give
  // excluded pixels the same value in both images so they cannot affect it.
  if (mask) {
    for (let index = 0; index < mask.length; index++) {
      if (mask[index]) {
        const offset = index * 4;
        expected.data.fill(0, offset, offset + 4);
        actual.data.fill(0, offset, offset + 4);
      }
    }
  }
  const diff = new PNG({ width, height });
  const differentPixels = pixelmatch(expected.data, actual.data, diff.data, width, height, {
    threshold, diffColor: [255, 0, 0], aaColor: [255, 255, 0], ...(mask && { ignoreMask: mask }),
  });
  const totalPixels = width * height;
  const comparedPixels = totalPixels - ignoredPixels;
  const locations = differentPixels ? findDiffRegions(diff.data, width, height) : { regionCount: 0, regions: [] };
  return { differentPixels, totalPixels, comparedPixels, ignoredPixels, ratio: differentPixels / comparedPixels,
    ...locations, diff: PNG.sync.write(diff) };
}
