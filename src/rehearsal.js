import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createCaptureSession, compareImages } from './visual.js';
import { getFigmaReference } from './figma.js';
import { stylesFor } from './styles.js';
import { validateConfig } from './config.js';
import { buildStyleChecks } from './style-diagnostics.js';
import { screenRenderOptions } from './render-options.js';

async function loadScreenReference(screen, { capture, figma, baseDir, signal, render }) {
  signal?.throwIfAborted();
  const reference = screen.reference;
  if (!reference) throw new Error(`Screen ${screen.name} needs a reference.`);
  if (reference.figma) return figma(reference.figma, { signal });
  const image = reference.file
    ? await readFile(resolve(baseDir, reference.file))
    : reference.url
      ? await capture({ url: reference.url, width: screen.width, height: screen.height,
        readySelector: reference.readySelector, startSelector: reference.startSelector, actions: reference.actions, signal, render })
      : null;
  signal?.throwIfAborted();
  if (!image) throw new Error(`Screen ${screen.name} needs a Figma, file or URL reference.`);
  const document = screen.designFile
    ? JSON.parse(await readFile(resolve(baseDir, screen.designFile), 'utf8'))
    : screen.document;
  return { image, document };
}

/** Compare a proposed application with its references and evaluate CSS previews. */
export async function runRehearsal(config, options = {}) {
  options.signal?.throwIfAborted();
  validateConfig(config);
  const session = options.capture ? null : createCaptureSession();
  try {
    return await runWithCapture(config, { ...options, capture: options.capture ?? session.capturePage });
  } catch (error) {
    options.signal?.throwIfAborted();
    throw error;
  } finally {
    try {
      if (session) await session.close();
    } catch (error) {
      if (!options.signal?.aborted) throw error;
    }
    options.signal?.throwIfAborted();
  }
}

async function runWithCapture(config, {
  capture,
  compare = compareImages,
  figma = getFigmaReference,
  loadReference = loadScreenReference,
  baseDir = process.cwd(),
  repair = true,
  signal,
} = {}) {
  const maxIncrease = config.maxIncrease ?? 0;

  const references = [];
  for (const screen of config.screens) {
    signal?.throwIfAborted();
    references.push(await loadReference(screen, { capture, figma, baseDir, signal, render: screenRenderOptions(config, screen) }));
    signal?.throwIfAborted();
  }
  async function evaluate(css, inspect = false) {
    const results = [];
    for (const [index, screen] of config.screens.entries()) {
      signal?.throwIfAborted();
      const styleChecks = inspect && references[index].document && screen.mappings?.length
        ? buildStyleChecks(references[index].document, screen.mappings) : undefined;
      let styleDiagnostics;
      const actual = await capture({
        url: screen.url, width: screen.width, height: screen.height, css,
        readySelector: screen.readySelector, startSelector: screen.startSelector, actions: screen.actions,
        styleChecks, onStyles: diagnostics => { styleDiagnostics = diagnostics; }, signal, render: screenRenderOptions(config, screen),
      });
      signal?.throwIfAborted();
      const { ratio, differentPixels, diff, regions, regionCount, ignoredPixels, comparedPixels } = compare(
        references[index].image, actual, { ...config.comparison, ignoreRegions: screen.ignoreRegions },
      );
      results.push({ name: screen.name, ratio, differentPixels, regions, regionCount, ignoredPixels, comparedPixels,
        ignoreRegions: screen.ignoreRegions, styleDiagnostics, render: screenRenderOptions(config, screen),
        actual, diff, reference: references[index].image });
    }
    return results;
  }

  const baseline = await evaluate(undefined, true);
  const attempts = [];
  let accepted = null;
  if (repair && baseline.some(result => result.ratio > 0)) {
    const candidates = [...(config.candidates ?? [])];
    const mappedStyles = config.screens.map((screen, index) => {
      if (baseline[index].ratio <= 0) return '';
      const diagnostics = baseline[index].styleDiagnostics;
      const mappings = (screen.mappings ?? []).map((mapping, mappingIndex) => {
        const diagnostic = diagnostics?.[mappingIndex];
        if (!diagnostic) return mapping;
        if (diagnostic.error) return null;
        const properties = mapping.properties.filter((_property, propertyIndex) =>
          !diagnostic.properties[propertyIndex]?.matches);
        return properties.length ? { ...mapping, properties } : null;
      }).filter(Boolean);
      return stylesFor(references[index].document, mappings);
    }).filter(Boolean).join('\n\n');
    if (mappedStyles) candidates.push({ name: 'design-mapped', css: mappedStyles });
    for (const candidate of candidates) {
      if (!candidate.name || typeof candidate.css !== 'string' || !candidate.css.trim()) {
        throw new Error('Each candidate needs a name and CSS.');
      }
      let screens;
      try {
        screens = await evaluate(candidate.css);
      } catch (error) {
        signal?.throwIfAborted();
        attempts.push({
          ...candidate, screens: [], accepted: false,
          error: String(error?.message ?? error).slice(0, 1200),
          decision: { reason: 'preview-failed', improvements: [], regressions: [], maxIncrease },
        });
        continue;
      }
      const regressions = screens.filter((result, index) => result.ratio > baseline[index].ratio + maxIncrease)
        .map(result => result.name);
      const improvements = screens.filter((result, index) => result.ratio < baseline[index].ratio)
        .map(result => result.name);
      const reason = regressions.length ? 'regression' : improvements.length ? 'improved' : 'no-improvement';
      const decision = { reason, improvements, regressions, maxIncrease };
      const attempt = { ...candidate, screens, decision, accepted: reason === 'improved' };
      attempts.push(attempt);
      if (attempt.accepted) {
        accepted = attempt;
        break;
      }
    }
  }
  return {
    baseline, attempts, accepted,
    references: references.map(({ version, cached }, index) => ({
      screen: config.screens[index].name, version, cached,
    })),
  };
}
