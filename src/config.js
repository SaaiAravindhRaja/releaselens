import { validateScreenActions } from './screen-actions.js';
import { validateIgnoreRegions } from './comparison-mask.js';
import { validateRenderOptions } from './render-options.js';

const mappingProperties = new Set([
  'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom',
  'fontSize', 'lineHeightPx', 'cornerRadius', 'itemSpacing',
  'fontWeight', 'color', 'backgroundColor',
]);

function fail(path, message) {
  throw new TypeError(`${path} ${message}`);
}

function object(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, 'must be an object.');
}

function text(value, path) {
  if (typeof value !== 'string' || !value.trim()) fail(path, 'must be a non-empty string.');
}

function optionalText(value, path) {
  if (value !== undefined) text(value, path);
}

function fraction(value, path) {
  if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) {
    fail(path, 'must be a number between 0 and 1.');
  }
}

function interactions(value, path) {
  optionalText(value.startSelector, `${path}.startSelector`);
  optionalText(value.readySelector, `${path}.readySelector`);
  try {
    validateScreenActions(value.actions);
  } catch (error) {
    fail(`${path}.actions`, error.message);
  }
}

function reference(value, path) {
  object(value, path);
  const sources = ['file', 'url', 'figma'].filter(key => value[key] !== undefined);
  if (sources.length !== 1) fail(path, 'must specify exactly one of file, url or figma.');
  if (sources[0] === 'figma') {
    const figma = value.figma;
    object(figma, `${path}.figma`);
    if (typeof figma.fileKey !== 'string' || !/^[a-zA-Z0-9]+$/.test(figma.fileKey)) {
      fail(`${path}.figma.fileKey`, 'must be a Figma file key.');
    }
    if (typeof figma.nodeId !== 'string' || !/^\d+[:-]\d+$/.test(figma.nodeId)) {
      fail(`${path}.figma.nodeId`, 'must be a Figma node ID such as 123:456.');
    }
    optionalText(figma.gatewayUrl, `${path}.figma.gatewayUrl`);
  } else {
    text(value[sources[0]], `${path}.${sources[0]}`);
  }
  interactions(value, path);
}

function mappings(value, path) {
  if (!Array.isArray(value)) fail(path, 'must be an array.');
  for (const [index, mapping] of value.entries()) {
    const at = `${path}[${index}]`;
    object(mapping, at);
    text(mapping.selector, `${at}.selector`);
    text(mapping.nodeId, `${at}.nodeId`);
    if (!Array.isArray(mapping.properties) || !mapping.properties.length) {
      fail(`${at}.properties`, 'must be a non-empty array.');
    }
    for (const [propertyIndex, property] of mapping.properties.entries()) {
      if (!mappingProperties.has(property)) {
        fail(`${at}.properties[${propertyIndex}]`, 'must be a supported mapping property.');
      }
    }
  }
}

/** Validate the JSON configuration without reading files or contacting services. */
export function validateConfig(config) {
  object(config, 'config');
  optionalText(config.stylesheet, 'config.stylesheet');
  validateRenderOptions(config.render, 'config.render');
  fraction(config.maxIncrease, 'config.maxIncrease');
  if (config.comparison !== undefined) {
    object(config.comparison, 'config.comparison');
    fraction(config.comparison.threshold, 'config.comparison.threshold');
  }
  if (!Array.isArray(config.screens) || !config.screens.length) {
    fail('config.screens', 'must be a non-empty array.');
  }
  const names = new Set();
  for (const [index, screen] of config.screens.entries()) {
    const at = `config.screens[${index}]`;
    object(screen, at);
    text(screen.name, `${at}.name`);
    if (names.has(screen.name)) fail(`${at}.name`, 'must be unique.');
    names.add(screen.name);
    text(screen.url, `${at}.url`);
    validateRenderOptions(screen.render, `${at}.render`);
    for (const dimension of ['width', 'height']) {
      if (!Number.isSafeInteger(screen[dimension]) || screen[dimension] < 1) {
        fail(`${at}.${dimension}`, 'must be a positive integer.');
      }
    }
    reference(screen.reference, `${at}.reference`);
    interactions(screen, at);
    try {
      validateIgnoreRegions(screen.ignoreRegions, screen.width, screen.height);
    } catch (error) {
      fail(`${at}.ignoreRegions`, error.message);
    }
    optionalText(screen.designFile, `${at}.designFile`);
    if (screen.document !== undefined) object(screen.document, `${at}.document`);
    if (screen.mappings !== undefined) {
      mappings(screen.mappings, `${at}.mappings`);
      if (screen.mappings.length && !screen.reference.figma && !screen.designFile && !screen.document) {
        fail(`${at}.mappings`, 'requires a Figma reference, designFile or document.');
      }
    }
  }
  if (config.candidates !== undefined) {
    if (!Array.isArray(config.candidates)) fail('config.candidates', 'must be an array.');
    const candidateNames = new Set();
    for (const [index, candidate] of config.candidates.entries()) {
      const at = `config.candidates[${index}]`;
      object(candidate, at);
      text(candidate.name, `${at}.name`);
      if (candidateNames.has(candidate.name)) fail(`${at}.name`, 'must be unique.');
      candidateNames.add(candidate.name);
      text(candidate.css, `${at}.css`);
    }
  }
  return config;
}
