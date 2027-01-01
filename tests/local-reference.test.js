import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capturePage } from '../src/visual.js';
import { runRehearsal } from '../src/rehearsal.js';

test('repairs a real browser screen using local PNG and design files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-local-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const page = padding => 'data:text/html,' + encodeURIComponent(`<!doctype html>
    <style>body{margin:0}.button{display:inline-block;background:#123;color:white;padding:${padding}px}</style>
    <span class="button">Continue</span>`);
  const image = await capturePage({ url: page(12), width: 160, height: 100 });
  await writeFile(join(directory, 'reference.png'), image);
  await writeFile(join(directory, 'design.json'), JSON.stringify({
    id: '1:2', paddingLeft: 12, paddingRight: 12, paddingTop: 12, paddingBottom: 12,
  }));
  const result = await runRehearsal({ screens: [{
    name: 'button', url: page(4), width: 160, height: 100,
    reference: { file: 'reference.png' }, designFile: 'design.json',
    mappings: [{ selector: '.button', nodeId: '1:2',
      properties: ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'] }],
  }] }, { baseDir: directory });
  assert.ok(result.baseline[0].ratio > 0);
  assert.equal(result.accepted.name, 'design-mapped');
  assert.equal(result.accepted.screens[0].ratio, 0);
});

test('diagnoses mapped styles and previews only the mismatched properties', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-diagnostics-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const url = 'data:text/html,' + encodeURIComponent(`<!doctype html>
    <style>body{margin:0}.button{display:inline-block;font-size:16px;padding-left:2px;background:#123;color:white}</style>
    <span class="button">Continue</span>`);
  const reference = await capturePage({ url, width: 160, height: 100, css: '.button{padding-left:8px}' });
  await writeFile(join(directory, 'reference.png'), reference);
  const result = await runRehearsal({ screens: [{
    name: 'button', url, width: 160, height: 100, reference: { file: 'reference.png' },
    document: { id: '1:2', paddingLeft: 8, style: { fontSize: 16 } },
    mappings: [{ selector: '.button', nodeId: '1:2', properties: ['paddingLeft', 'fontSize'] }],
  }] }, { baseDir: directory });
  const [padding, font] = result.baseline[0].styleDiagnostics[0].properties;
  assert.equal(padding.matches, false);
  assert.equal(font.matches, true);
  assert.match(result.accepted.css, /padding-left: 8px/);
  assert.doesNotMatch(result.accepted.css, /font-size/);
  assert.equal(result.accepted.screens[0].ratio, 0);
});
