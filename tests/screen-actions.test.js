import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { performScreenActions } from '../src/screen-actions.js';

test('runs configured locator actions in order', async () => {
  const calls = [];
  const page = {
    locator(selector) {
      return Object.fromEntries(['click', 'hover', 'fill', 'press', 'selectOption'].map(type => [
        type, async (...args) => { calls.push([selector, type, ...args]); },
      ]));
    },
  };
  await performScreenActions(page, [
    { type: 'click', selector: '#button' },
    { type: 'hover', selector: '#menu' },
    { type: 'fill', selector: '#name', value: '' },
    { type: 'press', selector: '#name', key: 'Enter' },
    { type: 'selectOption', selector: '#color', value: ['blue', 'green'] },
  ]);
  assert.deepEqual(calls, [
    ['#button', 'click'], ['#menu', 'hover'], ['#name', 'fill', ''],
    ['#name', 'press', 'Enter'], ['#color', 'selectOption', ['blue', 'green']],
  ]);
});

test('validates the entire action list before interacting with the page', async () => {
  const page = { locator() { assert.fail('No action should run'); } };
  await performScreenActions(page);
  await assert.rejects(performScreenActions(page, null), /must be an array/);
  for (const invalid of [
    null, {}, { type: 'wait', selector: '#x' }, { type: 'click', selector: ' ' },
    { type: 'fill', selector: '#x' }, { type: 'press', selector: '#x', key: '' },
    { type: 'selectOption', selector: '#x', value: [1] },
  ]) {
    await assert.rejects(performScreenActions(page, [
      { type: 'click', selector: '#first' }, invalid,
    ]), /Screen action 2/);
  }
});

test('includes the action index when a locator operation fails', async () => {
  const failure = new Error('element missing');
  const page = { locator: () => ({ click: async () => {}, hover: async () => { throw failure; } }) };
  await assert.rejects(performScreenActions(page, [
    { type: 'click', selector: '#a' }, { type: 'hover', selector: '#b' },
  ]), error => {
    assert.match(error.message, /Screen action 2 \(hover\) failed: element missing/);
    assert.equal(error.cause, failure);
    return true;
  });
});

test('performs actions against a local browser page', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <button id="button" onclick="this.dataset.clicked='yes'">Open</button>
      <div id="menu" onmouseenter="this.dataset.hovered='yes'">Menu</div>
      <input id="name" onkeydown="if(event.key==='Enter') this.dataset.pressed='yes'">
      <select id="color"><option value="red">Red</option><option value="blue">Blue</option></select>
    `);
    await performScreenActions(page, [
      { type: 'click', selector: '#button' },
      { type: 'hover', selector: '#menu' },
      { type: 'fill', selector: '#name', value: 'Ada' },
      { type: 'press', selector: '#name', key: 'Enter' },
      { type: 'selectOption', selector: '#color', value: 'blue' },
    ]);
    assert.equal(await page.locator('#button').getAttribute('data-clicked'), 'yes');
    assert.equal(await page.locator('#menu').getAttribute('data-hovered'), 'yes');
    assert.equal(await page.locator('#name').inputValue(), 'Ada');
    assert.equal(await page.locator('#name').getAttribute('data-pressed'), 'yes');
    assert.equal(await page.locator('#color').inputValue(), 'blue');
  } finally {
    await browser.close();
  }
});
