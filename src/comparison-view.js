// Fragments for the standalone report. They have no network dependencies.
export const comparisonView = {
  styles: `
.rl-compare-open,.rl-compare-close{font:inherit;cursor:pointer;border:1px solid var(--line);border-radius:4px;padding:8px 14px;color:var(--accent-dark);background:var(--paper);font-weight:650}
.rl-compare-open{display:inline-flex;align-items:center;gap:8px;margin:12px 0 2px}
.rl-compare-open::before{content:"";width:15px;height:15px;border:1.5px solid currentColor;border-radius:2px;box-shadow:inset 5px 0 0 var(--wash),inset 6px 0 0 currentColor}
.rl-compare-open:hover,.rl-compare-close:hover{background:var(--wash);border-color:var(--accent)}
.rl-compare-open:focus-visible,.rl-compare-close:focus-visible,.rl-compare-range:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.rl-compare-dialog{box-sizing:border-box;width:min(96vw,1100px);max-width:96vw;max-height:94vh;overflow:auto;padding:clamp(14px,3vw,28px);border:1px solid var(--line);border-radius:8px;color:var(--ink);background:var(--paper);box-shadow:var(--shadow)}
.rl-compare-dialog::backdrop{background:rgba(32,42,54,.66)}
.rl-compare-heading,.rl-compare-labels{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.rl-compare-heading h2{margin:0;font-size:clamp(18px,2.5vw,26px);overflow-wrap:anywhere}
.rl-compare-help{margin:8px 0 16px;color:var(--muted);font-size:14px}
.rl-compare-stage{position:relative;overflow:hidden;width:100%;max-width:100%;margin:0 auto;border:1px solid var(--line);background:var(--canvas);isolation:isolate}
.rl-compare-stage img{display:block;width:100%;height:auto;border:0;background:transparent}
.rl-compare-reference{position:absolute;inset:0;clip-path:inset(0 calc(100% - var(--rl-reveal,50%)) 0 0)}
.rl-compare-divider{position:absolute;top:0;bottom:0;left:var(--rl-reveal,50%);width:2px;transform:translateX(-1px);background:#fff;box-shadow:0 0 0 1px var(--accent);pointer-events:none}
.rl-compare-divider::after{content:"↔";position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);display:grid;place-items:center;width:32px;height:32px;border:2px solid #fff;border-radius:50%;background:var(--accent);color:#fff;font:700 17px/1 system-ui}
.rl-compare-controls{max-width:620px;margin:18px auto 0}
.rl-compare-labels{font-size:13px;font-weight:650;color:var(--muted)}
.rl-compare-tools{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.rl-compare-play{font:inherit;font-size:.85rem;font-weight:650;border:1px solid var(--line);border-radius:4px;padding:6px 12px;background:var(--paper);color:var(--accent-dark);cursor:pointer}
.rl-compare-play:hover:not(:disabled){background:var(--wash);border-color:var(--accent)}
.rl-compare-play:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.rl-compare-play:disabled{opacity:.55;cursor:default}
.rl-compare-range{display:block;width:100%;margin:8px 0 0;accent-color:var(--accent);cursor:pointer}
@keyframes rl-compare-appear{from{opacity:0;transform:translateY(6px) scale(.99)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:no-preference){.rl-compare-dialog[open]{animation:rl-compare-appear 180ms ease-out}}
@media(prefers-reduced-motion:reduce){.rl-compare-dialog{animation:none}}
  `,
  markup: `
<dialog class="rl-compare-dialog" aria-labelledby="rl-compare-title" aria-describedby="rl-compare-help">
  <div class="rl-compare-heading"><h2 id="rl-compare-title">Compare overlay</h2><button type="button" class="rl-compare-close">Close</button></div>
  <p id="rl-compare-help" class="rl-compare-help">Move the slider to reveal the reference and actual screenshots.</p>
  <div class="rl-compare-stage" aria-hidden="true">
    <img class="rl-compare-actual" alt="">
    <img class="rl-compare-reference" alt="">
    <span class="rl-compare-divider"></span>
  </div>
  <div class="rl-compare-controls">
    <div class="rl-compare-tools"><label for="rl-compare-range" class="rl-compare-help">Reference visibility</label><button type="button" class="rl-compare-play">Play comparison</button></div>
    <div class="rl-compare-labels"><span>Reference</span><span>Actual</span></div>
    <input id="rl-compare-range" class="rl-compare-range" type="range" min="0" max="100" value="50">
  </div>
</dialog>`,
  script: `
<script id="rl-comparison-view">
(() => {
  const dialog = document.querySelector('.rl-compare-dialog');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  const stage = dialog.querySelector('.rl-compare-stage');
  const reference = dialog.querySelector('.rl-compare-reference');
  const actual = dialog.querySelector('.rl-compare-actual');
  const range = dialog.querySelector('.rl-compare-range');
  const title = dialog.querySelector('h2');
  const close = dialog.querySelector('.rl-compare-close');
  const play = dialog.querySelector('.rl-compare-play');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let trigger, frame = 0;
  function reveal() {
    const value = Number(range.value);
    stage.style.setProperty('--rl-reveal', value + '%');
    range.setAttribute('aria-valuetext', value + '% reference, ' + (100 - value) + '% actual');
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    play.textContent = reduced.matches ? 'Motion reduced' : 'Play comparison';
  }
  function motionPreference() {
    if (reduced.matches) stop();
    play.disabled = reduced.matches;
    play.textContent = reduced.matches ? 'Motion reduced' : 'Play comparison';
  }
  play.addEventListener('click', () => {
    if (frame) { stop(); return; }
    if (reduced.matches) return;
    play.textContent = 'Stop comparison';
    const duration = 1800;
    let start;
    function tick(time) {
      if (start === undefined) start = time;
      const progress = Math.min(1, (time - start) / duration);
      // Sweep from actual to reference and settle in the middle.
      const ease = value => (1 - Math.cos(Math.PI * value)) / 2;
      const position = progress < .65 ? ease(progress / .65) : 1 - ease((progress - .65) / .35) * .5;
      range.value = String(Math.round(position * 100));
      reveal();
      if (progress < 1) frame = requestAnimationFrame(tick);
      else stop();
    }
    frame = requestAnimationFrame(tick);
  });
  reduced.addEventListener('change', motionPreference);
  motionPreference();
  range.addEventListener('input', () => { stop(); reveal(); });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    stop();
    motionPreference();
    reference.removeAttribute('src');
    actual.removeAttribute('src');
    if (trigger) trigger.focus();
  });
  document.querySelectorAll('.images').forEach(group => {
    const figures = Array.from(group.querySelectorAll('figure'));
    function imageFor(label) {
      const figure = figures.find(item => item.querySelector('figcaption')?.textContent.trim() === label);
      return figure?.querySelector('.image-content img');
    }
    const ref = imageFor('Reference');
    const act = imageFor('Actual');
    if (!ref || !act) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rl-compare-open';
    button.textContent = 'Compare overlay';
    button.hidden = true;
    button.style.display = 'none';
    function ready() {
      const aligned = ref.complete && act.complete && ref.naturalWidth > 0 && ref.naturalHeight > 0 &&
        ref.naturalWidth === act.naturalWidth && ref.naturalHeight === act.naturalHeight;
      button.hidden = !aligned;
      button.style.display = aligned ? '' : 'none';
    }
    const screen = figures[0]?.dataset.screen || 'screen';
    const section = group.closest('section')?.querySelector('h2')?.textContent.trim();
    const context = [section, screen].filter(Boolean).join(' · ');
    button.setAttribute('aria-label', 'Compare overlay for ' + context);
    button.addEventListener('click', () => {
      if (!ref.naturalWidth || ref.naturalWidth !== act.naturalWidth || ref.naturalHeight !== act.naturalHeight) return;
      trigger = button;
      title.textContent = 'Compare overlay · ' + context;
      reference.src = ref.src;
      actual.src = act.src;
      stage.style.width = 'min(100%, ' + (act.naturalWidth / act.naturalHeight * 60) + 'vh)';
      range.value = '50';
      reveal();
      dialog.showModal();
      range.focus();
    });
    group.insertAdjacentElement('afterend', button);
    [ref, act].forEach(image => {
      image.addEventListener('load', ready);
      image.addEventListener('error', ready);
    });
    ready();
  });
})();
</script>`,
};
