import test from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig } from '../src/config.js';
import { demoConfig } from '../src/demo-config.js';

function config() {
  return {
    stylesheet: 'src/app.css',
    maxIncrease: 0.01,
    comparison: { threshold: 0.1 },
    screens: [{
      name: 'checkout', url: 'http://localhost:3000/checkout', width: 390, height: 720,
      reference: { file: 'design/checkout.png' },
      designFile: 'design/checkout.json',
      startSelector: '#app', readySelector: '#checkout',
      actions: [
        { type: 'fill', selector: '#search', value: '' },
        { type: 'press', selector: '#search', key: 'Enter' },
        { type: 'click', selector: '#details' },
      ],
      mappings: [{
        selector: '.checkout-button', nodeId: '123:456',
        properties: ['paddingLeft', 'fontSize', 'backgroundColor'],
      }],
      ignoreRegions: [{ x: 0, y: 0, width: 20, height: 30 }],
    }],
    candidates: [{ name: 'small-button', css: '.checkout-button { padding: 8px; }' }],
  };
}

test('accepts local, embedded, URL and Figma references without reading them', () => {
  const local = config();
  assert.equal(validateConfig(local), local);
  const embedded = config();
  delete embedded.screens[0].designFile;
  embedded.screens[0].document = { id: 'frame', children: [] };
  embedded.screens[0].url = 'data:text/html,hello';
  embedded.screens[0].reference = {
    url: 'custom:reference', startSelector: '#root', readySelector: '#done',
    actions: [{ type: 'selectOption', selector: '#color', value: ['blue'] }],
  };
  assert.equal(validateConfig(embedded), embedded);
  const figma = config();
  delete figma.screens[0].designFile;
  figma.screens[0].reference = { figma: { fileKey: 'Abc123', nodeId: '123-456' } };
  assert.equal(validateConfig(figma), figma);
  const demo = demoConfig('http://localhost:3000');
  assert.equal(validateConfig(demo), demo);
});

test('reports paths for invalid configuration fields', () => {
  const cases = [
    [c => { c.screens = []; }, 'config.screens'],
    [c => { c.screens[0] = null; }, 'config.screens[0]'],
    [c => { c.screens[0].name = ' '; }, 'config.screens[0].name'],
    [c => { c.screens.push({ ...c.screens[0] }); }, 'config.screens[1].name'],
    [c => { c.screens[0].url = ''; }, 'config.screens[0].url'],
    [c => { c.screens[0].width = 1.2; }, 'config.screens[0].width'],
    [c => { c.screens[0].height = 0; }, 'config.screens[0].height'],
    [c => { c.screens[0].reference = {}; }, 'config.screens[0].reference'],
    [c => { c.screens[0].reference.url = 'x'; }, 'config.screens[0].reference'],
    [c => { c.screens[0].reference.file = null; }, 'config.screens[0].reference.file'],
    [c => { c.screens[0].reference = { figma: { fileKey: 'bad key', nodeId: '1:2' } }; }, 'config.screens[0].reference.figma.fileKey'],
    [c => { c.screens[0].reference = { figma: { fileKey: 'key', nodeId: 'bad' } }; }, 'config.screens[0].reference.figma.nodeId'],
    [c => { c.screens[0].readySelector = ''; }, 'config.screens[0].readySelector'],
    [c => { c.screens[0].actions = [{ type: 'press', selector: '#x' }]; }, 'config.screens[0].actions'],
    [c => { c.screens[0].reference.actions = [null]; }, 'config.screens[0].reference.actions'],
    [c => { c.screens[0].designFile = 42; }, 'config.screens[0].designFile'],
    [c => { delete c.screens[0].designFile; }, 'config.screens[0].mappings'],
    [c => { c.screens[0].mappings[0].properties = ['unknown']; }, 'config.screens[0].mappings[0].properties[0]'],
    [c => { c.screens[0].mappings[0].nodeId = ''; }, 'config.screens[0].mappings[0].nodeId'],
    [c => { c.candidates[0].css = ' '; }, 'config.candidates[0].css'],
    [c => { c.candidates.push({ ...c.candidates[0] }); }, 'config.candidates[1].name'],
    [c => { c.maxIncrease = -1; }, 'config.maxIncrease'],
    [c => { c.comparison.threshold = 2; }, 'config.comparison.threshold'],
    [c => { c.comparison = null; }, 'config.comparison'],
    [c => { c.screens[0].ignoreRegions = [{ x: 389, y: 0, width: 2, height: 1 }]; }, 'config.screens[0].ignoreRegions'],
    [c => { c.screens[0].ignoreRegions = 'all'; }, 'config.screens[0].ignoreRegions'],
    [c => { c.screens[0].ignoreRegions = [
      { x: 0, y: 0, width: 200, height: 720 }, { x: 200, y: 0, width: 190, height: 720 },
    ]; }, 'config.screens[0].ignoreRegions'],
  ];
  for (const [mutate, path] of cases) {
    const value = config();
    mutate(value);
    assert.throws(() => validateConfig(value), error => error.message.includes(path), path);
  }
  for (const value of [null, [], 'config']) {
    assert.throws(() => validateConfig(value), /config must be an object/);
  }
});
