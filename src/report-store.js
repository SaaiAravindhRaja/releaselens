import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { summarizeRehearsal } from './report.js';
import { comparisonView } from './comparison-view.js';

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    .slice(0, 80).replace(/-$/, '') || 'screen';
}

export function reportScreenPrefix(index, name) {
  return `${index + 1}-${slug(name)}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function percent(ratio) {
  return `${(ratio * 100).toFixed(3)}%`;
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function imageFigure(label, image, overlay = '', screenName = '') {
  const picture = `<img alt="${escapeHtml(label)}" src="data:image/png;base64,${Buffer.from(image).toString('base64')}">`;
  return `<figure data-screen="${escapeHtml(screenName)}"><figcaption>${escapeHtml(label)}</figcaption><span class="image-content${overlay ? ' annotated' : ''}">${picture}${overlay}</span></figure>`;
}

function regionDetails(screen) {
  const changed = Array.isArray(screen.regions) ? screen.regions : [];
  const ignored = Array.isArray(screen.ignoreRegions) ? screen.ignoreRegions : [];
  if (!changed.length && !ignored.length) return { overlay: '', list: '' };
  const image = Buffer.from(screen.diff);
  if (image.length < 24 || !image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { overlay: '', list: '' };
  }
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  const validBounds = region => region &&
    ['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(region[key])) &&
    region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0 &&
    region.x + region.width <= width && region.y + region.height <= height;
  const regions = changed.filter(region => validBounds(region) && Number.isSafeInteger(region.pixels) && region.pixels > 0);
  const masks = ignored.filter(validBounds);
  if (!regions.length && !masks.length) return { overlay: '', list: '' };
  function box(region, label, className) {
    const { x, y, width: w, height: h } = region;
    return `<span class="${className}" style="left:${x / width * 100}%;top:${y / height * 100}%;width:${w / width * 100}%;height:${h / height * 100}%"><span>${label}</span></span>`;
  }
  const boxes = masks.map((region, index) => box(region, `I${index + 1}`, 'ignored-box')).join('') +
    regions.map((region, index) => box(region, index + 1, 'region-box')).join('');
  const rows = regions.map(({ x, y, width: w, height: h, pixels }, index) =>
    `<tr><th scope="row">${index + 1}</th><td>${x}, ${y}</td><td>${w} × ${h}</td><td>${pixels}</td></tr>`,
  ).join('');
  const count = Number.isSafeInteger(screen.regionCount) && screen.regionCount >= regions.length
    ? screen.regionCount : regions.length;
  const changedList = regions.length ? `<h4>Difference regions</h4><p>Showing ${regions.length} of ${count} regions. Coordinates are in pixels from the top left.</p>
<table><thead><tr><th scope="col">Region</th><th scope="col">X, Y</th><th scope="col">Width × height</th><th scope="col">Pixels</th></tr></thead><tbody>${rows}</tbody></table>` : '';
  const maskRows = masks.map(({ x, y, width: w, height: h }, index) =>
    `<tr><th scope="row">I${index + 1}</th><td>${x}, ${y}</td><td>${w} × ${h}</td></tr>`,
  ).join('');
  const pixelCounts = ['ignoredPixels', 'comparedPixels'].filter(key =>
    Number.isSafeInteger(screen[key]) && screen[key] >= 0,
  ).map(key => `${screen[key]} ${key === 'ignoredPixels' ? 'ignored' : 'compared'} pixel${screen[key] === 1 ? '' : 's'}`).join(' · ');
  const ignoredList = masks.length ? `<h4>Ignored regions</h4><p>${plural(masks.length, 'region')}${pixelCounts ? ` · ${pixelCounts}` : ''}. Dashed gray boxes are excluded from comparison. Coordinates are in pixels from the top left.</p>
<table><thead><tr><th scope="col">Region</th><th scope="col">X, Y</th><th scope="col">Width × height</th></tr></thead><tbody>${maskRows}</tbody></table>` : '';
  return {
    overlay: `<span class="region-overlay" aria-hidden="true">${boxes}</span>`,
    list: `<div class="regions">${changedList}${ignoredList}</div>`,
  };
}

function styleDiagnostics(screen) {
  if (!Array.isArray(screen.styleDiagnostics) || !screen.styleDiagnostics.length) return '';
  const checks = screen.styleDiagnostics.map(check => {
    const properties = (check.properties ?? []).map(property => {
      const expected = `<code>${escapeHtml(property.expected)}</code>`;
      const normalized = property.normalizedExpected != null && property.normalizedExpected !== property.expected
        ? `<br>Computed: <code>${escapeHtml(property.normalizedExpected)}</code>` : '';
      const actual = Array.isArray(property.actualValues) && property.actualValues.length
        ? property.actualValues.map(value => `<code>${escapeHtml(value === '' ? '(empty)' : value)}</code>`).join(', ')
        : 'No values';
      const status = check.error || property.normalizedExpected === null ? 'Unavailable' : property.matches ? 'Match' : 'Mismatch';
      return `<tr><th scope="row">${escapeHtml(property.name)}</th><td>${expected}${normalized}</td><td>${actual}</td><td>${status}</td></tr>`;
    }).join('');
    return `<div class="style-check"><h5><code>${escapeHtml(check.selector)}</code></h5>
<p>Design node <code>${escapeHtml(check.nodeId)}</code> · ${escapeHtml(check.matchCount)} matched elements</p>
${check.error ? `<p class="candidate-error">${escapeHtml(check.error)}</p>` : ''}
${properties ? `<table><thead><tr><th scope="col">Property</th><th scope="col">Expected</th><th scope="col">Actual values</th><th scope="col">Status</th></tr></thead><tbody>${properties}</tbody></table>` : ''}</div>`;
  }).join('');
  return `<div class="style-diagnostics"><h4>Baseline style diagnostics</h4>${checks}</div>`;
}

function screenSection(screen, baseline) {
  const change = baseline ? (screen.ratio - baseline.ratio) * 100 : null;
  const delta = change === null ? '' : ` · ${change > 0 ? '+' : ''}${change.toFixed(3)} percentage points from baseline`;
  const regions = regionDetails(screen);
  const width = Number.isFinite(screen.ratio) ? Math.max(0, Math.min(100, screen.ratio * 100)) : 0;
  const unchanged = screen.ratio === 0 && (!baseline || baseline.ratio === 0);
  return `<article class="screen" data-unchanged="${unchanged}"><div class="screen-heading"><h3>${escapeHtml(screen.name)}</h3>
<p class="screen-metric">${percent(screen.ratio)} different · ${escapeHtml(screen.differentPixels)} pixels${delta}</p></div>
<div class="difference-track" aria-hidden="true"><span style="width:${width}%"></span></div>
<div class="images">${imageFigure('Reference', screen.reference, '', screen.name)}${imageFigure('Actual', screen.actual, '', screen.name)}${imageFigure('Difference', screen.diff, regions.overlay, screen.name)}</div>${regions.list}${baseline ? '' : styleDiagnostics(screen)}</article>`;
}

function decisionDetails(decision) {
  if (!decision) return '';
  const reasons = {
    improved: 'Accepted because at least one screen improved and no screen exceeded the allowed increase.',
    regression: 'Rejected because at least one screen exceeded the allowed increase from baseline.',
    'no-improvement': 'Rejected because no screen improved from baseline.',
    'preview-failed': 'Rejected because the preview could not be evaluated.',
  };
  const reason = Object.hasOwn(reasons, decision.reason) ? reasons[decision.reason] : '';
  const tolerance = Number.isFinite(decision.maxIncrease) && decision.maxIncrease >= 0
    ? `<p>Allowed increase from baseline per screen · ${Number((decision.maxIncrease * 100).toPrecision(8))} percentage points</p>` : '';
  function names(label, values) {
    return Array.isArray(values) && values.length
      ? `<p>${label}</p><ul>${values.map(value => `<li>${escapeHtml(value)}</li>`).join('')}</ul>` : '';
  }
  return `<div class="decision"><h3>Decision</h3>${reason ? `<p>${reason}</p>` : ''}${tolerance}
${names('Improved screens', decision.improvements)}${names('Screens exceeding tolerance', decision.regressions)}</div>`;
}

function renderReport(result) {
  const references = (result.references ?? []).map(reference => {
    const details = [
      reference.version != null ? `Version ${reference.version}` : '',
      reference.cached != null ? (reference.cached ? 'Cached' : 'Not cached') : '',
    ].filter(Boolean).join(' · ');
    return details ? `<li>${escapeHtml(reference.screen)} · ${escapeHtml(details)}</li>` : '';
  }).filter(Boolean).join('');
  const baselineByName = new Map(result.baseline.map(screen => [screen.name, screen]));
  const attempts = result.attempts.map((attempt, index) => `<section id="candidate-${index + 1}" class="report-section" ${attempt.screens.length && attempt.screens.every(screen => screen.ratio === 0 && baselineByName.get(screen.name)?.ratio === 0) ? 'data-all-unchanged="true"' : ''}>
<h2>Candidate ${index + 1} · ${escapeHtml(attempt.name)}</h2>
<p class="status" data-outcome="${attempt.accepted ? 'accepted' : 'rejected'}">${attempt.accepted ? 'Accepted' : 'Rejected'}</p>
${decisionDetails(attempt.decision)}
${attempt.error != null ? `<p class="candidate-error">${escapeHtml(attempt.error)}</p>` : ''}
${attempt.screens.map(screen => screenSection(screen, baselineByName.get(screen.name))).join('\n')}
<p class="filter-empty">All screens in this section matched.</p>
<h3>Preview CSS</h3><pre><code>${escapeHtml(attempt.css)}</code></pre></section>`).join('\n');
  const navigation = result.attempts.map((attempt, index) =>
    `<a href="#candidate-${index + 1}">Candidate ${index + 1}<span class="nav-name"> · ${escapeHtml(attempt.name)}</span></a>`,
  ).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ReleaseLens rehearsal report</title>
<style>
:root{
  color-scheme:light;
  --canvas:#f3f6fa;--paper:#fff;--ink:#202a36;--muted:#526171;
  --line:#d8dfe8;--accent:#2453ed;--accent-dark:#1942c5;--wash:#edf2ff;
  --danger:#c83f24;--danger-wash:#fff1ed;--shadow:0 16px 44px rgba(32,42,54,.16);
}
*{box-sizing:border-box}
html{scroll-padding-top:20px;scroll-behavior:smooth}
body{margin:0;background:var(--canvas);color:var(--ink);font:16px/1.5 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{width:min(100%,1440px);margin:auto;padding:clamp(16px,3vw,44px)}
h1,h2,h3,h4,h5,p{margin:0}
h1,h2,h3{line-height:1.18;letter-spacing:-.035em;font-weight:680}
h1{font-size:clamp(2rem,3.8vw,3.5rem);overflow-wrap:anywhere}
h2{font-size:clamp(1.5rem,2.5vw,2.15rem);overflow-wrap:anywhere}
h3{font-size:clamp(1.15rem,2vw,1.5rem);font-weight:650;overflow-wrap:anywhere}
p{margin:0 0 10px}
a{color:var(--accent-dark)}
.report-header,.report-section{background:var(--paper);border:1px solid var(--line)}
.report-header{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:0 24px;padding:clamp(22px,3vw,38px);border-top:4px solid var(--accent)}
.brand{grid-column:1/-1;display:flex;align-items:center;gap:8px;font-size:1rem;font-weight:720;letter-spacing:-.035em;margin-bottom:20px}
.brand svg{width:26px;height:26px;color:var(--accent)}
.report-result{font-size:1.05rem;color:var(--muted);margin:10px 0 20px;overflow-wrap:anywhere}
.report-stats{display:flex;gap:0;flex-wrap:wrap;margin:0 0 20px}
.report-stats>div{display:grid;gap:5px;min-width:110px;border-left:1px solid var(--line);padding:1px 18px}
.report-stats strong{font-size:1.65rem;font-variant-numeric:tabular-nums;line-height:1;color:var(--ink)}
.report-stats span,.inspect-hint{color:var(--muted);font-size:.88rem}
.inspect-hint,.report-references{grid-column:1/-1}
.inspect-hint{margin-top:0;margin-bottom:0}
.report-header h3{font-size:1rem;margin-top:20px}
.report-header ul{margin:5px 0 0;padding-left:20px;color:var(--muted)}
.report-nav{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin:16px 0;background:var(--paper);border:1px solid var(--line);padding:6px}
.report-nav a{
  display:inline-block;padding:8px 12px;border-bottom:2px solid transparent;
  background:var(--paper);font-size:.9rem;font-weight:600;text-decoration:none;overflow-wrap:anywhere;max-width:100%;
}
.report-nav a:hover,.report-nav a:focus-visible{background:var(--wash);border-color:var(--accent)}
.report-filter{font:inherit;font-size:.9rem;font-weight:650;padding:7px 13px;border:1px solid var(--line);border-radius:4px;background:var(--paper);color:var(--accent-dark);cursor:pointer;margin-left:auto}
.report-filter[aria-pressed="true"]{background:var(--accent-dark);border-color:var(--accent-dark);color:white}
.hide-matches .screen[data-unchanged="true"]{display:none}
.filter-empty{display:none;color:var(--muted);font-size:.9rem;margin:12px 0 0}
.hide-matches [data-all-unchanged="true"] .filter-empty{display:block}
.report-section{padding:clamp(18px,3vw,36px);margin-bottom:20px;scroll-margin-top:16px}
.status{display:inline-flex;align-items:center;gap:7px;margin:10px 0 4px;padding:2px 0;font-size:.88rem;font-weight:700}
.status::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.status[data-outcome="accepted"]{color:var(--accent-dark)}
.status[data-outcome="rejected"]{color:var(--danger)}
.screen{border-top:1px solid var(--line);padding:22px 0;margin-top:18px}
.screen-heading{display:flex;align-items:baseline;justify-content:space-between;gap:8px 20px;flex-wrap:wrap}
.screen-metric{font-size:.88rem;color:var(--muted);font-variant-numeric:tabular-nums;margin:0}
.difference-track{height:3px;margin:12px 0 18px;background:var(--line);overflow:hidden}
.difference-track span{display:block;height:100%;background:var(--danger)}
.images{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
figure{margin:0;min-width:0}
figcaption{font-size:.88rem;font-weight:650;color:var(--muted);margin:0 0 7px}
.images figure:nth-child(3) figcaption{color:var(--danger)}
img{display:block;width:100%;height:auto;background:#fff}
.image-content{display:block;position:relative;overflow:hidden}
.images .image-content{border:1px solid var(--line);background:#fff}
.region-overlay{position:absolute;inset:0;pointer-events:none}
.image-open{
  display:block;width:100%;padding:0;border:0;background:none;
  cursor:zoom-in;text-align:left;transition:transform .18s ease,box-shadow .18s ease;
}
.image-open:hover{transform:translateY(-2px);box-shadow:0 8px 20px rgba(23,44,41,.14)}
button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.inspector{
  width:min(96vw,1500px);max-width:96vw;max-height:94vh;padding:clamp(14px,2vw,26px);
  border:1px solid var(--line);border-radius:8px;color:var(--ink);background:var(--paper);box-shadow:var(--shadow);
}
.inspector[open]{animation:open-inspector .2s ease-out}
.inspector::backdrop{background:rgba(32,42,54,.66)}
.inspector-head,.inspector-nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.inspector-head{justify-content:space-between}
.inspector h2{font-size:1.2rem;overflow-wrap:anywhere}
.inspector button{
  font:inherit;font-size:.9rem;font-weight:600;padding:7px 13px;border:1px solid var(--line);
  border-radius:4px;background:var(--paper);color:var(--ink);cursor:pointer;transition:background .15s ease;
}
.inspector button:hover:not(:disabled){background:var(--wash)}
.inspector button[aria-pressed="true"]{background:var(--accent-dark);border-color:var(--accent-dark);color:white}
.inspector button:disabled{opacity:.45;cursor:default}
.inspection-image{
  overflow:auto;max-height:70vh;margin:14px 0;padding:8px;border:1px solid var(--line);
  background:var(--canvas);
}
.inspection-image .image-content{display:inline-block;width:max-content;vertical-align:top}
.inspection-image img{width:auto;max-width:none;height:auto}
.inspection-image.fit .image-content{display:block;width:100%}
.inspection-image.fit img{width:100%}
.inspection-image .image-content{animation:show-image .16s ease-out}
.inspection-count{color:var(--muted);font-size:.9rem;font-variant-numeric:tabular-nums}
.region-box{position:absolute;border:2px solid var(--danger);box-shadow:0 0 0 1px white}
.region-box span{position:absolute;top:0;left:0;background:var(--danger);color:white;font:bold 12px/1.4 system-ui;padding:0 3px}
.ignored-box{position:absolute;border:2px dashed #535b66;box-shadow:0 0 0 1px white}
.ignored-box span{position:absolute;bottom:0;right:0;background:#535b66;color:white;font:bold 12px/1.4 system-ui;padding:0 3px}
.regions,.style-diagnostics{margin-top:18px;overflow-x:auto}
.regions h4,.style-diagnostics h4,.style-check h5{margin:0 0 6px}
table{border-collapse:collapse;font-size:.9rem}
th,td{text-align:left;padding:7px 14px 7px 0;border-bottom:1px solid var(--line)}
th{font-weight:650}
.style-check{margin:12px 0;overflow-wrap:anywhere}
.decision{margin:14px 0 18px;padding:14px 16px;background:var(--canvas);border-left:3px solid var(--accent);overflow-wrap:anywhere}
.decision h3{font-size:1rem;margin-bottom:6px}
.decision ul{margin:0 0 10px}
.candidate-error{color:var(--danger);overflow-wrap:anywhere}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--ink);color:var(--paper);padding:16px;border-radius:4px}
code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.9em}
li{overflow-wrap:anywhere}
@keyframes open-inspector{from{opacity:0;transform:translateY(8px) scale(.99)}to{opacity:1;transform:translateY(0) scale(1)}}
@keyframes show-image{from{opacity:.65}to{opacity:1}}
@media(max-width:720px){.report-header{grid-template-columns:1fr}.report-stats>div{min-width:0;padding:1px 12px}.images{grid-template-columns:1fr}.nav-name{display:none}.report-filter{margin-left:0}.report-section{padding:16px}}
@media(prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.01ms!important;transition-duration:.01ms!important;scroll-behavior:auto!important}
}
${comparisonView.styles}
</style></head><body><main>
<header class="report-header">
<div class="brand"><svg viewBox="0 0 40 40" fill="none" aria-hidden="true"><path d="M4 13V4h9M27 4h9v9M36 27v9h-9M13 36H4v-9" stroke="currentColor" stroke-width="2"/><path d="M11 14h15v15H11z" fill="currentColor"/><path d="M17 9h14v14" stroke="currentColor" stroke-width="2"/></svg><span>ReleaseLens</span></div>
<div class="report-intro"><h1>ReleaseLens rehearsal report</h1>
<p class="report-result">${result.accepted ? `Accepted candidate · ${escapeHtml(result.accepted.name)}` : result.attempts.length ? 'No candidate accepted' : 'Comparison only'}</p></div>
<div class="report-stats"><div><strong>${result.baseline.length}</strong><span>Baseline screens</span></div><div><strong>${result.attempts.length}</strong><span>Candidate previews</span></div></div>
<p class="inspect-hint" hidden>Select a screenshot to inspect it at full size.</p>
${references ? `<div class="report-references"><h3>Reference details</h3><ul>${references}</ul></div>` : ''}</header>
<nav class="report-nav" aria-label="Report sections"><a href="#baseline">Baseline</a>${navigation}<button type="button" class="report-filter" aria-pressed="false" hidden>Hide unchanged screens</button></nav>
<section id="baseline" class="report-section" ${result.baseline.every(screen => screen.ratio === 0) ? 'data-all-unchanged="true"' : ''}><h2>Baseline</h2>${result.baseline.map(screen => screenSection(screen)).join('\n')}<p class="filter-empty">All screens in this section matched.</p></section>
${attempts}</main>
<dialog class="inspector" aria-labelledby="inspection-title">
<div class="inspector-head"><h2 id="inspection-title" aria-live="polite"></h2><button type="button" class="inspection-close">Close</button></div>
<div class="inspection-image"></div>
<div class="inspector-nav"><button type="button" class="inspection-prev">Previous</button><span class="inspection-count" aria-live="polite"></span><button type="button" class="inspection-next">Next</button><button type="button" class="inspection-fit" aria-pressed="false">Fit to width</button></div>
</dialog>
${comparisonView.markup}
<script id="report-inspector">
(() => {
  const filter = document.querySelector('.report-filter');
  if (filter && document.querySelector('.screen[data-unchanged="true"]')) {
    filter.hidden = false;
    filter.addEventListener('click', () => {
      const hidden = document.body.classList.toggle('hide-matches');
      filter.setAttribute('aria-pressed', String(hidden));
    });
  }
  const dialog = document.querySelector('.inspector');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  const title = dialog.querySelector('h2');
  const picture = dialog.querySelector('.inspection-image');
  const count = dialog.querySelector('.inspection-count');
  const previous = dialog.querySelector('.inspection-prev');
  const next = dialog.querySelector('.inspection-next');
  const fit = dialog.querySelector('.inspection-fit');
  let active = [], index = 0, trigger;
  function show() {
    const item = active[index];
    title.textContent = (item.stage ? item.stage + ' / ' : '') + item.screen + ' · ' + item.label;
    picture.replaceChildren(item.content.cloneNode(true));
    picture.scrollTop = 0;
    picture.scrollLeft = 0;
    const image = item.content.querySelector('img');
    if (image && image.naturalWidth) picture.firstElementChild.style.maxWidth = image.naturalWidth + 'px';
    count.textContent = (index + 1) + ' of ' + active.length;
    previous.disabled = index === 0;
    next.disabled = index === active.length - 1;
  }
  function move(step) {
    const target = index + step;
    if (target < 0 || target >= active.length) return;
    index = target;
    show();
  }
  document.querySelectorAll('.images').forEach(group => {
    const section = group.closest('.report-section');
    const stage = section && section.id !== 'baseline' ? section.querySelector('h2').textContent : '';
    const items = Array.from(group.querySelectorAll('figure'), figure => {
      const content = figure.querySelector('.image-content');
      const label = figure.querySelector('figcaption').textContent;
      const screen = figure.dataset.screen;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'image-open';
      button.setAttribute('aria-label', 'View ' + label + ' for ' + screen + (stage ? ' in ' + stage : '') + ' full size');
      content.replaceWith(button);
      button.append(content);
      return { content, label, screen, stage, button };
    });
    items.forEach((item, position) => item.button.addEventListener('click', () => {
      active = items;
      index = position;
      trigger = item.button;
      show();
      dialog.showModal();
      dialog.querySelector('.inspection-close').focus();
    }));
  });
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  fit.addEventListener('click', () => {
    const fitted = picture.classList.toggle('fit');
    fit.setAttribute('aria-pressed', String(fitted));
  });
  dialog.querySelector('.inspection-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      move(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  dialog.addEventListener('close', () => {
    picture.replaceChildren();
    picture.classList.remove('fit');
    fit.setAttribute('aria-pressed', 'false');
    if (trigger) trigger.focus();
  });
  document.querySelector('.inspect-hint').hidden = false;
})();
</script>
${comparisonView.script}
</body></html>\n`;
}

