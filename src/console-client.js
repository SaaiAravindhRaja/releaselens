(() => {
  const $ = id => document.getElementById(id);
  const stage = $('stage'), frame = $('capture-frame'), image = $('capture-image');
  const bench = document.querySelector('.bench'), present = $('present');
  const overlayImage = $('reference-overlay'), screenSelect = $('screen-select'), run = $('run');
  const viewButtons = [...document.querySelectorAll('button[data-view]')];
  const fitButtons = [...document.querySelectorAll('button[data-fit]')];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let screens = [], decisions = [], screenIndex = 0, candidateIndex = 0, regionIndex = 0;
  let view = 'compare', compareTarget = 'actual', fit = 'focus', zoom = 1, overlay = false, reveal = 50, animation = 0, pointer = null;
  let manualFocus = null, mapDrag = null, liveLoaded = false, motionEpoch = 0, operation = null;
  let inkEnabled = false, inkRevision = 0, regionsEnabled = false;
  let magnifierEnabled = false, magnifierVisible = false, magnifierKeyboard = false;
  let magnifierPoint = { x: .5, y: .5 };
  const inkCache = new Map();
  const scanCache = new Map();
  let scanRevision = 0, scanData = null;
  let signalRevision = 0, signalKey = '';
  const densityColumns = 48, densityRows = 28;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }
  function nameOf(name) { return name ? name[0].toUpperCase() + name.slice(1) : 'Screen'; }
  function percent(value) { return Number.isFinite(value) ? (value * 100).toFixed(3) + '%' : 'Unavailable'; }
  function link(text, href) { const node = element('a', text); node.href = href; return node; }
  function button(text, className = 'tool-button') {
    const node = element('button', text, className); node.type = 'button'; return node;
  }
  const pairedCaptures = $('paired-captures'), magnifierToggle = $('magnifier-toggle');
  const pairedImages = [$('paired-reference'), $('paired-build')];
  const linkedLenses = pairedImages.map(image => {
    const lens = element('div', null, 'linked-lens');
    lens.setAttribute('aria-hidden', 'true'); lens.dataset.visible = 'false';
    const magnified = element('img', null, 'linked-lens-image');
    magnified.alt = ''; magnified.draggable = false;
    lens.append(magnified, element('span', null, 'linked-lens-crosshair'));
    image.parentElement.append(lens);
    return { lens, magnified, image, crop: image.parentElement };
  });
  function drawMagnifier() {
    if (!magnifierEnabled || !magnifierVisible || view !== 'compare') {
      linkedLenses.forEach(({ lens }) => { lens.dataset.visible = 'false'; });
      return;
    }
    const geometry = linkedLenses.map(({ image, crop }) => {
      const rect = crop.getBoundingClientRect();
      return { image: image.getBoundingClientRect(), left: rect.left + crop.clientLeft,
        top: rect.top + crop.clientTop, width: crop.clientWidth, height: crop.clientHeight };
    });
    if (geometry.some(g => !g.width || !g.height || !g.image.width || !g.image.height)) {
      linkedLenses.forEach(({ lens }) => { lens.dataset.visible = 'false'; });
      return;
    }
    const size = Math.min(128, ...geometry.flatMap(g => [g.width, g.height]));
    const radius = size / 2;
    const minX = Math.max(...geometry.map(g => radius / g.width));
    const minY = Math.max(...geometry.map(g => radius / g.height));
    const x = Math.max(minX, Math.min(1 - minX, magnifierPoint.x));
    const y = Math.max(minY, Math.min(1 - minY, magnifierPoint.y));
    magnifierPoint = { x, y };
    linkedLenses.forEach(({ lens, magnified, image }, index) => {
      const g = geometry[index], localX = x * g.width, localY = y * g.height;
      const sourceX = g.left + localX - g.image.left, sourceY = g.top + localY - g.image.top;
      lens.style.setProperty('--lens-size', size + 'px');
      lens.style.left = localX + 'px'; lens.style.top = localY + 'px';
      if (image.getAttribute('src') && magnified.src !== image.src) magnified.src = image.src;
      magnified.style.width = (g.image.width * 2) + 'px';
      magnified.style.height = (g.image.height * 2) + 'px';
      magnified.style.left = 'calc(50% - ' + (sourceX * 2) + 'px)';
      magnified.style.top = 'calc(50% - ' + (sourceY * 2) + 'px)';
      lens.dataset.visible = 'true';
    });
  }
  function syncMagnifier() {
    if (view !== 'compare') { magnifierEnabled = false; magnifierVisible = false; }
    magnifierToggle.disabled = view !== 'compare';
    magnifierToggle.setAttribute('aria-pressed', String(magnifierEnabled));
    pairedCaptures.dataset.magnifier = String(magnifierEnabled);
    $('magnifier-help').hidden = !magnifierEnabled;
    if (magnifierEnabled) {
      pairedCaptures.tabIndex = 0;
      pairedCaptures.setAttribute('role', 'group');
      pairedCaptures.setAttribute('aria-label', 'Linked magnifier');
      pairedCaptures.setAttribute('aria-describedby', 'magnifier-help');
    } else {
      pairedCaptures.removeAttribute('tabindex'); pairedCaptures.removeAttribute('role');
      pairedCaptures.removeAttribute('aria-label'); pairedCaptures.removeAttribute('aria-describedby');
    }
    drawMagnifier();
  }
  function closeMagnifier() {
    magnifierEnabled = false; magnifierVisible = false; syncMagnifier();
    magnifierToggle.focus({ preventScroll: true });
  }
  magnifierToggle.addEventListener('click', () => {
    if (magnifierEnabled) { closeMagnifier(); return; }
    magnifierEnabled = true; magnifierVisible = true; magnifierKeyboard = true;
    syncMagnifier(); pairedCaptures.focus({ preventScroll: true });
  });
  linkedLenses.forEach(({ crop, image }) => {
    const move = event => {
      if (!magnifierEnabled || (event.pointerType === 'touch' && !event.isPrimary)) return;
      const rect = crop.getBoundingClientRect();
      magnifierPoint = { x: (event.clientX - rect.left - crop.clientLeft) / crop.clientWidth,
        y: (event.clientY - rect.top - crop.clientTop) / crop.clientHeight };
      magnifierVisible = true; magnifierKeyboard = false; drawMagnifier();
    };
    crop.addEventListener('pointerenter', move);
    crop.addEventListener('pointermove', move);
    crop.addEventListener('pointerdown', move);
    crop.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'touch' && !magnifierKeyboard) { magnifierVisible = false; drawMagnifier(); }
    });
    crop.addEventListener('pointercancel', () => { magnifierVisible = false; drawMagnifier(); });
    image.addEventListener('load', drawMagnifier);
  });
  pairedCaptures.addEventListener('keydown', event => {
    if (!magnifierEnabled || event.target !== pairedCaptures) return;
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!directions[event.key]) return;
    event.preventDefault();
    const [dx, dy] = directions[event.key], step = event.shiftKey ? .1 : .025;
    magnifierPoint = { x: Math.max(0, Math.min(1, magnifierPoint.x + dx * step)),
      y: Math.max(0, Math.min(1, magnifierPoint.y + dy * step)) };
    magnifierKeyboard = true; magnifierVisible = true; drawMagnifier();
  });
  pairedCaptures.addEventListener('focus', event => {
    if (event.target === pairedCaptures && magnifierEnabled) {
      magnifierKeyboard = true; magnifierVisible = true; drawMagnifier();
    }
  });
  pairedCaptures.addEventListener('blur', event => {
    if (event.target === pairedCaptures && magnifierKeyboard) {
      magnifierVisible = false; drawMagnifier();
    }
  });
  document.addEventListener('keydown', event => {
    if (magnifierEnabled && event.key === 'Escape') { event.preventDefault(); closeMagnifier(); }
  });
  const inspectionMenu = $('inspection-menu');
  const inspectionSummary = inspectionMenu.querySelector('summary');
  inspectionMenu.querySelectorAll('.inspection-options button').forEach(control => {
    control.addEventListener('click', () => {
      inspectionMenu.open = false;
      if (control !== magnifierToggle || !magnifierEnabled) inspectionSummary.focus({ preventScroll: true });
    });
  });
  document.addEventListener('click', event => {
    if (inspectionMenu.open && !inspectionMenu.contains(event.target)) inspectionMenu.open = false;
  });
  inspectionMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape' && inspectionMenu.open) {
      event.preventDefault(); event.stopPropagation(); inspectionMenu.open = false; inspectionSummary.focus();
    }
  });
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(drawMagnifier);
    linkedLenses.forEach(({ crop }) => observer.observe(crop));
  } else window.addEventListener('resize', drawMagnifier);
  async function request(path, options) {
    const response = await fetch(path, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'The request could not be completed.');
    return data;
  }
  function notice(message) { $('notice').textContent = message; $('notice').hidden = !message; }
  function setOperation(next) {
    operation = next;
    run.disabled = Boolean(next);
    $('review-fix').disabled = Boolean(next);
    $('demo-reset').disabled = Boolean(next);
    $('application').querySelectorAll('button').forEach(node => { node.disabled = Boolean(next); });
  }
  function current() { return screens[screenIndex]; }
  function candidate(screen = current()) { return screen?.candidates?.find(item => item.index === candidateIndex); }
  function showingCandidate() {
    return view === 'candidate' || ((view === 'compare' || view === 'difference') && compareTarget === 'candidate');
  }
  function regions(screen = current()) {
    const measured = showingCandidate() ? candidate(screen)?.regions : screen?.regions;
    return Array.isArray(measured) ? measured : [];
  }
  function source(screen = current()) {
    if (view === 'difference' && compareTarget === 'candidate') return candidate(screen)?.difference || screen?.difference;
    return view === 'candidate' ? candidate(screen)?.image : screen?.[view];
  }
  function pairedSource(screen) { return compareTarget === 'candidate' ? candidate(screen)?.image : screen.actual; }
  function inkImage(url) {
    if (!inkCache.has(url)) {
      const promise = (async () => {
        const picture = new Image(); picture.src = url; await picture.decode();
        const canvas = document.createElement('canvas');
        canvas.width = picture.naturalWidth; canvas.height = picture.naturalHeight;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(picture, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const density = new Uint32Array(densityColumns * densityRows);
        for (let i = 0; i < pixels.data.length; i += 4) {
          const changed = pixels.data[i] === 255 && pixels.data[i + 1] === 0 && pixels.data[i + 2] === 0;
          if (changed) {
            const position = i / 4, x = position % canvas.width, y = Math.floor(position / canvas.width);
            const column = Math.floor(x * densityColumns / canvas.width), row = Math.floor(y * densityRows / canvas.height);
            density[row * densityColumns + column]++;
            pixels.data[i] = 200; pixels.data[i + 1] = 63; pixels.data[i + 2] = 36; pixels.data[i + 3] = 155;
          } else pixels.data[i + 3] = 0;
        }
        context.putImageData(pixels, 0, 0);
        canvas.density = density;
        return canvas;
      })();
      inkCache.set(url, promise);
      if (inkCache.size > 6) inkCache.delete(inkCache.keys().next().value);
      promise.catch(() => inkCache.delete(url));
    }
    return inkCache.get(url);
  }
  function renderDensity(screen) {
    const figure = $('density-figure'), canvas = $('density-map'), pick = $('density-pick'), epoch = motionEpoch;
    const candidateView = showingCandidate();
    const url = candidateView ? candidate(screen)?.difference : screen.difference;
    const ratio = candidateView ? candidate(screen)?.ratio : screen.ratio;
    figure.hidden = view === 'reference' || !url;
    if (figure.hidden) return;
    pick.disabled = true;
    canvas.style.visibility = 'hidden';
    const draw = density => {
      if (epoch !== motionEpoch) return;
      const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height, margin = 9;
      ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        const x = margin + (w - 2 * margin) * i / 4, y = margin + (h - 2 * margin) * i / 4;
        ctx.beginPath(); ctx.moveTo(x, margin); ctx.lineTo(x, h - margin); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(margin, y); ctx.lineTo(w - margin, y); ctx.stroke();
      }
      const max = density ? Math.max(...density) : 0;
      const peak = max ? density.indexOf(max) : 0;
      pick.disabled = !max;
      pick.dataset.x = String((peak % densityColumns + .5) / densityColumns);
      pick.dataset.y = String((Math.floor(peak / densityColumns) + .5) / densityRows);
      if (!max) {
        ctx.fillStyle = '#64748b'; ctx.font = '18px "Instrument Sans", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('No changed pixels', w / 2, h / 2 + 6);
      } else {
        const dx = (w - 2 * margin) / densityColumns, dy = (h - 2 * margin) / densityRows;
        density.forEach((count, index) => {
          if (!count) return;
          const strength = Math.sqrt(count / max);
          ctx.fillStyle = 'rgba(220,38,38,' + (.35 + .65 * strength) + ')';
          ctx.beginPath();
          ctx.arc(margin + (index % densityColumns + .5) * dx,
            margin + (Math.floor(index / densityColumns) + .5) * dy, Math.min(dx, dy) * .47 * strength, 0, Math.PI * 2);
          ctx.fill();
        });
      }
      canvas.setAttribute('aria-label', max ? 'Relative density of changed pixels across ' + nameOf(screen.name) + '.'
        : 'No changed pixels in ' + nameOf(screen.name) + '.');
      canvas.style.visibility = 'visible';
    };
    if (!ratio) draw(null);
    else inkImage(url).then(source => draw(source.density)).catch(() => { if (epoch === motionEpoch) figure.hidden = true; });
  }
  function renderHeroSignal(screen) {
    const figure = $('heading-signal'), canvas = $('signal-field');
    const key = screen.difference || '';
    if (key === signalKey) return;
    signalKey = key;
    const revision = ++signalRevision;
    figure.hidden = true;
    if (!key) return;
    inkImage(key).then(source => {
      if (revision !== signalRevision) return;
      const density = source.density, ctx = canvas.getContext('2d');
      const w = canvas.width, h = canvas.height, bands = densityRows / 4;
      const peak = Math.max(...density);
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
      for (let x = 0; x <= w; x += 32) {
        ctx.beginPath(); ctx.moveTo(x + .5, h - 6); ctx.lineTo(x + .5, h); ctx.stroke();
      }
      if (peak) {
        const field = Array.from({ length: bands }, (_, band) => Array.from({ length: densityColumns }, (_, column) =>
          Array.from({ length: 4 }, (_, row) => density[(band * 4 + row) * densityColumns + column]).reduce((sum, count) => sum + count, 0)));
        const fieldPeak = Math.max(...field.flat());
        for (let band = 0; band < bands; band++) {
          const baseline = 20 + band * 9;
          const points = Array.from({ length: densityColumns }, (_, column) => {
            return [column * w / (densityColumns - 1), baseline - Math.sqrt(field[band][column] / fieldPeak) * 16];
          });
          ctx.beginPath(); ctx.moveTo(0, h - 7);
          points.forEach(([x, y]) => ctx.lineTo(x, y));
          ctx.lineTo(w, h - 7); ctx.closePath();
          ctx.fillStyle = '#ffffff'; ctx.fill();
          ctx.beginPath(); points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
          ctx.strokeStyle = 'rgba(37,99,235,' + (.28 + .62 * band / bands) + ')';
          ctx.lineWidth = 1.5; ctx.stroke();
        }
      } else {
        ctx.strokeStyle = '#16a34a'; ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
      }
      $('signal-screen').textContent = nameOf(screen.name);
      canvas.setAttribute('aria-label', 'Relative changed pixel distribution for ' + nameOf(screen.name));
      figure.hidden = false;
      if (!reduced.matches) canvas.animate([{ opacity: .45, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 280, easing: 'ease-out' });
    }).catch(() => { if (revision === signalRevision) signalKey = ''; });
  }
  function renderInk(screen, focus) {
    const revision = ++inkRevision;
    const paired = view === 'compare', candidateView = showingCandidate();
    const allowed = !overlay && (paired || view === 'actual' || view === 'candidate');
    const selected = candidate(screen);
    const url = candidateView ? selected?.difference : screen.difference;
    const ratio = candidateView ? selected?.ratio : screen.ratio;
    const toggle = $('ink-toggle'), canvases = [$('paired-ink'), $('capture-ink')];
    toggle.disabled = !allowed || !url;
    toggle.setAttribute('aria-pressed', String(inkEnabled));
    canvases.forEach(canvas => { canvas.hidden = true; });
    if (!allowed || !inkEnabled || !url || !ratio) return;
    inkImage(url).then(source => {
      if (revision !== inkRevision) return;
      const canvas = paired ? canvases[0] : canvases[1];
      canvas.width = source.width; canvas.height = source.height;
      canvas.getContext('2d').drawImage(source, 0, 0);
      setImageGeometry(canvas, screen, focus); canvas.hidden = false;
    }).catch(() => {
      if (revision === inkRevision) { toggle.disabled = true; toggle.setAttribute('aria-pressed', 'false'); }
    });
  }
  function renderScanline(screen, focus) {
    const revision = ++scanRevision, control = $('scanline-control'), plot = $('scanline-density');
    const container = $('paired-captures');
    scanData = null; control.disabled = true; delete container.dataset.scanline;
    $('trace-readout').hidden = true; $('proof-coordinates').hidden = false;
    const ctx = plot.getContext('2d'), width = plot.width, height = plot.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#cbd5e1'; ctx.fillRect(width / 2, 0, 1, height);
    if (view !== 'compare') return;
    const selected = candidate(screen);
    const url = showingCandidate() ? selected?.difference : screen.difference;
    const box = focus || { x: 0, y: 0, width: screen.width, height: screen.height };
    if (!url) return;
    const key = [url, box.x, box.y, box.width, box.height].join('|');
    if (!scanCache.has(key)) {
      const measured = inkImage(url).then(source => {
        const pixels = source.getContext('2d').getImageData(box.x, box.y, box.width, box.height).data;
        const rows = new Uint32Array(box.height);
        for (let y = 0, offset = 3; y < box.height; y++) {
          let count = 0;
          for (let x = 0; x < box.width; x++, offset += 4) if (pixels[offset]) count++;
          rows[y] = count;
        }
        return rows;
      });
      scanCache.set(key, measured);
      if (scanCache.size > 12) scanCache.delete(scanCache.keys().next().value);
      measured.catch(() => scanCache.delete(key));
    }
    scanCache.get(key).then(rows => {
      if (revision !== scanRevision) return;
      scanData = { rows, top: box.y };
      const bins = new Float32Array(height);
      for (let y = 0; y < height; y++) {
        const start = Math.floor(y * rows.length / height);
        const end = Math.max(start + 1, Math.floor((y + 1) * rows.length / height));
        for (let row = start; row < Math.min(end, rows.length); row++) bins[y] += rows[row];
      }
      const peak = Math.max(...bins);
      if (peak) {
        ctx.fillStyle = '#dc2626';
        bins.forEach((count, y) => {
          if (!count) return;
          const half = Math.max(1, Math.sqrt(count / peak) * (width / 2 - 3));
          ctx.fillRect(width / 2 - half, y, half * 2, 1);
        });
      }
      control.disabled = false; updateScanline(false);
    }).catch(() => {});
  }
  function updateScanline(visible) {
    if (!scanData) return;
    const control = $('scanline-control'), container = $('paired-captures');
    const fraction = Number(control.value) / 100;
    const row = Math.min(scanData.rows.length - 1, Math.floor(fraction * scanData.rows.length));
    container.style.setProperty('--scanline', (row / Math.max(1, scanData.rows.length - 1) * 100) + '%');
    control.setAttribute('aria-valuetext', 'Image row ' + (scanData.top + row) + ', ' + scanData.rows[row] + ' changed pixels');
    const readout = $('trace-readout');
    readout.textContent = 'Image row ' + (scanData.top + row) + ' · ' + scanData.rows[row] + ' changed pixels';
    readout.hidden = !visible;
    $('proof-coordinates').hidden = visible;
    if (visible) container.dataset.scanline = 'active';
    else delete container.dataset.scanline;
  }
  const scanControl = $('scanline-control');
  scanControl.addEventListener('pointermove', event => {
    if (scanControl.disabled) return;
    const bounds = scanControl.getBoundingClientRect();
    scanControl.value = String(Math.round(Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)) * 100));
    updateScanline(true);
  });
  scanControl.addEventListener('pointerleave', () => updateScanline(scanControl.matches(':focus-visible')));
  scanControl.addEventListener('focus', () => updateScanline(true));
  scanControl.addEventListener('blur', () => updateScanline(false));
  scanControl.addEventListener('input', () => updateScanline(true));
  function updateScreenStrip() {
    [...$('screen-strip').children].forEach((node, index) => {
      node.setAttribute('aria-pressed', String(index === screenIndex));
      const screen = screens[index];
      const preview = showingCandidate() ? candidate(screen) : null;
      const ratio = preview?.ratio ?? screen.ratio;
      const delta = ratio - screen.ratio;
      node.querySelector('img').src = preview?.image || screen.actual;
      node.querySelector('small').textContent = percent(ratio) + (preview && delta !== 0
        ? ' · ' + (delta > 0 ? '+' : '−') + (Math.abs(delta) * 100).toFixed(3) + ' pp' : ' changed');
      node.dataset.impact = preview && delta !== 0 ? (delta > 0 ? 'worse' : 'better') : 'none';
    });
  }
  function buildScreenStrip() {
    const strip = $('screen-strip'); strip.replaceChildren();
    $('screen-count').textContent = String(screens.length).padStart(2, '0');
    screens.forEach((screen, index) => {
      const item = button('', 'screen-tile');
      const thumbnail = element('img'); thumbnail.src = screen.actual; thumbnail.alt = '';
      const copy = element('span', null, 'screen-tile-copy');
      copy.append(element('strong', nameOf(screen.name)), element('small', percent(screen.ratio) + ' changed'));
      item.append(thumbnail, copy);
      item.addEventListener('click', () => selectScreen(index));
      strip.append(item);
    });
    updateScreenStrip();
  }
  function stop() {
    if (animation) cancelAnimationFrame(animation);
    animation = 0; $('play-reveal').textContent = reduced.matches ? 'Toggle reveal' : 'Play reveal';
  }
  function setReveal(value) {
    reveal = Math.max(0, Math.min(100, Math.round(value)));
    $('reveal').value = String(reveal);
    $('reveal-value').textContent = reveal + '%';
    frame.style.setProperty('--reveal', reveal + '%');
  }
  function setImageGeometry(node, screen, focus) {
    node.style.width = focus ? (screen.width / focus.width * 100) + '%' : '100%';
    node.style.height = 'auto';
    node.style.left = focus ? (-focus.x / focus.width * 100) + '%' : '0';
    node.style.top = focus ? (-focus.y / focus.height * 100) + '%' : '0';
  }
  function renderRegionOutlines(screen, focus) {
    const toggle = $('region-toggle');
    const measured = showingCandidate() ? candidate(screen)?.regions : screen?.regions;
    const available = view !== 'reference' && !(view === 'difference' && showingCandidate() && !candidate(screen)?.difference) &&
      Array.isArray(measured) && measured.length > 0 &&
      screen.width > 0 && screen.height > 0;
    toggle.disabled = !available;
    toggle.setAttribute('aria-pressed', String(Boolean(available && regionsEnabled)));
    const hosts = [
      $('paired-reference').parentElement,
      $('paired-build').parentElement,
      $('capture-pixels'),
    ];
    hosts.forEach(host => host.querySelector('.region-overlay')?.remove());
    if (!available || !regionsEnabled) return;
    const box = focus || { x: 0, y: 0, width: screen.width, height: screen.height };
    if (!(box.width > 0 && box.height > 0)) return;
    const visible = view === 'compare' ? hosts.slice(0, 2) : [hosts[2]];
    const outlines = measured.flatMap((region, index) => {
      if (!region || ![region.x, region.y, region.width, region.height].every(Number.isFinite) ||
          region.width <= 0 || region.height <= 0) return [];
      const left = Math.max(box.x, region.x), top = Math.max(box.y, region.y);
      const right = Math.min(box.x + box.width, region.x + region.width);
      const bottom = Math.min(box.y + box.height, region.y + region.height);
      return right > left && bottom > top ? [{ index, left, top, right, bottom }] : [];
    });
    visible.forEach(host => {
      if (!outlines.length) return;
      const overlay = element('div', null, 'region-overlay');
      overlay.setAttribute('aria-hidden', 'true');
      outlines.forEach(({ index, left, top, right, bottom }) => {
        const outline = element('span', null, 'region-outline');
        outline.dataset.selected = String(!manualFocus && index === regionIndex && fit === 'focus');
        outline.style.left = ((left - box.x) / box.width * 100) + '%';
        outline.style.top = ((top - box.y) / box.height * 100) + '%';
        outline.style.width = ((right - left) / box.width * 100) + '%';
        outline.style.height = ((bottom - top) / box.height * 100) + '%';
        outline.append(element('span', String(index + 1), 'region-outline-label'));
        overlay.append(outline);
      });
      host.append(overlay);
    });
  }
  function render() {
    motionEpoch++;
    const screen = current();
    if (!screen) return;
    const selected = candidate(screen);
    if (view === 'candidate' && !selected) view = 'actual';
    if (compareTarget === 'candidate' && !selected) compareTarget = 'actual';
    updateScreenStrip();
    const list = regions(screen);
    if (regionIndex >= list.length) regionIndex = 0;
    const focus = fit === 'focus' ? manualFocus || list[regionIndex]?.focus : null;
    if (fit === 'focus' && !focus) fit = 'full';
    const aspect = focus ? focus.width / focus.height : screen.width / screen.height;
    frame.style.setProperty('--aspect', String(aspect));
    frame.style.setProperty('--frame-width', ((focus?.width || screen.width) / (screen.pixelRatio || 1) * 1.12 * zoom) + 'px');
    const paired = view === 'compare';
    $('proof-meta').hidden = !paired;
    $('proof-layout').hidden = !paired;
    $('proof-coordinates').textContent = focus
      ? (manualFocus ? 'Selected detail' : 'Region ' + String(regionIndex + 1).padStart(2, '0')) + ' · ' + focus.x + ', ' + focus.y + ' · ' + focus.width + ' × ' + focus.height + ' px'
      : 'Full capture · ' + screen.width + ' × ' + screen.height + ' px';
    $('paired-captures').hidden = !paired;
    $('stage-scroll').hidden = paired;
    if (paired) {
      const box = focus || { x: 0, y: 0, width: screen.width, height: screen.height };
      const crop = $('paired-captures');
      crop.style.setProperty('--crop-aspect', String(box.width / box.height));
      const presentation = document.fullscreenElement === bench;
      crop.style.setProperty('--crop-width', (box.width / (screen.pixelRatio || 1) * (presentation ? 2.1 : 1.7) * zoom) + 'px');
      crop.style.setProperty('--crop-height', ((presentation ? 620 : 480) * zoom) + 'px');
      $('paired-reference').src = screen.reference;
      $('paired-build').src = pairedSource(screen);
      setImageGeometry($('paired-reference'), screen, focus);
      setImageGeometry($('paired-build'), screen, focus);
      $('paired-label').textContent = compareTarget === 'candidate' ? selected.name : 'Before';
      const context = $('context-sheet'), marker = $('context-region');
      context.style.setProperty('--context-aspect', String(screen.width / screen.height));
      $('context-image').src = pairedSource(screen);
      $('context-label').textContent = nameOf(screen.name) + ' · Click or drag to inspect';
      marker.hidden = !focus;
      if (focus) {
        marker.style.left = (focus.x / screen.width * 100) + '%';
        marker.style.top = (focus.y / screen.height * 100) + '%';
        marker.style.width = (focus.width / screen.width * 100) + '%';
        marker.style.height = (focus.height / screen.height * 100) + '%';
      }
    } else {
      image.src = source(screen);
      image.alt = nameOf(screen.name) + ' · ' + (view === 'candidate' ? selected.name : view);
    }
    overlayImage.src = screen.reference;
    setImageGeometry(image, screen, focus);
    setImageGeometry(overlayImage, screen, focus);
    renderRegionOutlines(screen, focus);
    renderInk(screen, focus);
    renderDensity(screen);
    renderHeroSignal(screen);
    renderScanline(screen, focus);
    stage.dataset.view = view;
    stage.dataset.overlay = String(overlay);
    stage.style.setProperty('--zoom', String(zoom));
    syncMagnifier();
    overlayImage.hidden = !overlay;
    let divider = frame.querySelector('.reveal-divider');
    if (!divider) { divider = element('span', null, 'reveal-divider'); divider.setAttribute('aria-hidden', 'true'); frame.append(divider); }
    divider.hidden = !overlay;
    $('overlay-toggle').disabled = view === 'reference' || view === 'difference';
    $('overlay-toggle').setAttribute('aria-pressed', String(overlay));
    $('reveal-tools').hidden = !overlay;
    viewButtons.forEach(node => {
      node.setAttribute('aria-pressed', String(node.dataset.view === view));
      if (node.dataset.view === 'candidate') {
        node.hidden = !selected;
        node.textContent = selected?.accepted ? 'Fix preview' : 'Candidate';
      }
    });
    fitButtons.forEach(node => {
      node.setAttribute('aria-pressed', String(node.dataset.fit === fit));
      if (node.dataset.fit === 'focus') node.disabled = !list.length && !manualFocus;
    });
    const ruler = $('stage-ruler');
    const left = focus?.x ?? 0, width = focus?.width ?? screen.width;
    const labels = ruler.querySelectorAll('span');
    [left, left + Math.round(width / 2), left + width].forEach((value, index) => { labels[index].textContent = value + ' px'; });
    const viewName = view === 'candidate' ? selected.name : { compare: compareTarget === 'candidate' ? selected.name : 'Before', actual: 'Before', reference: 'Reference', difference: compareTarget === 'candidate' ? selected.name + ' difference' : 'Difference' }[view];
    $('swipe-target-label').textContent = showingCandidate() ? selected?.name || 'Candidate' : 'Before';
    $('capture-caption').textContent = nameOf(screen.name) + ' · ' + viewName + ' · ' +
      (focus ? (manualFocus ? 'Selected detail' : 'Region ' + (regionIndex + 1)) + ' (' + focus.width + ' × ' + focus.height + ' image pixels)' : 'Full screen');
    $('overview-image').src = paired ? pairedSource(screen) : source(screen);
    const overview = $('overview-sheet');
    overview.style.setProperty('--aspect', String(screen.width / screen.height));
    const marker = $('overview-region');
    const region = manualFocus || list[regionIndex];
    marker.hidden = !region;
    if (region) {
      marker.style.left = (region.x / screen.width * 100) + '%';
      marker.style.top = (region.y / screen.height * 100) + '%';
      marker.style.width = (region.width / screen.width * 100) + '%';
      marker.style.height = (region.height / screen.height * 100) + '%';
    }
    const ratio = view === 'reference' ? 0 : showingCandidate() ? selected.ratio : screen.ratio;
    $('readout-label').textContent = paired ? viewName + ' vs reference' : viewName;
    $('readout').textContent = percent(ratio);
    $('readout').parentElement.dataset.state = ratio === 0 ? 'good' : 'changed';
    $('regions-title').textContent = view === 'reference' ? 'Original regions' : 'Changed regions';
    const container = $('regions');
    container.replaceChildren();
    if (!list.length) container.append(element('p', showingCandidate() && !Array.isArray(selected?.regions)
      ? 'Region data is unavailable for this preview.' : 'No changed regions in this screen.'));
    list.forEach((item, index) => {
      const control = button('', '');
      control.setAttribute('aria-pressed', String(!manualFocus && index === regionIndex && fit === 'focus'));
      control.append(element('span', 'Region ' + (index + 1)), element('span', item.width + ' × ' + item.height + ' px'));
      control.addEventListener('click', () => {
        manualFocus = null; regionIndex = index; fit = 'focus'; zoom = 1; $('zoom').value = '1';
        resetScroll(); render(); settleProof();
        $('regions').querySelector('button[aria-pressed="true"]')?.focus({ preventScroll: true });
      });
      container.append(control);
    });
    updateDecisionSelection();
    setReveal(reveal);
  }
  function settleProof(candidateOnly = false) {
    if (reduced.matches || view !== 'compare' || typeof Element.prototype.animate !== 'function') return;
    const epoch = motionEpoch;
    const images = [$('context-image'), $('paired-reference'), $('paired-build')];
    Promise.all(images.map(image => image.decode().catch(() => null))).then(() => {
      if (epoch !== motionEpoch || reduced.matches || view !== 'compare') return;
      const crops = candidateOnly ? [document.querySelector('#paired-build').parentElement]
        : [...document.querySelectorAll('.paired-crop')];
      crops.forEach(crop => {
        crop.getAnimations().forEach(animation => animation.cancel());
        crop.animate([{ opacity: .65, clipPath: 'inset(0 0 0 7%)' }, { opacity: 1, clipPath: 'inset(0 0 0 0)' }],
          { duration: 260, easing: 'cubic-bezier(.2,.75,.25,1)' });
      });
    });
  }
  function resetScroll() { $('stage-scroll').scrollTo(0, 0); }
  function selectScreen(index) {
    screenIndex = index; screenSelect.value = String(index); regionIndex = 0; manualFocus = null;
    if (view === 'candidate' && !candidate()) view = 'actual';
    if (!candidate()) compareTarget = 'actual';
    updateScreenStrip();
    fit = regions().length || manualFocus ? 'focus' : 'full';
    stop(); resetScroll(); render(); settleProof();
  }
  function selectView(next) {
    const screen = current();
    const anchor = fit === 'focus' ? manualFocus || regions(screen)[regionIndex]?.focus : null;
    stop(); view = next;
    if (next === 'actual') compareTarget = 'actual';
    if (next === 'candidate') compareTarget = 'candidate';
    if (next === 'reference' || next === 'difference' || next === 'compare') overlay = false;
    const list = regions(screen);
    if (anchor) {
      const match = list.findIndex(item => ['x', 'y', 'width', 'height'].every(key => item.focus?.[key] === anchor[key]));
      regionIndex = match < 0 ? 0 : match;
      manualFocus = match < 0 ? anchor : null;
      fit = 'focus';
    } else {
      manualFocus = null; regionIndex = 0; fit = 'full';
    }
    resetScroll(); render(); settleProof();
  }
  function setData(items, outcomes, live = false, checkedAt = null) {
    if (!items.length) return;
    const previousName = live && liveLoaded ? current()?.name : null;
    if (live) liveLoaded = true;
    screens = items; decisions = outcomes; candidateIndex = Math.max(0, decisions.findIndex(item => item.accepted));
    view = 'compare'; compareTarget = 'actual'; overlay = false; zoom = 1; $('zoom').value = '1';
    $('source-label').textContent = live
      ? (checkedAt ? 'Live · ' + new Date(checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Live check')
      : 'Baseline sample';
    delete bench.dataset.loading;
    screenSelect.replaceChildren();
    items.forEach((screen, index) => { const option = element('option', nameOf(screen.name)); option.value = String(index); screenSelect.append(option); });
    buildScreenStrip();
    const worst = items.reduce((best, item, index) => item.ratio > items[best].ratio ? index : best, 0);
    const previous = items.findIndex(item => item.name === previousName);
    const initial = previous < 0 ? worst : previous;
    selectScreen(initial);
    renderDecisions();
  }
  function inspectCandidate(index) {
    candidateIndex = index;
    const decision = decisions[index];
    const relevant = decision.regressions?.[0] || decision.improvements?.[0] || decision.screens?.[0]?.name;
    const target = screens.findIndex(screen => screen.name === relevant);
    screenIndex = target < 0 ? 0 : target; screenSelect.value = String(screenIndex);
    updateScreenStrip();
    view = 'compare'; compareTarget = 'candidate'; overlay = false; regionIndex = 0; zoom = 1; $('zoom').value = '1';
    manualFocus = regions().length ? null : screens[screenIndex]?.regions?.[0]?.focus || null;
    fit = regions().length || manualFocus ? 'focus' : 'full'; stop(); resetScroll(); render(); settleProof(true);
    const title = $('proof-title'); title.tabIndex = -1; title.focus({ preventScroll: true });
    bench.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'start' });
  }
  function updateDecisionSelection() {
    $('decisions').querySelectorAll('[data-candidate-index]').forEach(row => {
      const active = compareTarget === 'candidate' && Number(row.dataset.candidateIndex) === candidateIndex;
      row.dataset.selected = String(active);
      const inspect = row.querySelector('button');
      if (inspect) {
        inspect.setAttribute('aria-pressed', String(active));
        inspect.textContent = active ? 'Inspecting' : 'Inspect';
      }
    });
  }
  function candidateImpact(decision, scale) {
    const comparisons = (decision.screens || []).flatMap(preview => {
      const baseline = screens.find(screen => screen.name === preview.name);
      return baseline && Number.isFinite(baseline.ratio) && Number.isFinite(preview.ratio)
        ? [{ name: preview.name, before: baseline.ratio, after: preview.ratio }] : [];
    });
    if (!comparisons.length) return null;
    const impact = element('div', null, 'candidate-impact');
    const caption = element('div', null, 'impact-caption');
    caption.append(element('span', 'Before', 'impact-legend-before'),
      element('span', 'Preview', 'impact-legend-after'),
      element('span', 'Scale ' + percent(scale), 'impact-scale'));
    impact.append(caption);
    comparisons.forEach(({ name, before, after }) => {
      const screen = element('div', null, 'impact-screen');
      screen.dataset.change = after < before ? 'better' : after > before ? 'worse' : 'same';
      const track = element('span', null, 'impact-track');
      track.setAttribute('aria-hidden', 'true');
      const previous = element('span', null, 'impact-before');
      const next = element('span', null, 'impact-after');
      previous.style.width = Math.max(0, Math.min(100, before / scale * 100)) + '%';
      next.style.width = Math.max(0, Math.min(100, after / scale * 100)) + '%';
      track.append(previous, next);
      const value = element('span', percent(before) + ' → ' + percent(after), 'impact-value');
      value.setAttribute('aria-label', 'Before ' + percent(before) + ', preview ' + percent(after));
      screen.append(element('span', nameOf(name), 'impact-name'), track, value);
      impact.append(screen);
    });
    return impact;
  }
  function renderDecisions() {
    const target = $('decisions'); target.replaceChildren();
    if (!decisions.length) { target.append(element('p', 'No candidates were evaluated.')); return; }
    const ratios = [...screens.map(screen => screen.ratio), ...decisions.flatMap(decision =>
      (decision.screens || []).map(screen => screen.ratio))].filter(value => Number.isFinite(value) && value >= 0);
    const scale = Math.max(0, ...ratios) || 1;
    decisions.forEach((decision, index) => {
      const row = element('div', null, 'decision-row');
      row.dataset.candidateIndex = String(index);
      const heading = element('div', null, 'decision-heading');
      const title = element('span', decision.name, 'decision-name');
      const outcome = element('span', decision.accepted ? 'Accepted' : 'Rejected', 'outcome');
      outcome.dataset.state = decision.accepted ? 'accepted' : 'rejected';
      const reason = decision.regressions?.length ? 'Worsens ' + decision.regressions.map(nameOf).join(', ')
        : decision.improvements?.length ? 'Improves ' + decision.improvements.map(nameOf).join(', ')
        : decision.error ? 'Preview failed' : 'No improvement';
      const detail = element('span', reason, 'decision-detail');
      heading.append(title, outcome, detail);
      if (decision.screens?.length) {
        const inspect = button('Inspect'); inspect.setAttribute('aria-label', 'Inspect ' + decision.name);
        inspect.addEventListener('click', () => inspectCandidate(index)); heading.append(inspect);
      }
      row.append(heading);
      const impact = candidateImpact(decision, scale);
      if (impact) row.append(impact);
      target.append(row);
    });
    updateDecisionSelection();
  }
  function verificationReceipt(verification) {
    const screens = verification?.screens;
    const keys = ['beforeRatio', 'previewRatio', 'verifiedRatio'];
    if (!Array.isArray(screens) || !screens.length || !screens.every(screen =>
      typeof screen?.name === 'string' && keys.every(key =>
        Number.isFinite(screen[key]) && screen[key] >= 0 && screen[key] <= 1))) return null;
    const scale = Math.max(...screens.flatMap(screen => keys.map(key => screen[key]))) || 1;
    const receipt = element('section', null, 'verification-receipt');
    receipt.append(element('h3', 'Verification result'),
      element('p', 'Pixel differences from the reference, measured on the same scale.', 'verification-intro'));
    const list = element('div', null, 'verification-screens');
    screens.forEach(screen => {
      const row = element('div', null, 'verification-screen');
      const heading = element('div', null, 'verification-screen-heading');
      heading.append(element('h4', nameOf(screen.name)));
      if (typeof screen.verifiedImageUrl === 'string' && screen.verifiedImageUrl) {
        const imageLink = link('View verified screen', screen.verifiedImageUrl);
        imageLink.className = 'verification-image';
        imageLink.target = '_blank';
        imageLink.rel = 'noopener';
        const image = element('img');
        image.src = screen.verifiedImageUrl;
        image.alt = 'Verified ' + nameOf(screen.name) + ' screen';
        image.loading = 'lazy';
        imageLink.replaceChildren(image, element('span', 'Open screen'));
        imageLink.setAttribute('aria-label', 'View verified ' + nameOf(screen.name) + ' screen');
        heading.append(imageLink);
      }
      row.append(heading);
      const stages = element('div', null, 'verification-stages');
      keys.forEach((key, index) => {
        const stage = element('div', null, 'verification-stage');
        stage.dataset.stage = ['before', 'preview', 'verified'][index];
        const label = element('span', ['Before', 'Preview', 'Verified'][index], 'verification-label');
        const value = element('strong', percent(screen[key]), 'verification-value');
        const track = element('span', null, 'verification-track');
        track.setAttribute('aria-hidden', 'true');
        const bar = element('i');
        bar.style.width = (screen[key] / scale * 100) + '%';
        track.append(bar); stage.append(label, value, track); stages.append(stage);
      });
      row.append(stages); list.append(row);
    });
    receipt.append(list);
    return receipt;
  }
  function renderCssDiff(baseline, css) {
    const blocks = [];
    for (const screen of baseline || []) {
      for (const diag of screen.styleDiagnostics || []) {
        const mismatches = (diag.properties || []).filter(prop => prop.matches === false);
        if (!mismatches.length) continue;
        const block = element('div', null, 'diff-block');
        const head = element('div', null, 'diff-head');
        head.append(element('strong', diag.selector), element('span', nameOf(screen.name) + ' · node ' + diag.nodeId));
        const rows = element('div', null, 'diff-rows');
        for (const prop of mismatches) {
          const fromVal = Array.isArray(prop.actualValues) && prop.actualValues.length ? prop.actualValues[0] : 'unknown';
          const toVal = prop.normalizedExpected || prop.expected;
          const del = element('div', null, 'diff-line del');
          del.append(element('span', '-'), element('span', `${prop.name}: ${fromVal};`));
          const add = element('div', null, 'diff-line add');
          add.append(element('span', '+'), element('span', `${prop.name}: ${toVal};`));
          rows.append(del, add);
        }
        block.append(head, rows);
        blocks.push(block);
      }
    }
    if (blocks.length) {
      const list = element('div', null, 'diff-list');
      list.append(...blocks);
      return list;
    }
    if (css) {
      const fallback = element('pre', css);
      return fallback;
    }
    return null;
  }
  function applyAction(url, css, demo = false, baseline = []) {
    const section = $('patch-section');
    const target = $('application'); target.replaceChildren();
    const shortcut = $('review-fix');
    const applyStep = $('loop-apply-step');
    shortcut.hidden = !url; shortcut.textContent = 'Review fix';
    if (applyStep) { applyStep.dataset.state = url ? 'pending' : 'done'; applyStep.textContent = url ? 'Apply & verify' : 'In sync'; }
    const panel = element('div', null, 'apply-panel');
    const diff = renderCssDiff(baseline, css);
    if (diff) panel.append(diff);
    if (css && diff && diff.tagName !== 'PRE') {
      const details = element('details'); details.append(element('summary', 'View raw patch'), element('pre', css)); panel.append(details);
    }
    if (url) {
      const footer = element('div', null, 'apply-footer');
      const initialNote = demo ? 'Apply this patch in the sandbox and re-verify against both screens. Reset restores the drift.'
        : 'Apply this patch to the configured stylesheet and re-verify the running app.';
      const note = element('p', initialNote);
      const actions = element('div', null, 'apply-actions'), review = button('Apply & verify', 'primary');
      review.dataset.reviewFocus = 'true';
      actions.append(review); footer.append(note, actions); panel.append(footer);
      review.addEventListener('click', () => {
        if (operation) return;
        const confirm = button('Confirm apply', 'primary'), cancel = button('Cancel');
        confirm.dataset.reviewFocus = 'true';
        note.textContent = demo ? 'ReleaseLens will recheck the preview and verify the patched sandbox before keeping it.'
          : 'ReleaseLens will recheck the preview, write the stylesheet, and verify the app. Failed verification rolls back.';
        actions.replaceChildren(confirm, cancel); confirm.focus();
        cancel.addEventListener('click', () => { note.textContent = initialNote; actions.replaceChildren(review); review.focus(); });
        confirm.addEventListener('click', async () => {
          if (operation) return;
          setOperation('apply'); note.textContent = 'Applying and verifying…';
          try {
            const result = await request(url, { method: 'POST' });
            note.textContent = (demo ? 'Patch applied and verified in sandbox. Click Check now to inspect the fixed build.' : 'Patch applied and verified.') + (result.warning ? ' ' + result.warning : '');
            $('source-label').textContent = 'Before application';
            if (demo) $('demo-reset').hidden = false;
            if (applyStep) { applyStep.dataset.state = 'done'; applyStep.textContent = 'Applied & verified'; }
            const receipt = verificationReceipt(result.verification);
            if (receipt) panel.insertBefore(receipt, footer);
            const status = receipt || note;
            status.tabIndex = -1; status.dataset.reviewFocus = 'true';
            shortcut.textContent = receipt ? 'View verification' : 'View application status';
            actions.replaceChildren();
            if (result.verificationUrl) actions.append(link('Verification report', result.verificationUrl));
            if (result.reportUrl) actions.append(link('Rechecked report', result.reportUrl));
            status.focus({ preventScroll: true });
          } catch (error) {
            note.textContent = 'Could not confirm the result. Click Check now before retrying. ' + error.message;
            note.tabIndex = -1; note.dataset.reviewFocus = 'true';
            shortcut.textContent = 'View application status';
            const recheck = button('Check again');
            recheck.addEventListener('click', () => run.click()); actions.replaceChildren(recheck);
            note.focus({ preventScroll: true });
          } finally { setOperation(null); }
        });
      });
    }
    if (panel.childElementCount) { target.append(panel); if (section) section.hidden = false; }
    else if (section) section.hidden = true;
  }
  $('review-fix').addEventListener('click', () => {
    if (operation) return;
    const target = $('application').querySelector('[data-review-focus]');
    if (!target) return;
    target.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'center' });
    target.focus({ preventScroll: true });
  });
  function loadSample(data) {
    const items = data.screens.map(screen => ({ ...screen, candidates: data.decisions.flatMap((decision, index) => {
      const item = decision.screens.find(entry => entry.name === screen.name);
      return item ? [{ ...item, index, name: decision.name, accepted: decision.accepted }] : [];
    }) }));
    setData(items, data.decisions);
  }
  screenSelect.addEventListener('change', () => selectScreen(Number(screenSelect.value)));
  viewButtons.forEach(node => node.addEventListener('click', () => selectView(node.dataset.view)));
  fitButtons.forEach(node => node.addEventListener('click', () => {
    fit = node.dataset.fit; zoom = 1; $('zoom').value = '1'; stop(); resetScroll(); render();
  }));
  $('zoom').addEventListener('change', event => {
    zoom = Number(event.target.value);
    if (view === 'compare' && zoom > 1) view = compareTarget;
    render();
    requestAnimationFrame(() => {
      const scroll = $('stage-scroll');
      scroll.scrollTo((scroll.scrollWidth - scroll.clientWidth) / 2, (scroll.scrollHeight - scroll.clientHeight) / 2);
    });
  });
  $('ink-toggle').addEventListener('click', () => { inkEnabled = !inkEnabled; render(); });
  $('region-toggle').addEventListener('click', () => { regionsEnabled = !regionsEnabled; render(); });
  if (document.fullscreenEnabled && bench.requestFullscreen) {
    present.hidden = false;
    present.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement === bench) await document.exitFullscreen();
        else await bench.requestFullscreen();
      } catch { notice('Presentation mode is unavailable in this browser.'); }
    });
    document.addEventListener('fullscreenchange', () => {
      const active = document.fullscreenElement === bench;
      present.textContent = active ? 'Exit fullscreen' : 'Fullscreen';
      present.setAttribute('aria-pressed', String(active));
      if (current()) render();
    });
  }
  const map = $('context-sheet');
  function focusAt(x, y) {
    const screen = current();
    const scale = screen.pixelRatio || 1;
    const width = Math.min(screen.width, Math.max(Math.round(screen.width * .45), 200 * scale));
    const height = Math.min(screen.height, Math.max(Math.round(screen.height * .22), 110 * scale));
    return { x: Math.max(0, Math.min(screen.width - width, Math.round(x - width / 2))),
      y: Math.max(0, Math.min(screen.height - height, Math.round(y - height / 2))), width, height };
  }
  function pointOnMap(event) {
    const box = map.getBoundingClientRect(), screen = current();
    return focusAt((event.clientX - box.left) / box.width * screen.width,
      (event.clientY - box.top) / box.height * screen.height);
  }
  function previewMapFocus(focus) {
    const marker = $('context-region'), screen = current();
    marker.hidden = false;
    for (const [property, value, dimension] of [['left', focus.x, screen.width], ['top', focus.y, screen.height],
      ['width', focus.width, screen.width], ['height', focus.height, screen.height]]) {
      marker.style[property] = (value / dimension * 100) + '%';
    }
  }
  function commitMapFocus(focus) {
    manualFocus = focus; fit = 'focus'; zoom = 1; $('zoom').value = '1'; resetScroll(); render(); settleProof();
  }
  map.addEventListener('pointerdown', event => {
    if (!current() || event.button !== 0) return;
    event.preventDefault(); map.focus({ preventScroll: true });
    mapDrag = { id: event.pointerId, focus: pointOnMap(event) };
    map.setPointerCapture(event.pointerId); previewMapFocus(mapDrag.focus);
  });
  map.addEventListener('pointermove', event => {
    if (mapDrag?.id !== event.pointerId) return;
    mapDrag.focus = pointOnMap(event); previewMapFocus(mapDrag.focus);
  });
  map.addEventListener('pointerup', event => {
    if (mapDrag?.id !== event.pointerId) return;
    const focus = mapDrag.focus; mapDrag = null; commitMapFocus(focus);
  });
  map.addEventListener('lostpointercapture', () => { if (mapDrag) { mapDrag = null; render(); } });
  map.addEventListener('keydown', event => {
    if (!current()) return;
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!directions[event.key]) return;
    event.preventDefault();
    const screen = current(), previous = manualFocus || regions()[regionIndex]?.focus;
    const center = previous ? [previous.x + previous.width / 2, previous.y + previous.height / 2] : [screen.width / 2, screen.height / 2];
    const [dx, dy] = directions[event.key], step = event.shiftKey ? .1 : .025;
    commitMapFocus(focusAt(center[0] + dx * screen.width * step, center[1] + dy * screen.height * step));
  });
  map.addEventListener('click', event => {
    if (event.detail === 0 && current()) {
      const screen = current(); commitMapFocus(manualFocus || focusAt(screen.width / 2, screen.height / 2));
    }
  });
  const densityPick = $('density-pick');
  function inspectDensity(x, y) {
    const screen = current();
    if (!screen) return;
    if (view !== 'compare') compareTarget = showingCandidate() ? 'candidate' : 'actual';
    view = 'compare'; overlay = false; stop();
    commitMapFocus(focusAt(x * screen.width, y * screen.height));
    $('stage').scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'nearest' });
  }
  densityPick.addEventListener('click', event => {
    const bounds = densityPick.getBoundingClientRect();
    const x = event.detail ? (event.clientX - bounds.left) / bounds.width : Number(densityPick.dataset.x);
    const y = event.detail ? (event.clientY - bounds.top) / bounds.height : Number(densityPick.dataset.y);
    inspectDensity(x, y);
  });
  densityPick.addEventListener('keydown', event => {
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!directions[event.key] || !current()) return;
    event.preventDefault();
    const screen = current(), center = manualFocus
      ? [(manualFocus.x + manualFocus.width / 2) / screen.width, (manualFocus.y + manualFocus.height / 2) / screen.height]
      : [Number(densityPick.dataset.x), Number(densityPick.dataset.y)];
    const [dx, dy] = directions[event.key], step = event.shiftKey ? .1 : .025;
    inspectDensity(Math.max(0, Math.min(1, center[0] + dx * step)), Math.max(0, Math.min(1, center[1] + dy * step)));
  });
  $('overlay-toggle').addEventListener('click', () => {
    stop(); overlay = !overlay; if (overlay && view === 'compare') view = compareTarget;
    setReveal(50); render();
  });
  $('reveal').addEventListener('input', event => { stop(); setReveal(Number(event.target.value)); });
  $('play-reveal').addEventListener('click', () => {
    if (animation) { stop(); return; }
    if (reduced.matches) { setReveal(reveal < 50 ? 100 : 0); return; }
    $('play-reveal').textContent = 'Stop reveal'; let start;
    function tick(time) {
      if (start === undefined) start = time;
      const progress = Math.min(1, (time - start) / 1600);
      setReveal((1 - Math.cos(progress * Math.PI * 2)) * 50);
      if (progress < 1) animation = requestAnimationFrame(tick);
      else { animation = 0; $('play-reveal').textContent = 'Play reveal'; }
    }
    animation = requestAnimationFrame(tick);
  });
  function pointerReveal(event) {
    const bounds = frame.getBoundingClientRect();
    setReveal((event.clientX - bounds.left) / bounds.width * 100);
  }
  frame.addEventListener('pointerdown', event => {
    if (!overlay) return;
    stop(); pointer = event.pointerId; frame.setPointerCapture(pointer); pointerReveal(event);
  });
  frame.addEventListener('pointermove', event => { if (pointer === event.pointerId) pointerReveal(event); });
  frame.addEventListener('lostpointercapture', () => { pointer = null; });
  reduced.addEventListener('change', () => { if (reduced.matches) stop(); });
  let rehearsalController = null;
  const cancelRehearsal = $('cancel-rehearsal'), rehearsalClock = $('rehearsal-clock');
  cancelRehearsal.addEventListener('click', () => {
    if (!rehearsalController) return;
    cancelRehearsal.disabled = true;
    cancelRehearsal.textContent = 'Canceling…';
    rehearsalController.abort();
  });
  function applyCheckData(data) {
    setData(data.visuals, data.attempts.map(item => ({ ...item, regressions: item.decision?.regressions || [],
      improvements: item.decision?.improvements || [] })), true, data.checkedAt);
    const report = $('report-link'); report.href = data.reportUrl; report.hidden = false;
    applyAction(data.applyUrl, data.patch, data.demoApply, data.baseline);
  }
  run.addEventListener('click', async () => {
    if (operation) return;
    stop(); setOperation('check'); run.setAttribute('aria-busy', 'true'); run.textContent = 'Checking…'; notice('');
    rehearsalController = new AbortController();
    const started = Date.now();
    const updateClock = () => {
      const seconds = Math.floor((Date.now() - started) / 1000);
      $('rehearsal-elapsed').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    };
    updateClock(); rehearsalClock.hidden = false; cancelRehearsal.hidden = false;
    cancelRehearsal.disabled = false; cancelRehearsal.textContent = 'Cancel';
    const clock = setInterval(updateClock, 1000);
    try {
      const data = await request('/check', { method: 'POST', signal: rehearsalController.signal });
      applyCheckData(data);
    } catch (error) {
      notice(rehearsalController.signal.aborted ? 'Check canceled. Previous results remain visible.'
        : 'Check failed. Previous results remain visible. ' + error.message);
    } finally {
      clearInterval(clock); rehearsalController = null;
      const restoreFocus = document.activeElement === cancelRehearsal;
      cancelRehearsal.hidden = true; rehearsalClock.hidden = true;
      setOperation(null); run.removeAttribute('aria-busy');
      run.innerHTML = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 3 11 7-11 7V3Z" fill="currentColor"/></svg>Check now';
      if (restoreFocus) run.focus();
    }
  });
  async function health() {
    try {
      const data = await request('/status'); $('service').dataset.state = 'ok';
      const connector = data.connector?.status === 'connected' ? 'Figma connected'
        : data.connector?.status === 'restricted' ? 'Figma restricted'
        : data.connector?.status === 'available' ? 'Figma not connected' : null;
      $('service-text').textContent = connector ? `Live · ${connector}` : 'Live';
      $('demo-reset').hidden = !data.demoApplied;
    } catch { $('service').dataset.state = 'error'; $('service-text').textContent = 'Service unavailable'; }
  }
  $('demo-reset').addEventListener('click', async () => {
    if (operation) return;
    const reset = $('demo-reset');
    setOperation('reset'); notice('');
    try {
      await request('/demo/reset', { method: 'POST' });
      reset.hidden = true; $('report-link').hidden = true; $('application').replaceChildren();
      if ($('patch-section')) $('patch-section').hidden = true;
      $('review-fix').hidden = true;
      $('source-label').textContent = 'Previous check';
    } catch (error) { notice('Could not reset state: ' + error.message); return; }
    finally { setOperation(null); }
    run.click();
  });
  let trendScreen = '';
  let redrawTrend = null;
  const narrowTrend = window.matchMedia('(max-width:760px)');
  narrowTrend.addEventListener('change', () => redrawTrend?.());
  function historyTrend(entries) {
    const runs = entries.slice(0, 20).filter(entry => Number.isFinite(Date.parse(entry.at)))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const names = [...new Set(runs.flatMap(run => (Array.isArray(run.baseline) ? run.baseline : [])
      .filter(screen => typeof screen?.name === 'string' && screen.name.length &&
        Number.isFinite(screen.ratio) && screen.ratio >= 0 && screen.ratio <= 1)
      .map(screen => screen.name)))].sort();
    if (!names.length) return null;
    if (!names.includes(trendScreen)) trendScreen = names.includes(current()?.name) ? current().name : names[0];
    const section = element('section', null, 'history-trend');
    const heading = element('div', null, 'trend-heading');
    heading.append(element('h3', 'Reported difference over time'));
    const label = element('label', 'Screen ', 'trend-select');
    const select = element('select');
    names.forEach(name => {
      const option = element('option', nameOf(name)); option.value = name; select.append(option);
    });
    select.value = trendScreen; label.append(select); heading.append(label); section.append(heading);
    const plot = element('div', null, 'trend-plot');
    const summary = element('div', null, 'trend-summary');
    section.append(plot, summary);
    const svgNode = (tag, attrs) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
      return node;
    };
    function draw() {
      trendScreen = select.value;
      const points = runs.map(run => {
        const matches = (Array.isArray(run.baseline) ? run.baseline : []).filter(screen =>
          screen?.name === trendScreen && Number.isFinite(screen.ratio) && screen.ratio >= 0 && screen.ratio <= 1);
        return { at: run.at, reportUrl: run.reportUrl, ratio: matches.length === 1 ? matches[0].ratio : null };
      });
      const measured = points.filter(point => point.ratio !== null);
      const scale = Math.max(0, ...measured.map(point => point.ratio)) || .01;
      const chartWidth = narrowTrend.matches ? 320 : 640;
      const svg = svgNode('svg', { class: 'trend-chart', viewBox: '0 0 ' + chartWidth + ' 140', role: 'group' });
      const description = points.map(point => new Date(point.at).toLocaleString() + ': ' +
        (point.ratio === null ? 'no measurement' : percent(point.ratio))).join('; ');
      svg.setAttribute('aria-label', nameOf(trendScreen) + ', reported pixel differences. ' + description);
      for (let i = 0; i < 4; i++) {
        const y = 12 + i * 36;
        svg.append(svgNode('line', { class: 'trend-grid', x1: 10, x2: chartWidth - 10, y1: y, y2: y }));
      }
      const plotted = points.map((point, index) => ({
        ...point, x: points.length === 1 ? chartWidth / 2 : 10 + index * (chartWidth - 20) / (points.length - 1),
        y: point.ratio === null ? null : 120 - point.ratio / scale * 108,
      }));
      plotted.forEach((point, index) => {
        const previous = plotted[index - 1];
        if (point.y !== null && previous && previous.y !== null) {
          svg.append(svgNode('line', { class: 'trend-line', x1: previous.x, y1: previous.y, x2: point.x, y2: point.y }));
        }
      });
      const last = plotted.findLastIndex(point => point.y !== null);
      plotted.forEach((point, index) => {
        if (point.y === null) return;
        const dot = svgNode('circle', {
          class: 'trend-point', cx: point.x, cy: point.y, r: index === last ? 5 : 4,
          'data-latest': index === last,
        });
        if (typeof point.reportUrl === 'string') {
          const text = new Date(point.at).toLocaleString() + ', ' + percent(point.ratio);
          const anchor = svgNode('a', { href: point.reportUrl, class: 'trend-link', 'aria-label': 'Open report for ' + text });
          const title = svgNode('title', {}); title.textContent = text;
          const target = svgNode('circle', { cx: point.x, cy: point.y, r: 10, fill: 'transparent' });
          anchor.append(title, target, dot); svg.append(anchor);
        } else svg.append(dot);
      });
      const axis = element('div', null, 'trend-axis');
      const sameDay = new Date(points[0].at).toLocaleDateString() === new Date(points.at(-1).at).toLocaleDateString();
      const date = value => sameDay
        ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : new Date(value).toLocaleDateString();
      axis.append(element('span', date(points[0].at)));
      if (points.length > 1) axis.append(element('span', date(points.at(-1).at)));
      const graphic = element('div', null, 'trend-graphic');
      const ticks = element('div', null, 'trend-y-axis');
      ticks.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 4; i++) ticks.append(element('span', percent(scale * (1 - i / 3))));
      graphic.append(ticks, svg);
      plot.replaceChildren(graphic, axis);
      const latest = last >= 0 ? plotted[last] : null;
      summary.replaceChildren(
        element('strong', latest ? 'Latest measurement ' + percent(latest.ratio) : 'No measurements'),
        element('span', 'Each point is a saved run. Select it to open the report. Gaps mean no measurement.'),
        element('span', 'Reported ratios are grouped by screen name. Capture settings may differ between runs.'),
      );
    }
    select.addEventListener('change', draw);
    redrawTrend = draw;
    draw();
    return section;
  }
  async function watch() {
    if (!$('watch')) return;
    $('refresh').disabled = true;
    try {
      const [{ heartbeat }, state, history] = await Promise.all([request('/agent/status'), request('/agent'), request('/agent/history')]);
      $('heartbeat').textContent = !heartbeat ? 'No heartbeat recorded' : heartbeat.stale ? 'Heartbeat is stale'
        : heartbeat.phase === 'stopped' ? 'Agent stopped' : heartbeat.consecutiveFailures ? 'Last check failed'
        : heartbeat.phase === 'checking' ? 'Checking screens' : 'Waiting for next check';
      const summary = $('watch-summary'); summary.replaceChildren();
      if (state.reportUrl) summary.append(link('Latest report', state.reportUrl));
      if (state.lastApplied?.reportUrl) summary.append(link('Last verification', state.lastApplied.reportUrl));
      const list = $('history'); list.replaceChildren();
      if (!history.entries.length) list.append(element('p', 'No saved cycles yet.'));
      const trend = historyTrend(history.entries);
      if (trend) list.append(trend);
      const older = element('details', null, 'older-history');
      older.append(element('summary', 'Show earlier runs'));
      for (const [index, entry] of history.entries.entries()) {
        const row = element('div', null, 'history-row');
        row.append(element('span', new Date(entry.at).toLocaleString()), element('span', entry.accepted || 'No accepted candidate'),
          link('Report', entry.reportUrl));
        if (entry.verificationUrl) row.append(link('Verification', entry.verificationUrl));
        if (index < 5) list.append(row);
        else older.append(row);
      }
      if (history.entries.length > 5) list.append(older);
    } catch (error) { $('heartbeat').textContent = 'Watch status unavailable: ' + error.message; }
    finally { $('refresh').disabled = false; }
  }
  $('refresh')?.addEventListener('click', watch);
  stop(); health(); watch();
  request('/latest').then(data => { if (!liveLoaded) applyCheckData(data); })
    .catch(() => request('/console/assets/sample.json').then(data => { if (!liveLoaded) loadSample(data); })
      .catch(error => { if (!liveLoaded) notice('Could not load check data: ' + error.message); }));
})();
