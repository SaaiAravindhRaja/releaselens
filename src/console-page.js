/** Render the ReleaseLens split visual-comparison workbench. */
export function renderConsolePage({ watchEnabled = false } = {}) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ReleaseLens</title>
<link rel="stylesheet" href="/console/assets/console.css">
<script src="/console/assets/console-client.js" defer></script>
</head><body>
<header class="topbar">
  <div class="topbar-left">
    <a class="brand" href="/console" aria-label="ReleaseLens home">
      <svg class="brand-mark" viewBox="0 0 28 28" fill="none" aria-hidden="true"><rect width="28" height="28" rx="7" fill="currentColor"/><rect x="7" y="7.5" width="9" height="13" rx="1.5" fill="#fff"/><rect x="13.5" y="7.5" width="7.5" height="13" rx="1.5" stroke="#bfdbfe" stroke-width="1.5"/><path d="M14 5v18" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/></svg>
      <span>ReleaseLens</span>
    </a>
    <nav class="screen-strip" id="screen-strip" aria-label="Screens"></nav>
  </div>
  <div class="topbar-right">
    <div class="service" id="service" role="status" data-state="loading"><i aria-hidden="true"></i><span id="service-text">Connecting</span></div>
    ${watchEnabled ? '<a class="nav-link" href="#watch">History</a>' : ''}
    <button type="button" class="ghost-btn" id="demo-reset" hidden>Reset</button>
    <button type="button" class="ghost-btn" id="cancel-check" hidden>Cancel</button>
    <span class="check-clock" id="check-clock" aria-live="off" hidden><i aria-hidden="true"></i><span id="check-elapsed">0:00</span></span>
    <button type="button" class="primary" id="run"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 4 10 6-10 6V4Z" fill="currentColor"/></svg>Check now</button>
  </div>
