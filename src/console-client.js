(() => {
  const $ = id => document.getElementById(id);
  const stage = $('stage'), frame = $('capture-frame'), image = $('capture-image');
  const bench = $('bench'), present = $('present');
  const overlayImage = $('reference-overlay'), run = $('run');
  const viewButtons = [...document.querySelectorAll('button[data-view]')];
  const fitButtons = [...document.querySelectorAll('button[data-fit]')];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let screens = [], decisions = [], baselineData = [], referencesData = [];
  let screenIndex = 0, candidateIndex = 0, regionIndex = 0;
  let view = 'actual', compareTarget = 'actual', fit = 'full', zoom = 1, overlay = true, reveal = 50;
  let animation = 0, pointer = null, manualFocus = null, mapDrag = null, liveLoaded = false, motionEpoch = 0, operation = null;
  let inkEnabled = false, inkRevision = 0, regionsEnabled = false;
  let magnifierEnabled = false, magnifierVisible = false, magnifierKeyboard = false;
  let magnifierPoint = { x: .5, y: .5 };
  const inkCache = new Map();
  const scanCache = new Map();
  let scanRevision = 0, scanData = null;
  const densityColumns = 48, densityRows = 28;
  const playIcon = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 4 10 6-10 6V4Z" fill="currentColor"/></svg>';

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }
  function nameOf(name) { return name ? name[0].toUpperCase() + name.slice(1) : 'Screen'; }
  function percent(value) { return Number.isFinite(value) ? (value * 100).toFixed(3) + '%' : '—'; }
  function shortPercent(value) { return Number.isFinite(value) ? (value * 100).toFixed(2) + '%' : '—'; }
  function link(text, href) { const node = element('a', text); node.href = href; return node; }
  function button(text, className = 'ghost-btn') {
    const node = element('button', text, className); node.type = 'button'; return node;
  }

  /* Linked Magnifier (Compare view) */
  const pairedCaptures = $('paired-captures'), magnifierToggle = $('magnifier-toggle');
  const pairedImages = [$('paired-reference'), $('paired-build')];
  const linkedLenses = pairedImages.map(img => {
    const lens = element('div', null, 'linked-lens');
    lens.setAttribute('aria-hidden', 'true'); lens.dataset.visible = 'false';
    const magnified = element('img', null, 'linked-lens-image');
    magnified.alt = ''; magnified.draggable = false;
    lens.append(magnified, element('span', null, 'linked-lens-crosshair'));
    img.parentElement.append(lens);
    return { lens, magnified, image: img, crop: img.parentElement };
  });
  function drawMagnifier() {
    if (!magnifierEnabled || !magnifierVisible || view !== 'compare') {
      linkedLenses.forEach(({ lens }) => { lens.dataset.visible = 'false'; });
      return;
    }
    const geometry = linkedLenses.map(({ image: img, crop }) => {
      const rect = crop.getBoundingClientRect();
      return { image: img.getBoundingClientRect(), left: rect.left + crop.clientLeft,
        top: rect.top + crop.clientTop, width: crop.clientWidth, height: crop.clientHeight };
    });
    if (geometry.some(g => !g.width || !g.height || !g.image.width || !g.image.height)) {
      linkedLenses.forEach(({ lens }) => { lens.dataset.visible = 'false'; });
      return;
    }
    const size = Math.min(124, ...geometry.flatMap(g => [g.width, g.height]));
    const radius = size / 2;
    const minX = Math.max(...geometry.map(g => radius / g.width));
    const minY = Math.max(...geometry.map(g => radius / g.height));
    const x = Math.max(minX, Math.min(1 - minX, magnifierPoint.x));
    const y = Math.max(minY, Math.min(1 - minY, magnifierPoint.y));
    magnifierPoint = { x, y };
    linkedLenses.forEach(({ lens, magnified, image: img }, index) => {
      const g = geometry[index], localX = x * g.width, localY = y * g.height;
      const sourceX = g.left + localX - g.image.left, sourceY = g.top + localY - g.image.top;
      lens.style.setProperty('--lens-size', size + 'px');
      lens.style.left = localX + 'px'; lens.style.top = localY + 'px';
      if (img.getAttribute('src') && magnified.src !== img.src) magnified.src = img.src;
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
  linkedLenses.forEach(({ crop, image: img }) => {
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
    img.addEventListener('load', drawMagnifier);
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
  document.addEventListener('keydown', event => {
    if (magnifierEnabled && event.key === 'Escape') { event.preventDefault(); closeMagnifier(); }
  });
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => {
      drawMagnifier();
      syncScanlineHeight();
    });
    linkedLenses.forEach(({ crop }) => observer.observe(crop));
  } else window.addEventListener('resize', () => { drawMagnifier(); syncScanlineHeight(); });
  function syncScanlineHeight() {
    const buildCrop = $('paired-build')?.parentElement;
    const spine = $('scanline-spine');
    if (!buildCrop || !spine) return;
    const h = buildCrop.getBoundingClientRect().height;
    if (h > 40) spine.style.setProperty('--spine-height', Math.round(h) + 'px');
  }

  /* Core state helpers */
  function notice(text) { $('notice').textContent = text || ''; $('notice').hidden = !text; }
  function current() { return screens[screenIndex]; }
  function candidate(screen = current()) { return screen?.candidates?.[candidateIndex] ?? null; }
  function showingCandidate() { return view === 'candidate' || (view === 'compare' && compareTarget === 'candidate') || (overlay && compareTarget === 'candidate'); }
  function regions(screen = current()) {
    const selected = candidate(screen);
    if (showingCandidate()) return Array.isArray(selected?.regions) ? selected.regions : [];
    return Array.isArray(screen?.regions) ? screen.regions : [];
  }
  function pairedSource(screen = current()) {
    const selected = candidate(screen);
    return compareTarget === 'candidate' && selected ? selected.image : screen.actual;
  }
  function source(screen = current()) {
    const selected = candidate(screen);
    if (view === 'reference') return screen.reference;
    if (view === 'difference') return compareTarget === 'candidate' && selected ? selected.difference : screen.difference;
    if (view === 'candidate' && selected) return selected.image;
    if (overlay && compareTarget === 'candidate' && selected) return selected.image;
    return screen.actual;
  }
  function stop() {
    if (animation) { cancelAnimationFrame(animation); animation = 0; }
    $('play-reveal').textContent = 'Play';
  }
  function setReveal(value) {
    reveal = Math.max(0, Math.min(100, value));
    stage.style.setProperty('--reveal', reveal + '%');
    $('reveal').value = String(Math.round(reveal));
    $('reveal-value').textContent = Math.round(reveal) + '%';
    let divider = frame.querySelector('.reveal-divider');
    if (overlay && !divider) {
      divider = element('div', null, 'reveal-divider');
      divider.setAttribute('aria-hidden', 'true');
      frame.querySelector('.capture-pixels').append(divider);
    }
    if (divider) divider.hidden = !overlay;
  }
  function resetScroll() { $('stage-scroll').scrollTo(0, 0); }
  function setOperation(name) {
    operation = name;
    run.disabled = Boolean(name);
    if ($('demo-reset')) $('demo-reset').disabled = Boolean(name);
    if ($('refresh')) $('refresh').disabled = Boolean(name);
  }
  async function request(path, options) {
    const response = await fetch(path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed (' + response.status + ')');
    return data;
  }

  /* Pixel density / difference ink cache */
  function inkImage(url) {
    if (!inkCache.has(url)) {
      const work = new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const data = pixels.data, density = new Float32Array(densityColumns * densityRows);
          for (let i = 0; i < data.length; i += 4) {
            const changed = data[i] > 200 && data[i + 1] < 80 && data[i + 2] < 80 && data[i + 3] > 0;
            if (changed) {
              const px = (i / 4) % canvas.width, py = Math.floor((i / 4) / canvas.width);
              const col = Math.min(densityColumns - 1, Math.floor(px * densityColumns / canvas.width));
              const row = Math.min(densityRows - 1, Math.floor(py * densityRows / canvas.height));
              density[row * densityColumns + col]++;
              data[i] = 220; data[i + 1] = 38; data[i + 2] = 38; data[i + 3] = 210;
            } else {
              data[i + 3] = 0;
            }
          }
          ctx.putImageData(pixels, 0, 0);
          canvas.density = density;
          resolve(canvas);
        };
        img.onerror = reject;
        img.src = url;
      });
      inkCache.set(url, work);
      if (inkCache.size > 16) inkCache.delete(inkCache.keys().next().value);
      work.catch(() => inkCache.delete(url));
    }
    return inkCache.get(url);
  }
  function setImageGeometry(target, screen, focus) {
    if (!focus) {
      target.style.width = '100%'; target.style.height = '100%';
      target.style.left = '0'; target.style.top = '0';
      return;
    }
    target.style.width = (screen.width / focus.width * 100) + '%';
    target.style.height = (screen.height / focus.height * 100) + '%';
    target.style.left = (-focus.x / focus.width * 100) + '%';
    target.style.top = (-focus.y / focus.height * 100) + '%';
  }
  function renderDensity(screen) {
    const epoch = motionEpoch, figure = $('density-figure'), canvas = $('density-map'), pick = $('density-pick');
    const selected = candidate(screen), candidateView = showingCandidate();
    const url = candidateView ? selected?.difference : screen.difference;
    const ratio = candidateView ? selected?.ratio : screen.ratio;
    figure.hidden = !url;
    if (figure.hidden) return;
    pick.disabled = true;
    const draw = density => {
      if (epoch !== motionEpoch) return;
      const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height, margin = 8;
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
        ctx.fillStyle = '#64748b'; ctx.font = '20px "Instrument Sans", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('No changed pixels', w / 2, h / 2 + 7);
      } else {
        const dx = (w - 2 * margin) / densityColumns, dy = (h - 2 * margin) / densityRows;
        density.forEach((count, index) => {
          if (!count) return;
          const strength = Math.sqrt(count / max);
          ctx.fillStyle = 'rgba(220,38,38,' + (.38 + .62 * strength) + ')';
          ctx.beginPath();
          ctx.arc(margin + (index % densityColumns + .5) * dx,
            margin + (Math.floor(index / densityColumns) + .5) * dy, Math.min(dx, dy) * .48 * strength, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    };
    if (!ratio) draw(null);
    else inkImage(url).then(s => draw(s.density)).catch(() => {});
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
    canvases.forEach(c => { c.hidden = true; });
    if (!allowed || !inkEnabled || !url || !ratio) return;
    inkImage(url).then(s => {
      if (revision !== inkRevision) return;
      const canvas = paired ? canvases[0] : canvases[1];
      canvas.width = s.width; canvas.height = s.height;
      canvas.getContext('2d').drawImage(s, 0, 0);
      setImageGeometry(canvas, screen, focus); canvas.hidden = false;
    }).catch(() => {});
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
      const measured = inkImage(url).then(s => {
        const pixels = s.getContext('2d').getImageData(box.x, box.y, box.width, box.height).data;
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
      control.disabled = false;
    }).catch(() => {});
  }
  function updateScanline(visible) {
    if (!scanData) return;
    const control = $('scanline-control'), container = $('paired-captures');
    const ratio = Number(control.value) / 100;
    container.style.setProperty('--scanline', (ratio * 100) + '%');
    if (visible) {
      container.dataset.scanline = 'active';
      const idx = Math.min(scanData.rows.length - 1, Math.floor(ratio * scanData.rows.length));
      $('trace-readout').textContent = 'Row ' + (scanData.top + idx) + ' · ' + scanData.rows[idx] + ' px';
      $('trace-readout').hidden = false; $('proof-coordinates').hidden = true;
    } else {
      delete container.dataset.scanline;
      $('trace-readout').hidden = true; $('proof-coordinates').hidden = false;
    }
  }
  const scanControl = $('scanline-control');
  const scrub = event => {
    const rect = scanControl.getBoundingClientRect();
    if (!rect.height) return;
    scanControl.value = String(Math.max(0, Math.min(100, (event.clientY - rect.top) / rect.height * 100)));
    updateScanline(true);
  };
  scanControl.addEventListener('pointerenter', scrub);
  scanControl.addEventListener('pointermove', scrub);
  scanControl.addEventListener('pointerleave', () => updateScanline(false));
  scanControl.addEventListener('input', () => updateScanline(true));
  scanControl.addEventListener('blur', () => updateScanline(false));

  /* Region Outlines */
  function renderRegionOutlines(screen, focus) {
    const toggle = $('region-toggle'), list = regions(screen);
    const available = list.length > 0 && view !== 'reference';
    toggle.disabled = !available;
    if (!available) regionsEnabled = false;
    toggle.setAttribute('aria-pressed', String(Boolean(available && regionsEnabled)));
    const hosts = [frame.querySelector('.capture-pixels'), $('paired-build').parentElement];
    hosts.forEach(host => host.querySelectorAll('.region-overlay').forEach(el => el.remove()));
    if (!available || !regionsEnabled) return;
    const box = focus || { x: 0, y: 0, width: screen.width, height: screen.height };
    const activeHosts = view === 'compare' ? [hosts[1]] : [hosts[0]];
    activeHosts.forEach(host => {
      const layer = element('div', null, 'region-overlay');
      list.forEach((item, index) => {
        const el = element('div', null, 'region-outline');
        el.dataset.selected = String(!manualFocus && index === regionIndex);
        el.style.left = ((item.x - box.x) / box.width * 100) + '%';
        el.style.top = ((item.y - box.y) / box.height * 100) + '%';
        el.style.width = (item.width / box.width * 100) + '%';
        el.style.height = (item.height / box.height * 100) + '%';
        el.append(element('span', String(index + 1), 'region-outline-label'));
        layer.append(el);
      });
      host.append(layer);
    });
  }

  /* Inline Topbar Screen Tabs */
  function buildScreenStrip() {
    const strip = $('screen-strip'); strip.replaceChildren();
    screens.forEach((screen, index) => {
      const tile = button('', 'screen-tile');
      tile.dataset.screenIndex = String(index);
      tile.append(element('span', null, 'screen-dot'), element('span', nameOf(screen.name)), element('small', shortPercent(screen.ratio)));
      tile.addEventListener('click', () => selectScreen(index));
      strip.append(tile);
    });
  }
  function updateScreenStrip() {
    const activeCand = showingCandidate();
    $('screen-strip').querySelectorAll('button').forEach((tile, index) => {
      const screen = screens[index];
      if (!screen) return;
      const val = activeCand ? (candidate(screen)?.ratio ?? screen.ratio) : screen.ratio;
      tile.setAttribute('aria-pressed', String(index === screenIndex));
      tile.dataset.impact = val === 0 ? 'better' : 'worse';
      tile.querySelector('small').textContent = shortPercent(val);
    });
  }

  function selectScreen(index) {
    screenIndex = index; regionIndex = 0; manualFocus = null; zoom = 1; $('zoom').value = '1';
    stop(); resetScroll(); render();
  }
  function selectView(next) {
    stop();
    if (next === 'swipe') {
      overlay = true;
      view = compareTarget === 'candidate' && candidate() ? 'candidate' : 'actual';
    } else {
      overlay = false;
      view = next;
      if (next === 'candidate') compareTarget = 'candidate';
      else if (next === 'actual') compareTarget = 'actual';
    }
    resetScroll(); render();
  }

  /* Main Render */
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
    const paired = view === 'compare';
    stage.dataset.view = view;
    stage.dataset.overlay = String(overlay);
    $('proof-layout').hidden = !paired;
    $('stage-scroll').hidden = paired;
    $('reveal-tools').hidden = !overlay;
    $('proof-coordinates').textContent = focus
      ? (manualFocus ? 'Selection' : 'Region ' + (regionIndex + 1)) + ' · ' + focus.x + ', ' + focus.y + ' · ' + focus.width + ' × ' + focus.height + ' px'
      : screen.width + ' × ' + screen.height + ' px';
    if (focus) {
      const box = focus;
      $('stage-ruler').children[0].textContent = box.x + ' px';
      $('stage-ruler').children[1].textContent = (box.x + Math.round(box.width / 2)) + ' px';
      $('stage-ruler').children[2].textContent = (box.x + box.width) + ' px';
    } else {
      $('stage-ruler').children[0].textContent = '0 px';
      $('stage-ruler').children[1].textContent = Math.round(screen.width / 2) + ' px';
      $('stage-ruler').children[2].textContent = screen.width + ' px';
    }

    const activeViewKey = overlay ? 'swipe' : view;
    viewButtons.forEach(btn => {
      if (btn.dataset.view === 'candidate') {
        btn.hidden = !selected;
        btn.textContent = selected?.accepted ? 'Fix preview' : 'Candidate';
      }
      btn.setAttribute('aria-pressed', String(btn.dataset.view === activeViewKey));
    });
    fitButtons.forEach(btn => {
      btn.disabled = view === 'compare' && !list.length && !manualFocus;
      btn.setAttribute('aria-pressed', String(btn.dataset.fit === fit));
    });

    if (paired) {
      const box = focus || { x: 0, y: 0, width: screen.width, height: screen.height };
      pairedCaptures.style.setProperty('--crop-aspect', String(box.width / box.height));
      $('paired-reference').src = screen.reference;
      $('paired-build').src = pairedSource(screen);
      setImageGeometry($('paired-reference'), screen, focus);
      setImageGeometry($('paired-build'), screen, focus);
      $('paired-label').textContent = compareTarget === 'candidate' && selected ? selected.name : 'Live build';
    } else {
      image.src = source(screen);
      image.alt = nameOf(screen.name) + ' · ' + (showingCandidate() && selected ? selected.name : view);
    }
    overlayImage.src = screen.reference;
    setImageGeometry(image, screen, focus);
    setImageGeometry(overlayImage, screen, focus);
    $('swipe-target-label').textContent = compareTarget === 'candidate' && selected ? selected.name : 'Live build';

    const contextSheet = $('context-sheet'), marker = $('context-region');
    contextSheet.style.setProperty('--context-aspect', String(screen.width / screen.height));
    $('context-image').src = paired ? pairedSource(screen) : source(screen);
    marker.hidden = !focus;
    if (focus) {
      marker.style.left = (focus.x / screen.width * 100) + '%';
      marker.style.top = (focus.y / screen.height * 100) + '%';
      marker.style.width = (focus.width / screen.width * 100) + '%';
      marker.style.height = (focus.height / screen.height * 100) + '%';
    }

    const ratio = view === 'reference' ? 0 : showingCandidate() && selected ? selected.ratio : screen.ratio;
    $('readout').textContent = percent(ratio);
    $('readout').parentElement.parentElement.dataset.state = ratio === 0 ? 'good' : 'changed';
    $('readout-label').textContent = showingCandidate() && selected ? 'preview diff' : 'diff';
    const deltaEl = $('readout-delta');
    if (showingCandidate() && selected && Number.isFinite(screen.ratio)) {
      const pp = (selected.ratio - screen.ratio) * 100;
      deltaEl.textContent = (pp > 0 ? '+' : '') + pp.toFixed(2) + ' pp';
      deltaEl.dataset.worse = String(pp > 0.0001);
      deltaEl.hidden = false;
    } else deltaEl.hidden = true;

    const wrap = $('regions-wrap'), rHost = $('regions');
    rHost.replaceChildren();
    wrap.hidden = !list.length;
    list.forEach((item, index) => {
      const btn = button('');
      btn.setAttribute('aria-pressed', String(!manualFocus && index === regionIndex && fit === 'focus'));
      btn.append(element('span', 'R' + (index + 1)), element('span', item.width + '×' + item.height));
      btn.addEventListener('click', () => {
        manualFocus = null; regionIndex = index; fit = 'focus'; zoom = 1; $('zoom').value = '1';
        resetScroll(); render();
      });
      rHost.append(btn);
    });

    syncMagnifier();
    renderRegionOutlines(screen, focus);
    renderInk(screen, focus);
    renderDensity(screen);
    renderScanline(screen, focus);
    requestAnimationFrame(syncScanlineHeight);
    updateDecisionSelection();
    setReveal(reveal);
  }

  function setData(items, outcomes, live = false, checkedAt = null, baseline = [], references = []) {
    if (!items.length) return;
    const prevName = live && liveLoaded ? current()?.name : null;
    if (live) liveLoaded = true;
    screens = items; decisions = outcomes; baselineData = baseline; referencesData = references;
    candidateIndex = Math.max(0, decisions.findIndex(item => item.accepted));
    overlay = true; view = 'actual'; compareTarget = 'actual'; fit = 'full'; zoom = 1; $('zoom').value = '1';
    $('source-label').textContent = live
      ? (checkedAt ? new Date(checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Live')
      : 'Baseline';
    delete bench.dataset.loading;
    buildScreenStrip();
    const worst = items.reduce((best, item, index) => item.ratio > items[best].ratio ? index : best, 0);
    const prev = items.findIndex(item => item.name === prevName);
    selectScreen(prev < 0 ? worst : prev);
    renderDecisions();
  }

  /* Candidates Gate inside Right Dock */
  function updateDecisionSelection() {
    $('decisions').querySelectorAll('[data-candidate-index]').forEach(row => {
      const active = showingCandidate() && Number(row.dataset.candidateIndex) === candidateIndex;
      row.dataset.selected = String(active);
      row.setAttribute('aria-pressed', String(active));
    });
  }
  function renderDecisions() {
    const host = $('decisions'); host.replaceChildren();
    if (!decisions.length) { host.append(element('p', 'No candidates.', 'apply-note')); return; }
    const scale = Math.max(0.01, ...decisions.flatMap(d => (d.screens || []).map(s => s.ratio || 0)), ...screens.map(s => s.ratio || 0));
    decisions.forEach((decision, index) => {
      const row = element('button', null, 'decision-row');
      row.type = 'button';
      row.dataset.candidateIndex = String(index);
      row.dataset.selected = String(showingCandidate() && index === candidateIndex);
      const left = element('div');
      const top = element('div', null, 'decision-top');
      top.append(element('span', decision.name, 'decision-name'));
      const outcome = element('span', decision.accepted ? 'Accepted' : 'Rejected', 'outcome');
      outcome.dataset.state = decision.accepted ? 'accepted' : 'rejected';
      top.append(outcome);
      const detailText = decision.regressions?.length ? 'Worsens ' + decision.regressions.map(nameOf).join(', ')
        : decision.improvements?.length ? 'Fixes ' + decision.improvements.map(nameOf).join(', ')
        : decision.error || 'No change';
      left.append(top, element('div', detailText, 'decision-reason'));

      const meter = element('div', null, 'decision-meter');
      const targetScreen = (decision.screens || []).find(s => s.name === current()?.name) || decision.screens?.[0];
      const baseRatio = screens.find(s => s.name === targetScreen?.name)?.ratio ?? 0;
      const afterRatio = targetScreen?.ratio ?? baseRatio;
      const track = element('div', null, 'mini-track');
      const fill = element('div', null, 'mini-fill' + (afterRatio > baseRatio ? ' bad' : ''));
      fill.style.width = Math.max(afterRatio > 0 ? 4 : 0, Math.min(100, afterRatio / scale * 100)) + '%';
      track.append(fill);
      meter.append(track, element('span', shortPercent(baseRatio) + ' → ' + shortPercent(afterRatio), 'mini-val'));
      row.append(left, meter);
      row.addEventListener('click', () => {
        if (showingCandidate() && candidateIndex === index) {
          compareTarget = 'actual';
          if (view === 'candidate') view = 'actual';
        } else {
          candidateIndex = index;
          compareTarget = 'candidate';
          const rel = decision.regressions?.[0] || decision.improvements?.[0];
          const tIdx = screens.findIndex(s => s.name === rel);
          if (tIdx >= 0 && tIdx !== screenIndex) { screenIndex = tIdx; regionIndex = 0; manualFocus = null; }
        }
        render();
      });
      host.append(row);
    });
  }

  /* Compact CSS Changes Diff inside Right Dock */
  function renderCssDiff(baseline, css) {
    const groups = [];
    for (const screen of baseline || []) {
      for (const diag of screen.styleDiagnostics || []) {
        const mismatches = (diag.properties || []).filter(prop => prop.matches === false);
        if (mismatches.length) groups.push({ screen: screen.name, selector: diag.selector, mismatches });
      }
    }
    const meta = $('patch-meta');
    if (meta) meta.textContent = groups.length ? groups.length + (groups.length === 1 ? ' rule' : ' rules') : (css ? 'patch' : '');
    if (!groups.length && !css) return null;
    if (!groups.length) {
      const box = element('div', null, 'code-diff');
      const line = element('div', null, 'code-line add');
      line.append(element('span', '+'), element('span', css));
      box.append(line);
      return box;
    }
    const box = element('div', null, 'code-diff');
    groups.forEach(group => {
      const block = element('div', null, 'code-block');
      block.dataset.clickable = 'true';
      const open = element('div', null, 'code-line ctx');
      const selSpan = element('span', group.selector + ' {');
      const tag = element('span', nameOf(group.screen), 'code-tag');
      open.append(selSpan, tag);
      block.append(open);
      for (const prop of group.mismatches) {
        const fromVal = Array.isArray(prop.actualValues) && prop.actualValues.length ? prop.actualValues[0] : 'unknown';
        const toVal = prop.normalizedExpected || prop.expected;
        const del = element('div', null, 'code-line del');
        del.append(element('span', '-'), element('span', `  ${prop.name}: ${fromVal};`));
        const add = element('div', null, 'code-line add');
        add.append(element('span', '+'), element('span', `  ${prop.name}: ${toVal};`));
        block.append(del, add);
      }
      const close = element('div', null, 'code-line ctx');
      close.append(element('span', '}'));
      block.append(close);
      block.addEventListener('click', () => {
        const idx = screens.findIndex(s => s.name === group.screen);
        if (idx >= 0) selectScreen(idx);
      });
      box.append(block);
    });
    return box;
  }

  function verificationReceipt(data) {
    if (!data?.screens?.length) return null;
    const receipt = element('div', null, 'verification-receipt');
    receipt.append(element('h3', 'Applied & verified'));
    const list = element('div', null, 'verification-screens');
    const scale = Math.max(0.01, ...data.screens.flatMap(s => [s.beforeRatio, s.previewRatio, s.verifiedRatio]));
    data.screens.forEach(screen => {
      const row = element('div', null, 'verification-screen');
      const head = element('div', null, 'verification-screen-heading');
      head.append(element('h4', nameOf(screen.name)));
      if (screen.verifiedImageUrl) {
        const a = link('View capture', screen.verifiedImageUrl);
        a.className = 'verification-image';
        head.append(a);
      }
      row.append(head);
      const stages = element('div', null, 'verification-stages');
      [['beforeRatio', 'Before', 'before'], ['previewRatio', 'Preview', 'preview'], ['verifiedRatio', 'Verified', 'verified']].forEach(([k, label, stageKey]) => {
        const st = element('div', null, 'verification-stage'); st.dataset.stage = stageKey;
        const bar = element('i'); bar.style.width = (screen[k] / scale * 100) + '%';
        const track = element('span', null, 'verification-track'); track.append(bar);
        st.append(element('span', label, 'verification-label'), element('strong', percent(screen[k]), 'verification-value'), track);
        stages.append(st);
      });
      row.append(stages); list.append(row);
    });
    receipt.append(list);
    return receipt;
  }

  function applyAction(url, css, demo = false, baseline = []) {
    const patchSection = $('patch-section'), cssDiff = $('css-diff');
    const headerActions = $('patch-actions'), appBox = $('application');
    headerActions.replaceChildren(); appBox.replaceChildren(); appBox.hidden = true;
    cssDiff.replaceChildren();
    const diff = renderCssDiff(baseline, css);
    if (diff) { cssDiff.append(diff); patchSection.hidden = false; }
    else patchSection.hidden = true;
    if (!url) return;
    const applyBtn = button('Apply & verify', 'primary');
    headerActions.append(applyBtn);
    applyBtn.addEventListener('click', () => {
      if (operation) return;
      const confirm = button('Confirm', 'primary'), cancel = button('Cancel', 'ghost-btn');
      headerActions.replaceChildren(confirm, cancel); confirm.focus();
      cancel.addEventListener('click', () => { headerActions.replaceChildren(applyBtn); applyBtn.focus(); });
      confirm.addEventListener('click', async () => {
        if (operation) return;
        setOperation('apply');
        appBox.hidden = false;
        appBox.replaceChildren(element('p', 'Applying and verifying…', 'apply-note'));
        try {
          const result = await request(url, { method: 'POST' });
          appBox.replaceChildren();
          const receipt = verificationReceipt(result.verification);
          if (receipt) appBox.append(receipt);
          else appBox.append(element('p', demo ? 'Verified in sandbox.' : 'Applied and verified.', 'apply-note'));
          headerActions.replaceChildren();
          if (result.verificationUrl) headerActions.append(link('Report', result.verificationUrl));
          health();
        } catch (error) {
          appBox.replaceChildren(element('p', 'Apply failed: ' + error.message, 'apply-note'));
          const retry = button('Check again', 'ghost-btn');
          retry.addEventListener('click', () => run.click());
          headerActions.replaceChildren(retry);
        } finally { setOperation(null); }
      });
    });
  }

  /* Event bindings */
  viewButtons.forEach(btn => btn.addEventListener('click', () => selectView(btn.dataset.view)));
  fitButtons.forEach(btn => btn.addEventListener('click', () => {
    fit = btn.dataset.fit; zoom = 1; $('zoom').value = '1'; stop(); resetScroll(); render();
  }));
  $('zoom').addEventListener('change', event => {
    zoom = Number(event.target.value);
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
      } catch { notice('Fullscreen unavailable.'); }
    });
    document.addEventListener('fullscreenchange', () => {
      const active = document.fullscreenElement === bench;
      present.setAttribute('aria-pressed', String(active));
      present.lastChild.textContent = active ? 'Exit' : 'Fullscreen';
      if (current()) render();
    });
  }

  /* Screen map & Pixel density focus */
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
    marker.style.left = (focus.x / screen.width * 100) + '%';
    marker.style.top = (focus.y / screen.height * 100) + '%';
    marker.style.width = (focus.width / screen.width * 100) + '%';
    marker.style.height = (focus.height / screen.height * 100) + '%';
  }
  function commitMapFocus(focus) {
    manualFocus = focus; fit = 'focus'; zoom = 1; $('zoom').value = '1'; resetScroll(); render();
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
  const densityPick = $('density-pick');
  densityPick.addEventListener('click', event => {
    const screen = current(); if (!screen) return;
    const b = densityPick.getBoundingClientRect();
    const x = event.detail ? (event.clientX - b.left) / b.width : Number(densityPick.dataset.x);
    const y = event.detail ? (event.clientY - b.top) / b.height : Number(densityPick.dataset.y);
    commitMapFocus(focusAt(x * screen.width, y * screen.height));
  });

  /* Swipe drag & Play */
  $('reveal').addEventListener('input', event => { stop(); setReveal(Number(event.target.value)); });
  $('play-reveal').addEventListener('click', () => {
    if (animation) { stop(); return; }
    if (reduced.matches) { setReveal(reveal < 50 ? 90 : 10); return; }
    $('play-reveal').textContent = 'Stop';
    const startVal = reveal;
    const phase0 = Math.acos(Math.max(-1, Math.min(1, 1 - startVal / 50)));
    let start;
    function tick(time) {
      if (start === undefined) start = time;
      const progress = Math.min(1, (time - start) / 1800);
      setReveal((1 - Math.cos(phase0 + progress * Math.PI * 2)) * 50);
      if (progress < 1) animation = requestAnimationFrame(tick);
      else { animation = 0; $('play-reveal').textContent = 'Play'; }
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

  /* Run live check */
  let checkController = null;
  const cancelBtn = $('cancel-check'), checkClock = $('check-clock');
  cancelBtn.addEventListener('click', () => {
    if (!checkController) return;
    cancelBtn.disabled = true; cancelBtn.textContent = 'Canceling…';
    checkController.abort();
  });
  function applyCheckData(data) {
    setData(data.visuals, data.attempts.map(item => ({ ...item, regressions: item.decision?.regressions || [],
      improvements: item.decision?.improvements || [] })), true, data.checkedAt, data.baseline, data.references);
    const report = $('report-link'); report.href = data.reportUrl; report.hidden = false;
    applyAction(data.applyUrl, data.patch, data.demoApply, data.baseline);
  }
  run.addEventListener('click', async () => {
    if (operation) return;
    stop(); setOperation('check'); run.setAttribute('aria-busy', 'true'); run.textContent = 'Checking…'; notice('');
    checkController = new AbortController();
    const started = Date.now();
    const updateClock = () => {
      const s = Math.floor((Date.now() - started) / 1000);
      $('check-elapsed').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    };
    updateClock(); checkClock.hidden = false; cancelBtn.hidden = false; cancelBtn.disabled = false; cancelBtn.textContent = 'Cancel';
    const clock = setInterval(updateClock, 1000);
    try {
      const data = await request('/check', { method: 'POST', signal: checkController.signal });
      applyCheckData(data);
    } catch (error) {
      notice(checkController.signal.aborted ? 'Check canceled.' : 'Check failed: ' + error.message);
    } finally {
      clearInterval(clock); checkController = null;
      cancelBtn.hidden = true; checkClock.hidden = true;
      setOperation(null); run.removeAttribute('aria-busy');
      run.innerHTML = playIcon + 'Check now';
    }
  });
  async function health() {
    try {
      const data = await request('/status');
      $('service').dataset.state = 'ok';
      const conn = data.connector?.status === 'connected' ? 'Figma connected'
        : data.connector?.status === 'restricted' ? 'Figma restricted'
        : data.connector?.status === 'available' ? 'Figma offline' : 'Live';
      $('service-text').textContent = conn;
      $('demo-reset').hidden = !data.demoApplied;
    } catch {
      $('service').dataset.state = 'error';
      $('service-text').textContent = 'Offline';
    }
  }
  $('demo-reset').addEventListener('click', async () => {
    if (operation) return;
    setOperation('reset'); notice('');
    try {
      await request('/demo/reset', { method: 'POST' });
      $('demo-reset').hidden = true; $('report-link').hidden = true;
      $('application').replaceChildren(); $('application').hidden = true;
      $('patch-section').hidden = true;
    } catch (error) { notice('Reset failed: ' + error.message); return; }
    finally { setOperation(null); }
    run.click();
  });

  /* Watch history */
  let trendScreen = '', redrawTrend = null;
  const narrowTrend = window.matchMedia('(max-width: 720px)');
  narrowTrend.addEventListener('change', () => { if (redrawTrend) redrawTrend(); });
  function svgNode(tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
    return node;
  }
  function historyTrend(entries) {
    const runs = [...entries].reverse();
    const names = [...new Set(runs.flatMap(r => (r.baseline || []).map(s => s?.name).filter(Boolean)))];
    if (!names.length) return null;
    if (!names.includes(trendScreen)) trendScreen = names[0];
    const section = element('div', null, 'history-trend');
    const head = element('div', null, 'trend-heading');
    head.append(element('h3', 'Drift over time'));
    const label = element('label', 'Screen ', 'trend-select');
    const select = element('select');
    names.forEach(n => { const o = element('option', nameOf(n)); o.value = n; select.append(o); });
    select.value = trendScreen; label.append(select); head.append(label);
    const plot = element('div', null, 'trend-plot');
    const summary = element('div', null, 'trend-summary');
    section.append(head, plot, summary);
    function draw() {
      trendScreen = select.value;
      const points = runs.map(r => {
        const m = (r.baseline || []).filter(s => s?.name === trendScreen && Number.isFinite(s.ratio));
        return { at: r.at, reportUrl: r.reportUrl, ratio: m.length === 1 ? m[0].ratio : null };
      });
      const measured = points.filter(p => p.ratio !== null);
      const scale = Math.max(0, ...measured.map(p => p.ratio)) || .01;
      const w = narrowTrend.matches ? 320 : 960;
      const svg = svgNode('svg', { class: 'trend-chart', viewBox: '0 0 ' + w + ' 148', role: 'img', 'aria-label': nameOf(trendScreen) + ' drift history' });
      for (let i = 0; i < 4; i++) svg.append(svgNode('line', { class: 'trend-grid', x1: 8, x2: w - 8, y1: 12 + i * 38, y2: 12 + i * 38 }));
      const plotted = points.map((p, i) => ({ ...p, x: points.length === 1 ? w / 2 : 8 + i * (w - 16) / (points.length - 1),
        y: p.ratio === null ? null : 126 - p.ratio / scale * 114 }));
      plotted.forEach((p, i) => {
        const prev = plotted[i - 1];
        if (p.y !== null && prev && prev.y !== null) svg.append(svgNode('line', { class: 'trend-line', x1: prev.x, y1: prev.y, x2: p.x, y2: p.y }));
      });
      const last = plotted.findLastIndex(p => p.y !== null);
      plotted.forEach((p, i) => {
        if (p.y === null) return;
        const dot = svgNode('circle', { class: 'trend-point', cx: p.x, cy: p.y, r: i === last ? 5 : 4, 'data-latest': i === last });
        if (p.reportUrl) {
          const a = svgNode('a', { href: p.reportUrl, class: 'trend-link' });
          const t = svgNode('title', {}); t.textContent = new Date(p.at).toLocaleString() + ' · ' + percent(p.ratio);
          a.append(t, svgNode('circle', { cx: p.x, cy: p.y, r: 10, fill: 'transparent' }), dot);
          svg.append(a);
        } else svg.append(dot);
      });
      const axis = element('div', null, 'trend-axis');
      const fmt = v => new Date(v).toLocaleDateString();
      axis.append(element('span', fmt(points[0].at)));
      if (points.length > 1) axis.append(element('span', fmt(points.at(-1).at)));
      const graphic = element('div', null, 'trend-graphic');
      const ticks = element('div', null, 'trend-y-axis'); ticks.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 4; i++) ticks.append(element('span', percent(scale * (1 - i / 3))));
      graphic.append(ticks, svg);
      plot.replaceChildren(graphic, axis);
      summary.textContent = last >= 0 ? 'Latest ' + percent(plotted[last].ratio) : '';
    }
    select.addEventListener('change', draw);
    redrawTrend = draw; draw();
    return section;
  }
  async function watch() {
    if (!$('watch')) return;
    $('refresh').disabled = true;
    try {
      const [{ heartbeat }, state, history] = await Promise.all([request('/agent/status'), request('/agent'), request('/agent/history')]);
      $('heartbeat').textContent = !heartbeat ? 'No heartbeat' : heartbeat.stale ? 'Paused (stale heartbeat)'
        : heartbeat.phase === 'checking' ? 'Checking' : 'Watching';
      const summary = $('watch-summary'); summary.replaceChildren();
      if (state.reportUrl) summary.append(link('Latest report', state.reportUrl));
      if (state.lastApplied?.reportUrl) summary.append(link('Last verification', state.lastApplied.reportUrl));
      const list = $('history'); list.replaceChildren();
      if (!history.entries.length) { list.append(element('p', 'No saved checks.', 'history-row')); return; }
      const trend = historyTrend(history.entries);
      if (trend) list.append(trend);
      const older = element('details', null, 'older-history');
      older.append(element('summary', 'Earlier runs'));
      for (const [i, entry] of history.entries.entries()) {
        const row = element('div', null, 'history-row');
        row.append(element('span', new Date(entry.at).toLocaleString()), element('span', entry.accepted || 'Clean'), link('Report', entry.reportUrl));
        if (entry.verificationUrl) row.append(link('Verification', entry.verificationUrl));
        (i < 5 ? list : older).append(row);
      }
      if (history.entries.length > 5) list.append(older);
    } catch (error) { $('heartbeat').textContent = 'Unavailable: ' + error.message; }
    finally { $('refresh').disabled = false; }
  }
  $('refresh')?.addEventListener('click', watch);

  /* Load latest live check first, fall back to sample only on fresh instance */
  function loadSample(data) {
    const items = data.screens.map(s => ({ ...s, candidates: data.decisions.flatMap((d, idx) => {
      const m = d.screens.find(e => e.name === s.name);
      return m ? [{ ...m, index: idx, name: d.name, accepted: d.accepted }] : [];
    }) }));
    setData(items, data.decisions, false, null, [], []);
  }
  health(); watch();
  request('/latest').then(data => { if (!liveLoaded) applyCheckData(data); })
    .catch(() => request('/console/assets/sample.json').then(data => { if (!liveLoaded) loadSample(data); })
      .catch(error => { if (!liveLoaded) notice('Could not load check data: ' + error.message); }));
})();