/** Save a rehearsal in a new directory and return its absolute path. */
export async function saveRehearsalReport(result, output) {
  const directory = resolve(output);
  await mkdir(dirname(directory), { recursive: true });
  await mkdir(directory);

  async function saveScreens(folder, screens) {
    await mkdir(folder);
    for (const [index, screen] of screens.entries()) {
      const prefix = resolve(folder, reportScreenPrefix(index, screen.name));
      await Promise.all([
        writeFile(`${prefix}-reference.png`, screen.reference),
        writeFile(`${prefix}-actual.png`, screen.actual),
        writeFile(`${prefix}-diff.png`, screen.diff),
      ]);
    }
  }

  await saveScreens(resolve(directory, 'baseline'), result.baseline);
  for (const [index, attempt] of result.attempts.entries()) {
    const folder = resolve(directory, `attempt-${index + 1}-${slug(attempt.name)}`);
    await saveScreens(folder, attempt.screens);
    await writeFile(resolve(folder, 'preview.css'), attempt.css);
  }
  if (result.accepted) await writeFile(resolve(directory, 'repair.css'), result.accepted.css);
  await writeFile(resolve(directory, 'report.json'), JSON.stringify(summarizeRehearsal(result), null, 2) + '\n');
  await writeFile(resolve(directory, 'report.html'), renderReport(result));
  return directory;
}
