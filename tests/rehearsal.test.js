import test from 'node:test';
import assert from 'node:assert/strict';
import { stylesFor } from '../src/styles.js';
import { runRehearsal } from '../src/rehearsal.js';

const document = {
  id: 'root',
  children: [
    { id: 'standard', paddingLeft: 16, paddingRight: 16 },
    { id: 'compact', paddingLeft: 8, paddingRight: 8 },
  ],
};

test('maps selected design properties to scoped CSS', () => {
  const css = stylesFor(document, [
    { selector: '.compact', nodeId: 'compact', properties: ['paddingLeft', 'paddingRight'] },
  ]);
  assert.match(css, /\.compact\s*\{/);
  assert.match(css, /padding-left:\s*8px/);
  assert.match(css, /padding-right:\s*8px/);
  assert.throws(() => stylesFor(document, [
    { selector: '.missing', nodeId: 'absent', properties: ['paddingLeft'] },
  ]), /absent/);
});

test('rejects a broad fix that breaks another screen and accepts a scoped fix', async () => {
  const config = {
    screens: [
      { name: 'home', url: 'home', width: 100, height: 100, document, reference: { file: 'unused' },
        mappings: [{ selector: '.standard', nodeId: 'standard', properties: ['paddingLeft'] }] },
      { name: 'checkout', url: 'checkout', width: 100, height: 100, document, reference: { file: 'unused' },
        mappings: [{ selector: '.compact', nodeId: 'compact', properties: ['paddingLeft'] }] },
    ],
    candidates: [{ name: 'broad', css: '.button { padding-left: 8px; }' }],
  };
  const result = await runRehearsal(config, {
    loadReference: async () => ({ image: Buffer.from('reference'), document }),
    capture: async ({ url, css }) => Buffer.from(
      css?.includes('.button {') ? (url === 'home' ? 'broken' : 'good') :
      css ? 'good' : (url === 'home' ? 'good' : 'broken'),
    ),
    compare: (_expected, actual) => ({
      ratio: actual.toString() === 'good' ? 0 : 0.2,
      differentPixels: actual.toString() === 'good' ? 0 : 20,
      diff: Buffer.from('diff'),
    }),
  });
  assert.equal(result.attempts[0].accepted, false);
  assert.deepEqual(result.attempts[0].decision, {
    reason: 'regression', improvements: ['checkout'], regressions: ['home'], maxIncrease: 0,
  });
  assert.equal(result.attempts[1].accepted, true);
  assert.equal(result.attempts[1].decision.reason, 'improved');
  assert.equal(result.accepted.name, 'design-mapped');
  assert.doesNotMatch(result.accepted.css, /\.standard/);
  assert.equal(result.baseline[0].ratio, 0);
  assert.equal(result.baseline[1].ratio, 0.2);
});

test('records a failed preview and evaluates the next candidate', async () => {
  const result = await runRehearsal({
    screens: [{ name: 'screen', url: 'app', width: 10, height: 10, reference: { file: 'unused' } }],
    candidates: [{ name: 'broken', css: 'bad' }, { name: 'working', css: 'good' }],
  }, {
    loadReference: async () => ({ image: Buffer.from('reference') }),
    capture: async ({ css }) => {
      if (css === 'bad') throw new Error('action failed');
      return Buffer.from(css ?? 'baseline');
    },
    compare: (_reference, actual) => ({ ratio: actual.toString() === 'good' ? 0 : 0.5, differentPixels: 1 }),
  });
  assert.equal(result.attempts[0].accepted, false);
  assert.equal(result.attempts[0].error, 'action failed');
  assert.equal(result.attempts[0].decision.reason, 'preview-failed');
  assert.deepEqual(result.attempts[0].screens, []);
  assert.equal(result.accepted.name, 'working');
});

test('forwards separate interaction settings for references and application screens', async () => {
  const calls = [];
  const targetActions = [{ type: 'click', selector: '#open' }];
  const referenceActions = [{ type: 'click', selector: '#reference-open' }];
  await runRehearsal({ screens: [{
    name: 'modal', url: 'app', width: 10, height: 10, startSelector: '#app-ready',
    readySelector: '#modal', actions: targetActions,
    reference: { url: 'reference', startSelector: '#reference-ready', readySelector: '#dialog', actions: referenceActions },
  }] }, {
    capture: async options => { calls.push(options); return Buffer.from('image'); },
    compare: () => ({ ratio: 0, differentPixels: 0, diff: Buffer.from('diff') }),
  });
  assert.deepEqual(calls.map(({ url, startSelector, readySelector, actions }) => ({
    url, startSelector, readySelector, actions,
  })), [
    { url: 'reference', startSelector: '#reference-ready', readySelector: '#dialog', actions: referenceActions },
    { url: 'app', startSelector: '#app-ready', readySelector: '#modal', actions: targetActions },
  ]);
});

test('passes each screen its own ignored regions and records them in the result', async () => {
  const ignoreRegions = [{ x: 0, y: 0, width: 2, height: 2 }];
  const result = await runRehearsal({
    comparison: { threshold: 0.2 },
    screens: [{ name: 'screen', url: 'app', width: 10, height: 10,
      reference: { file: 'unused' }, ignoreRegions }],
  }, {
    repair: false,
    loadReference: async () => ({ image: Buffer.from('reference') }),
    capture: async () => Buffer.from('actual'),
    compare: (_reference, _actual, options) => {
      assert.deepEqual(options, { threshold: 0.2, ignoreRegions });
      return { ratio: 0, differentPixels: 0, ignoredPixels: 4, comparedPixels: 96, diff: Buffer.from('diff') };
    },
  });
  assert.deepEqual(result.baseline[0].ignoreRegions, ignoreRegions);
  assert.equal(result.baseline[0].comparedPixels, 96);
});
