/** Render the release review bench. */
export function renderConsolePage({ watchEnabled = false } = {}) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ReleaseLens · Release review</title>
<link rel="stylesheet" href="/console/assets/console.css">
<script src="/console/assets/console-client.js" defer></script>
</head><body>
<header class="topbar">
  <a class="brand" href="/console" aria-label="ReleaseLens workspace">
    <svg class="brand-mark" viewBox="0 0 40 40" fill="none" aria-hidden="true"><path d="M3 10V3h12M25 3h12v7M37 30v7H25M15 37H3v-7" stroke="currentColor" stroke-width="2.5"/><path d="M9 15h16v16H9z" fill="currentColor"/><path d="M16 9h15v15" stroke="currentColor" stroke-width="2.5"/></svg>
    ReleaseLens
  </a>
  <nav aria-label="Workspace navigation"><a href="#review" aria-current="page">Review desk</a>${watchEnabled ? '<a href="#watch">Watch history</a>' : ''}</nav>
  <div class="service" id="service" role="status" data-state="loading"><i aria-hidden="true"></i><span id="service-text">Connecting</span></div>
</header>
<main id="review">
  <div class="page-heading">
    <div><h1>Release review</h1><p>Compare rendered screens with their references and inspect proposed fixes.</p></div>
    <figure class="heading-signal" id="heading-signal" hidden>
      <canvas id="signal-field" width="480" height="148" role="img" aria-label="Changed pixel distribution across the selected screen"></canvas>
      <figcaption>Changed pixel field <span id="signal-screen"></span></figcaption>
    </figure>
    <div class="heading-actions">
      <button type="button" class="tool-button" id="demo-reset" hidden>Reset demo</button>
      <button type="button" class="primary" id="run"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 3 11 7-11 7V3Z" fill="currentColor"/></svg>Run rehearsal</button>
      <button type="button" class="primary" id="review-fix" aria-controls="application" hidden>Review accepted fix</button>
      <button type="button" class="tool-button" id="cancel-rehearsal" hidden>Cancel rehearsal</button>
      <span class="rehearsal-clock" id="rehearsal-clock" aria-live="off" hidden><i aria-hidden="true"></i>Elapsed <span id="rehearsal-elapsed">0:00</span></span>
    </div>
  </div>
  <section class="screen-index" aria-label="Screens">
    <div class="index-title"><h2>Screens</h2><span id="screen-count">–</span></div>
    <div class="screen-strip" id="screen-strip"></div>
    <select id="screen-select" aria-label="Screen" hidden></select>
  </section>
  <section class="bench" aria-label="Screen comparison">
    <div class="capture-area">
      <div class="toolbar">
        <div class="proof-title"><h2 id="proof-title">Screen comparison</h2></div>
        <div class="view-tabs" role="group" aria-label="Capture view">
          <button type="button" data-view="compare" aria-pressed="true">Compare</button>
          <button type="button" data-view="actual" aria-pressed="false">Before</button>
          <button type="button" data-view="reference" aria-pressed="false">Reference</button>
          <button type="button" data-view="candidate" aria-pressed="false" hidden>Candidate</button>
          <button type="button" data-view="difference" aria-pressed="false">Difference</button>
        </div>
      </div>
      <div class="stage" id="stage" data-view="compare">
        <div class="proof-meta" id="proof-meta"><span>Detail view</span><span id="proof-coordinates">–</span><output id="trace-readout" hidden></output></div>
        <div class="proof-layout" id="proof-layout">
        <div class="paired-captures" id="paired-captures">
          <figure class="paired-figure"><figcaption><i class="reference-key" aria-hidden="true">A</i>Reference</figcaption><div class="paired-crop"><img id="paired-reference" alt="Reference region"><span class="scanline-guide" aria-hidden="true"></span></div></figure>
          <div class="scanline-spine" id="scanline-spine">
            <span class="scanline-label" title="Move over the trace to inspect matching image rows">Trace</span>
            <div class="scanline-plot">
              <canvas id="scanline-density" width="48" height="512" aria-hidden="true"></canvas>
              <input id="scanline-control" type="range" min="0" max="100" value="50" aria-label="Trace a row across both images" disabled>
            </div>
          </div>
          <figure class="paired-figure"><figcaption><i class="build-key" aria-hidden="true">B</i><span id="paired-label">Before</span></figcaption><div class="paired-crop"><img id="paired-build" alt="Build region"><canvas id="paired-ink" aria-hidden="true" hidden></canvas><span class="scanline-guide" aria-hidden="true"></span></div></figure>
        </div>
        </div>
        <div class="stage-scroll" id="stage-scroll">
          <div class="stage-bed" id="stage-bed">
            <div class="swipe-side swipe-reference" aria-hidden="true"><strong>Reference</strong><span>Drag the divider</span></div>
            <div class="capture-frame" id="capture-frame">
              <div class="stage-ruler" id="stage-ruler" aria-hidden="true"><span></span><span></span><span></span></div>
              <div class="capture-pixels" id="capture-pixels">
                <img id="capture-image" src="/console/assets/sample-checkout-actual.png" alt="Checkout capture">
                <img id="reference-overlay" alt="" aria-hidden="true">
                <canvas id="capture-ink" aria-hidden="true" hidden></canvas>
              </div>
              <i class="corner tl" aria-hidden="true"></i><i class="corner tr" aria-hidden="true"></i><i class="corner bl" aria-hidden="true"></i><i class="corner br" aria-hidden="true"></i>
            </div>
            <div class="swipe-side swipe-target" aria-hidden="true"><strong id="swipe-target-label">Before</strong></div>
          </div>
        </div>
      </div>
      <div class="stage-tools">
        <div class="fit-tabs" role="group" aria-label="Capture framing"><button type="button" data-fit="focus" aria-pressed="true">Focus region</button><button type="button" data-fit="full" aria-pressed="false">Full screen</button></div>
        <label class="zoom">Zoom <select id="zoom"><option value="1">Fit</option><option value="1.5">150%</option><option value="2">200%</option></select></label>
        <details class="inspection-menu" id="inspection-menu">
          <summary><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.5"/><path d="M7 3v4m6 1v4m-5 1v4" stroke="currentColor" stroke-width="2.5"/></svg>Inspection tools</summary>
          <div class="inspection-options">
        <button type="button" class="tool-button ink-toggle" id="ink-toggle" aria-pressed="false"><i aria-hidden="true"></i>Difference ink</button>
        <button type="button" class="tool-button region-toggle" id="region-toggle" aria-pressed="false"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>Region outlines</button>
        <button type="button" class="tool-button magnifier-toggle" id="magnifier-toggle" aria-pressed="false" aria-describedby="magnifier-help"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" stroke-width="1.7"/><path d="m12.5 12.5 4.5 4.5M6 8.5h5m-2.5-2.5v5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>Linked magnifier</button>
          </div>
        </details>
        <button type="button" class="tool-button overlay-toggle" id="overlay-toggle" aria-pressed="false"><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3" y="4" width="11" height="12" rx="1" stroke="currentColor" stroke-width="1.5"/><path d="M8 4h8v12H8" stroke="currentColor" stroke-width="1.5"/><path d="M10 3v14" stroke="currentColor" stroke-width="1.5"/></svg>Swipe overlay</button>
        <button type="button" class="tool-button" id="present" aria-pressed="false" hidden>Present proof</button>
      </div>
      <div class="reveal-tools" id="reveal-tools" hidden>
        <label for="reveal">Reveal reference</label><input id="reveal" type="range" min="0" max="100" value="50"><output id="reveal-value" for="reveal">50%</output>
        <button type="button" class="tool-button" id="play-reveal">Play reveal</button>
      </div>
      <p class="capture-caption" id="capture-caption">Loading the recorded comparison.</p>
      <p class="magnifier-help" id="magnifier-help" hidden>Move over either image to magnify both. Use arrow keys to move the lens and Escape to close it.</p>
      <p class="trace-help">The trace shows changed pixels by row. Move over it to follow the same row in both images.</p>
    </div>
    <aside class="inspector" aria-label="Screen inspector">
      <div class="inspector-heading"><h2>Difference details</h2><span class="source-label" id="source-label">Saved example</span></div>
      <figure class="context-figure">
          <figcaption><span class="map-key" aria-hidden="true"></span>Screen map</figcaption>
          <div class="context-well"><button type="button" class="context-sheet" id="context-sheet" aria-label="Inspect screen location. Use arrow keys to move the detail region.">
            <img id="context-image" alt="Full screen context">
            <span id="context-region" aria-hidden="true"></span>
          </button></div>
          <small id="context-label">–</small>
        </figure>
      <div class="overview" id="overview"><div class="overview-sheet" id="overview-sheet"><img id="overview-image" src="/console/assets/sample-checkout-actual.png" alt="Full screen overview"><span id="overview-region" aria-hidden="true"></span></div></div>
      <div class="readout"><span id="readout-label">Before</span><strong id="readout">–</strong><span>of pixels differ from reference</span></div>
      <figure class="density-figure" id="density-figure">
        <figcaption><strong>Pixel map</strong><span>Relative density</span></figcaption>
        <button type="button" id="density-pick" aria-label="Inspect difference location. Use arrow keys to move the detail region.">
          <canvas id="density-map" width="384" height="224" role="img" aria-label="Relative density of changed pixels across the screen"></canvas>
        </button>
      </figure>
      <div class="region-list"><h3 id="regions-title">Changed regions</h3><div id="regions"></div></div>
    </aside>
  </section>
  <section class="decisions" aria-labelledby="decisions-title">
    <div class="section-heading"><div><h2 id="decisions-title">Candidate decisions</h2><p>Inspect a candidate to see its effect across screens.</p></div><a id="report-link" hidden>Open full report</a></div>
    <div id="decisions" aria-live="polite"></div>
    <div id="application"></div>
  </section>
  ${watchEnabled ? `<section class="watch-section" id="watch" aria-labelledby="watch-title">
    <div class="section-heading"><div><h2 id="watch-title">Watch history</h2><p id="heartbeat" role="status">Checking agent status</p></div><button class="tool-button" id="refresh" type="button">Refresh</button></div>
    <div id="watch-summary"></div><div id="history" aria-live="polite"></div>
  </section>` : ''}
  <p class="notice" id="notice" role="alert" hidden></p>
  <noscript><p>Enable JavaScript to inspect captures and run a rehearsal.</p></noscript>
</main>
</body></html>`;
}