</header>
<main id="review">
  <h1 class="sr-only">ReleaseLens visual comparison workbench</h1>
  <section class="workbench" id="bench" data-loading="true" aria-label="Visual comparison workbench">
    <div class="stage-pane">
      <div class="stage-top">
        <div class="view-tabs" role="group" aria-label="Capture view">
          <button type="button" data-view="compare" aria-pressed="false">Compare</button>
          <button type="button" data-view="swipe" aria-pressed="true">Swipe</button>
          <button type="button" data-view="actual" aria-pressed="false">Before</button>
          <button type="button" data-view="reference" aria-pressed="false">Reference</button>
          <button type="button" data-view="candidate" aria-pressed="false" hidden>Preview</button>
          <button type="button" data-view="difference" aria-pressed="false">Diff</button>
        </div>
        <div class="stage-meta">
          <span id="source-label">Loading</span>
          <span class="meta-sep" aria-hidden="true">·</span>
          <span id="proof-coordinates">–</span>
          <output id="trace-readout" hidden></output>
        </div>
      </div>
      <div class="stage" id="stage" data-view="actual" data-overlay="true">
        <div class="proof-layout" id="proof-layout" hidden>
          <div class="paired-captures" id="paired-captures">
            <figure class="paired-figure">
              <figcaption><i class="key-ref" aria-hidden="true">A</i>Reference</figcaption>
              <div class="paired-crop"><img id="paired-reference" alt="Reference capture"><span class="scanline-guide" aria-hidden="true"></span></div>
            </figure>
            <div class="scanline-spine" id="scanline-spine">
              <span class="scanline-label">Row</span>
              <div class="scanline-plot">
                <canvas id="scanline-density" width="48" height="512" aria-hidden="true"></canvas>
                <input id="scanline-control" type="range" min="0" max="100" value="50" aria-label="Trace a row across both images" disabled>
              </div>
            </div>
            <figure class="paired-figure">
              <figcaption><i class="key-build" aria-hidden="true">B</i><span id="paired-label">Live build</span></figcaption>
              <div class="paired-crop"><img id="paired-build" alt="Build capture"><canvas id="paired-ink" aria-hidden="true" hidden></canvas><span class="scanline-guide" aria-hidden="true"></span></div>
            </figure>
          </div>
        </div>
        <div class="stage-scroll" id="stage-scroll">
          <div class="stage-bed" id="stage-bed">
            <div class="capture-frame" id="capture-frame">
              <div class="stage-ruler" id="stage-ruler" aria-hidden="true"><span></span><span></span><span></span></div>
              <span class="swipe-pill swipe-pill-left" aria-hidden="true">Reference</span>
              <span class="swipe-pill swipe-pill-right" id="swipe-target-label" aria-hidden="true">Live build</span>
              <div class="capture-pixels" id="capture-pixels">
                <img id="capture-image" alt="Screen capture">
                <img id="reference-overlay" alt="" aria-hidden="true">
                <canvas id="capture-ink" aria-hidden="true" hidden></canvas>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="stage-rail">
        <div class="fit-tabs" role="group" aria-label="Capture framing">
          <button type="button" data-fit="focus" aria-pressed="false">Focus</button>
          <button type="button" data-fit="full" aria-pressed="true">Full</button>
        </div>
        <span class="rail-sep" aria-hidden="true"></span>
        <button type="button" class="rail-btn ink-toggle" id="ink-toggle" aria-pressed="false"><i aria-hidden="true"></i>Ink</button>
        <button type="button" class="rail-btn" id="region-toggle" aria-pressed="false"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 7.5V3h4.5m5 0H17v4.5m0 5V17h-4.5m-5 0H3v-4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>Regions</button>
        <button type="button" class="rail-btn" id="magnifier-toggle" aria-pressed="false" aria-describedby="magnifier-help" title="Available in Compare view"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5" stroke="currentColor" stroke-width="1.6"/><path d="m12.5 12.5 4.2 4.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>Magnifier</button>
        <div class="reveal-tools" id="reveal-tools">
          <span class="rail-sep" aria-hidden="true"></span>
          <input id="reveal" type="range" min="0" max="100" value="50" aria-label="Split position">
          <output id="reveal-value" for="reveal">50%</output>
          <button type="button" class="rail-btn" id="play-reveal">Play</button>
        </div>
        <div class="rail-end">
          <label class="zoom"><span class="sr-only">Zoom</span><select id="zoom"><option value="1">Fit</option><option value="1.5">150%</option><option value="2">200%</option></select></label>
          <button type="button" class="rail-btn" id="present" aria-pressed="false" hidden><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 7.5V3h4.5M12.5 3H17v4.5M17 12.5V17h-4.5M7.5 17H3v-4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>Fullscreen</button>
        </div>
      </div>
      <p class="sr-only" id="magnifier-help" hidden>Move over either capture to magnify both. Use arrow keys to move the lens and Escape to close.</p>
    </div>
    <aside class="inspector-dock" aria-label="Diff summary, CSS patch, and candidates">
      <div class="dock-head">
        <div class="verdict-block">
          <div class="verdict-line">
            <strong id="readout">–</strong>
            <span class="verdict-unit" id="readout-label">diff</span>
            <span class="verdict-delta" id="readout-delta" hidden></span>
          </div>
        </div>
        <div id="patch-actions"></div>
      </div>
      <div id="application" class="dock-application" hidden></div>
      <section class="dock-section" id="patch-section" aria-labelledby="patch-title" hidden>
        <div class="dock-sec-head"><h2 id="patch-title">CSS changes</h2><span id="patch-meta"></span></div>
        <div id="css-diff"></div>
      </section>
      <section class="dock-section" id="decisions-section" aria-labelledby="decisions-title">
        <div class="dock-sec-head"><h2 id="decisions-title">Candidates</h2><a id="report-link" hidden>Full report</a></div>
        <div id="decisions" aria-live="polite"></div>
      </section>
      <section class="dock-section dock-maps" aria-label="Screen map and pixel density">
        <figure class="mini-map">
          <figcaption>Screen map</figcaption>
          <div class="context-well" id="context-well"><button type="button" class="context-sheet" id="context-sheet" aria-label="Inspect screen location. Use arrow keys to move the detail region.">
            <img id="context-image" alt="Full screen context">
            <span id="context-region" aria-hidden="true"></span>
          </button></div>
        </figure>
        <figure class="mini-map" id="density-figure">
          <figcaption>Pixel density</figcaption>
          <button type="button" class="density-well" id="density-pick" aria-label="Inspect difference location. Use arrow keys to move the detail region.">
            <canvas id="density-map" width="384" height="224" role="img" aria-label="Relative density of changed pixels"></canvas>
          </button>
        </figure>
        <div class="region-list" id="regions-wrap" hidden><h3 id="regions-title">Regions</h3><div id="regions"></div></div>
      </section>
    </aside>
  </section>
  ${watchEnabled ? `<section class="watch-section" id="watch" aria-labelledby="watch-title">
    <div class="watch-head">
      <div><h2 id="watch-title">History</h2><p id="heartbeat" role="status">Checking status</p></div>
      <div class="watch-head-actions"><div id="watch-summary"></div><button class="ghost-btn" id="refresh" type="button">Refresh</button></div>
    </div>
    <div class="history-card">
      <div id="history" aria-live="polite"></div>
    </div>
  </section>` : ''}
  <p class="notice" id="notice" role="alert" hidden></p>
  <noscript><p>Enable JavaScript to inspect captures and run a check.</p></noscript>
</main>
</body></html>`;
}
