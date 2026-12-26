(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const NLAT = ClimateMasks.nlat, NLON = ClimateMasks.nlon;
  const AGE_NAMES = { 20: 'Miocene', 34: 'Eocene-Oligocene', 56: 'Paleocene-Eocene', 66: 'End Cretaceous', 90: 'Late Cretaceous',
    120: 'Early Cretaceous', 150: 'Late Jurassic', 200: 'Triassic-Jurassic', 250: 'Permian-Triassic (Pangaea)', 300: 'Late Carboniferous',
    350: 'Early Carboniferous', 400: 'Devonian', 450: 'Late Ordovician', 500: 'Cambrian', 540: 'Ediacaran-Cambrian', 600: 'Ediacaran', 750: 'Cryogenian' };

  // ---- configurations ------------------------------------------------------------------
  const presets = {};
  for (const [k, v] of Object.entries(ClimatePresets.IDEALIZED)) presets[k] = { name: v.name, desc: v.desc, group: 'Idealized', make: () => v.make(NLAT, NLON) };
  for (const [k, v] of Object.entries(ClimateMasks.maps)) {
    presets[k] = {
      name: v.age ? `${v.age} Ma: ${AGE_NAMES[v.age] || ''}` : v.name, group: 'Earth through time',
      desc: v.age ? 'Continental crust positions (shelves count as land) from the Merdith et al. (2021) plate model.' : 'Present-day land mask.',
      make: () => { const g = new Uint8Array(NLAT * NLON); v.rows.forEach((r, j) => { for (let i = 0; i < NLON; i++) g[j * NLON + i] = r.charCodeAt(i) - 48; }); return g; }
    };
  }
  const sel = $('preset');
  for (const grp of ['Idealized', 'Earth through time']) {
    const og = document.createElement('optgroup'); og.label = grp;
    for (const [k, v] of Object.entries(presets)) if (v.group === grp) { const o = document.createElement('option'); o.value = k; o.textContent = v.name; og.appendChild(o); }
    sel.appendChild(og);
  }
  const custom = document.createElement('option'); custom.value = 'custom'; custom.textContent = 'Custom (painted)'; custom.hidden = true; sel.appendChild(custom);

  let geo = presets.aqua.make(), presetKey = 'aqua', diag = null, diagKey = null, stale = false, pinned = null, field = 'Ts', brush = -1;

  function setPreset(k) {
    presetKey = k; geo = presets[k].make(); sel.value = k; custom.hidden = true;
    $('presetDesc').textContent = presets[k].desc; markStale(); draw();
  }
  function markStale() { if (diag) stale = true; $('map').classList.toggle('stale', false); updateStatusStale(); }
  function updateStatusStale() { if (stale && !running) $('status').textContent = 'Settings changed since the last run. Press Run.'; }
  sel.onchange = () => setPreset(sel.value);

  // ---- controls ------------------------------------------------------------------------
  const fmt = {
    co2: (v) => (Math.pow(2, +v)).toFixed(Math.pow(2, +v) < 1 ? 3 : 2).replace(/\.?0+$/, '') + '×',
    solar: (v) => (+v).toFixed(1) + '%', obl: (v) => (+v).toFixed(1) + '°', oht: (v) => (+v).toFixed(2) + '×', brushSize: (v) => v
  };
  for (const id of Object.keys(fmt)) {
    const el = $(id), o = $(id + 'O'), up = () => { o.textContent = fmt[id](el.value); };
    el.addEventListener('input', () => { up(); if (id !== 'brushSize') markStale(); }); up();
  }
  $('init').onchange = markStale;
  function seg(id, cb) {
    $(id).addEventListener('click', (e) => {
      if (e.target.tagName !== 'BUTTON') return;
      [...$(id).children].forEach((b) => b.classList.toggle('on', b === e.target)); cb(e.target.dataset.v);
    });
  }
  seg('brush', (v) => { brush = +v; $('map').classList.toggle('paint', brush >= 0); if (brush >= 0) setField('geo'); });
  seg('field', (v) => { field = v; draw(); });
  function setField(v) { field = v; [...$('field').children].forEach((b) => b.classList.toggle('on', b.dataset.v === v)); draw(); }

  function params() {
    const D = ClimateModel.DEFAULTS, f = +$('oht').value;
    return { nlat: NLAT, nlon: NLON, co2: Math.pow(2, +$('co2').value), S0: D.S0 * +$('solar').value / 100, obliquity: +$('obl').value,
      init: $('init').value, Dek: D.Dek * f, Dgyre: D.Dgyre * f, Deddy: D.Deddy * f };
  }

  // ---- running -------------------------------------------------------------------------
  let worker = null, running = false;
  function setRunning(r) { running = r; $('run').disabled = r; $('stop').disabled = !r; }
  $('run').onclick = () => {
    if (!worker) { worker = new Worker('worker.js'); worker.onmessage = onMsg; }
    const years = Math.max(1, Math.min(500, +$('years').value || 60));
    diagKey = presetKey; stale = false; setRunning(true); $('bar').style.width = '0%';
    if (field === 'geo' && brush < 0) setField('Ts');
    worker.postMessage({ cmd: 'run', params: params(), geo: geo.slice(), years });
  };
  $('stop').onclick = () => worker && worker.postMessage({ cmd: 'stop' });
  function onMsg(e) {
    const m = e.data;
    if (m.type === 'stopped') { setRunning(false); $('status').textContent = 'Stopped at year ' + (diag ? diag.year : 0) + '.'; return; }
    diag = m.diag; diag.geo = null;
    $('bar').style.width = (100 * diag.year / m.years) + '%';
    const g = diag.global;
    $('status').textContent = `Year ${diag.year} of ${m.years}. Global mean ${g.Ta.toFixed(1)} °C, top-of-atmosphere imbalance ${g.imbalance.toFixed(2)} W/m².`;
    if (m.type === 'done') {
      setRunning(false);
      $('status').textContent += Math.abs(g.imbalance) > 0.3 ? ' Not yet in equilibrium: run longer.' : ' In equilibrium.';
    }
    $('pin').disabled = false; $('csv').disabled = false;
    if (m.type === 'done' || diag.year % 2 === 0) draw();
  }
  $('pin').onclick = () => { if (diag) { pinned = { d: diag, name: sel.options[sel.selectedIndex].textContent }; draw(); } };
  $('csv').onclick = () => {
    if (!diag) return;
    const rows = ['lat,air_temp_C,surface_temp_C,ice_fraction,absorbed_solar_Wm2,olr_Wm2'];
    diag.lat.forEach((l, j) => rows.push([l, diag.zTa[j], diag.zTs[j], diag.zIce[j], diag.zASR[j], diag.zOLR[j]].map((v) => (+v).toFixed(3)).join(',')));
    rows.push('', 'lat_edge,total_PW,atmosphere_PW,ocean_PW');
    diag.latE.forEach((l, j) => rows.push([l, diag.HT[j], diag.HA[j], diag.HO[j]].map((v) => (+v).toFixed(4)).join(',')));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
    a.download = 'climate_' + (diagKey || 'run') + '.csv'; a.click();
  };

  // ---- painting ------------------------------------------------------------------------
  const map = $('map'), mctx = map.getContext('2d');
  let painting = false;
  function paintAt(ev) {
    const r = map.getBoundingClientRect();
    const ci = Math.floor((ev.clientX - r.left) / r.width * NLON), cj = NLAT - 1 - Math.floor((ev.clientY - r.top) / r.height * NLAT);
    const s = +$('brushSize').value, lo = -Math.floor((s - 1) / 2), hi = Math.floor(s / 2);
    for (let dj = lo; dj <= hi; dj++) for (let di = lo; di <= hi; di++) {
      const j = cj + dj, i = ((ci + di) % NLON + NLON) % NLON;
      if (j >= 0 && j < NLAT) geo[j * NLON + i] = brush;
    }
    presetKey = 'custom'; custom.hidden = false; sel.value = 'custom'; $('presetDesc').textContent = 'Hand-painted configuration.';
    markStale(); draw();
  }
  map.addEventListener('pointerdown', (e) => { if (brush < 0) return; painting = true; map.setPointerCapture(e.pointerId); paintAt(e); });
  map.addEventListener('pointermove', (e) => { if (painting) paintAt(e); });
  map.addEventListener('pointerup', () => { painting = false; });
  map.addEventListener('pointercancel', () => { painting = false; });

  // ---- drawing -------------------------------------------------------------------------
  const TSTOPS = [[-40, [49, 54, 149]], [-25, [69, 117, 180]], [-10, [145, 191, 219]], [0, [224, 243, 248]], [10, [255, 255, 191]], [20, [254, 224, 144]], [28, [252, 141, 89]], [36, [215, 48, 39]], [44, [128, 0, 38]]];
  const RSTOPS = [[0, [255, 255, 229]], [10, [217, 240, 163]], [20, [120, 198, 121]], [35, [35, 132, 67]], [60, [0, 69, 41]]];
  function ramp(stops, v) {
    if (v <= stops[0][0]) return stops[0][1];
    for (let k = 1; k < stops.length; k++) if (v <= stops[k][0]) {
      const a = stops[k - 1], b = stops[k], t = (v - a[0]) / (b[0] - a[0]);
      return [0, 1, 2].map((c) => Math.round(a[1][c] + t * (b[1][c] - a[1][c])));
    }
    return stops[stops.length - 1][1];
  }
  const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

  function drawMap() {
    const W = map.width, H = map.height, cw = W / NLON, ch = H / NLAT;
    const show = diag && field !== 'geo';
    for (let j = 0; j < NLAT; j++) for (let i = 0; i < NLON; i++) {
      const k = j * NLON + i, x = i * cw, y = (NLAT - 1 - j) * ch;
      let c;
      if (!show) c = geo[k] === 1 ? [196, 178, 138] : [158, 202, 225];
      else if (field === 'range') c = ramp(RSTOPS, diag.TsMax[k] - diag.TsMin[k]);
      else c = ramp(TSTOPS, diag[field][k]);
      mctx.fillStyle = rgb(c); mctx.fillRect(x, y, cw + 0.5, ch + 0.5);
      if (show && field !== 'range' && diag.ice[k] > 0.02) { mctx.fillStyle = `rgba(255,255,255,${0.85 * diag.ice[k]})`; mctx.fillRect(x, y, cw + 0.5, ch + 0.5); }
      if (geo[k] === 2) { mctx.fillStyle = '#222'; mctx.fillRect(x + cw * 0.35, y, cw * 0.3, ch + 0.5); }
    }
    // coastlines
    mctx.strokeStyle = '#222'; mctx.lineWidth = 1.5; mctx.beginPath();
    for (let j = 0; j < NLAT; j++) for (let i = 0; i < NLON; i++) {
      const L = geo[j * NLON + i] === 1, x = i * cw, y = (NLAT - 1 - j) * ch;
      const e = geo[j * NLON + (i + 1) % NLON] === 1;
      if (L !== e) { mctx.moveTo(x + cw, y); mctx.lineTo(x + cw, y + ch); }
      if (j < NLAT - 1 && L !== (geo[(j + 1) * NLON + i] === 1)) { mctx.moveTo(x, y); mctx.lineTo(x + cw, y); }
    }
    mctx.stroke();
    // graticule
    mctx.strokeStyle = 'rgba(0,0,0,.18)'; mctx.lineWidth = 1; mctx.fillStyle = 'rgba(0,0,0,.6)'; mctx.font = '11px system-ui';
    mctx.beginPath();
    for (let la = -60; la <= 60; la += 30) { const y = H * (90 - la) / 180; mctx.moveTo(0, y); mctx.lineTo(W, y); mctx.fillText((la > 0 ? la + 'N' : la < 0 ? -la + 'S' : 'Eq'), 3, y - 3); }
    mctx.stroke();
    // legend
    const lg = $('legend'), lc = lg.getContext('2d'); lc.clearRect(0, 0, lg.width, lg.height);
    lc.font = '12px system-ui'; lc.fillStyle = '#444';
    if (!show) {
      [['Ocean', [158, 202, 225]], ['Land', [196, 178, 138]], ['Submerged ridge', [34, 34, 34]]].forEach((it, q) => {
        lc.fillStyle = rgb(it[1]); lc.fillRect(10 + q * 150, 8, 18, 14); lc.fillStyle = '#444'; lc.fillText(it[0], 34 + q * 150, 20);
      });
      if (!diag) lc.fillText('Press Run to simulate the climate of this configuration.', 480, 20);
    } else {
      const stops = field === 'range' ? RSTOPS : TSTOPS, v0 = stops[0][0], v1 = stops[stops.length - 1][0], x0 = 10, w = 420;
      for (let x = 0; x < w; x++) { lc.fillStyle = rgb(ramp(stops, v0 + (v1 - v0) * x / w)); lc.fillRect(x0 + x, 4, 1.5, 12); }
      lc.fillStyle = '#444'; lc.textAlign = 'center';
      for (const s of stops) lc.fillText(s[0], x0 + w * (s[0] - v0) / (v1 - v0), 30);
      lc.textAlign = 'left';
      lc.fillText(field === 'range' ? 'Seasonal range of surface temperature (K)' : (field === 'Ts' ? 'Annual-mean surface temperature (°C); white = sea ice' : 'Annual-mean surface air temperature (°C); white = sea ice'), x0 + w + 20, 16);
    }
  }

  function chart(cv, o) {
    const c = cv.getContext('2d'), W = cv.width, H = cv.height, L = 44, Rm = 10, T = 8, B = 30;
    c.clearRect(0, 0, W, H);
    let y0 = o.ymin, y1 = o.ymax;
    if (y0 == null) {
      y0 = Infinity; y1 = -Infinity;
      for (const s of o.series) for (const v of s.y) { if (v < y0) y0 = v; if (v > y1) y1 = v; }
      for (const m of o.markers || []) { if (m.y < y0) y0 = m.y; if (m.y > y1) y1 = m.y; }
      if (!isFinite(y0)) { y0 = o.dmin; y1 = o.dmax; }
      y0 = Math.min(y0, o.dmin); y1 = Math.max(y1, o.dmax);
      const pad = (y1 - y0) * 0.06; y0 -= pad; y1 += pad;
    }
    const X = (x) => L + (x + 90) / 180 * (W - L - Rm), Y = (y) => T + (y1 - y) / (y1 - y0) * (H - T - B);
    c.font = '11px system-ui'; c.fillStyle = '#667085'; c.strokeStyle = '#e3e6eb'; c.lineWidth = 1;
    const step = niceStep((y1 - y0) / 6);
    c.textAlign = 'right';
    for (let v = Math.ceil(y0 / step) * step; v <= y1 + 1e-9; v += step) {
      c.beginPath(); c.moveTo(L, Y(v)); c.lineTo(W - Rm, Y(v)); c.strokeStyle = Math.abs(v) < 1e-9 ? '#9aa3af' : '#e3e6eb'; c.stroke();
      c.fillText(+v.toFixed(2), L - 5, Y(v) + 4);
    }
    c.textAlign = 'center';
    for (let x = -90; x <= 90; x += 30) { c.beginPath(); c.moveTo(X(x), T); c.lineTo(X(x), H - B); c.strokeStyle = '#eef0f3'; c.stroke(); c.fillText(x === 0 ? 'Eq' : Math.abs(x) + (x > 0 ? 'N' : 'S'), X(x), H - B + 14); }
    for (const s of o.series) {
      c.beginPath(); c.strokeStyle = s.color; c.lineWidth = s.dash ? 1.5 : 2.2; c.setLineDash(s.dash ? [5, 4] : []);
      s.x.forEach((x, k) => { k ? c.lineTo(X(x), Y(s.y[k])) : c.moveTo(X(x), Y(s.y[k])); }); c.stroke();
    }
    c.setLineDash([]);
    for (const m of o.markers || []) {
      c.strokeStyle = m.color; c.fillStyle = '#fff'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(X(m.x), Y(m.y) - 6); c.lineTo(X(m.x) + 6, Y(m.y)); c.lineTo(X(m.x), Y(m.y) + 6); c.lineTo(X(m.x) - 6, Y(m.y)); c.closePath(); c.fill(); c.stroke();
    }
    // legend
    c.textAlign = 'left'; let lx = L + 4;
    const items = o.series.filter((s) => s.label).map((s) => ({ t: s.label, color: s.color, dash: s.dash }));
    if ((o.markers || []).length) items.push({ t: 'E&M (2009)', color: '#444', mark: true });
    for (const it of items) {
      c.strokeStyle = it.color; c.lineWidth = 2;
      if (it.mark) { c.fillStyle = '#fff'; c.beginPath(); c.moveTo(lx + 7, H - 12); c.lineTo(lx + 12, H - 7); c.lineTo(lx + 7, H - 2); c.lineTo(lx + 2, H - 7); c.closePath(); c.fill(); c.stroke(); }
      else { c.setLineDash(it.dash ? [5, 4] : []); c.beginPath(); c.moveTo(lx, H - 7); c.lineTo(lx + 16, H - 7); c.stroke(); c.setLineDash([]); }
      c.fillStyle = '#444'; c.fillText(it.t, lx + 20, H - 3); lx += 30 + c.measureText(it.t).width;
    }
  }
  function niceStep(r) { const p = Math.pow(10, Math.floor(Math.log10(r))), f = r / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; }

  function refFor() { return !stale && diagKey && EM2009.runs[diagKey] ? EM2009.runs[diagKey] : null; }

  function drawCharts() {
    const d = diag, ref = d ? refFor() : null, P = pinned && pinned.d;
    const sT = [], sH = [], sI = [], mT = [], mH = [], mI = [];
    if (P) {
      sT.push({ x: P.lat, y: P.zTa, color: '#98a2b3', dash: true, label: 'Reference: ' + pinned.name });
      sH.push({ x: P.latE, y: P.HT, color: '#98a2b3', dash: true, label: 'Ref. total' }, { x: P.latE, y: P.HO, color: '#9db8e8', dash: true, label: 'Ref. ocean' });
      sI.push({ x: P.lat, y: P.zIce, color: '#98a2b3', dash: true, label: 'Ref. ice' });
    }
    if (d) {
      sT.push({ x: d.lat, y: d.zTa, color: '#d1432f', label: 'Air' }, { x: d.lat, y: d.zTs, color: '#e9a23b', label: 'Surface' });
      sH.push({ x: d.latE, y: d.HT, color: '#1c2430', label: 'Total' }, { x: d.latE, y: d.HA, color: '#d1432f', label: 'Atmosphere' }, { x: d.latE, y: d.HO, color: '#1f6feb', label: 'Ocean' });
      sI.push({ x: d.lat, y: d.zIce, color: '#1f6feb', label: 'Ice fraction' }, { x: d.lat, y: Array.from(d.zASR, (v, j) => 1 - v / d.zSol[j]), color: '#7a5af8', label: 'Planetary albedo' });
    }
    if (ref) for (const [hn, h] of [['NH', 1], ['SH', -1]]) {
      const r = ref[hn];
      mT.push({ x: 0, y: r.Teq, color: '#d1432f' }, { x: 88 * h, y: r.Tpole, color: '#d1432f' });
      mH.push({ x: r.HTlat * h, y: r.HTmax * h, color: '#1c2430' }, { x: r.HOlat * h, y: r.HOmax * h, color: '#1f6feb' });
      if (r.iceEdge) mI.push({ x: r.iceEdge * h, y: 0.5, color: '#1f6feb' });
    }
    chart($('cT'), { series: sT, markers: mT, dmin: -20, dmax: 35 });
    chart($('cH'), { series: sH, markers: mH, dmin: -6.5, dmax: 6.5 });
    chart($('cI'), { series: sI, markers: mI, ymin: -0.03, ymax: 1.03 });
  }

  function drawStats() {
    const el = $('stats'); if (!diag) { el.innerHTML = ''; return; }
    const d = diag, g = d.global, pk = (a, h) => Math.max(...a.map((v, j) => d.latE[j] * h > 0 ? v * h : 0));
    const edge = (v) => v == null ? 'none' : v.toFixed(0) + '°';
    const items = [[g.Ta.toFixed(1) + ' °C', 'Global mean air temperature'], [g.albedo.toFixed(3), 'Planetary albedo'], [(100 * g.ice).toFixed(1) + '%', 'Ice-covered area'],
      [edge(d.iceEdge.NH) + ' / ' + edge(d.iceEdge.SH), 'Ice edge N / S'], [pk(d.HT, 1).toFixed(2) + ' / ' + pk(d.HT, -1).toFixed(2), 'Peak total transport N / S (PW)'],
      [pk(d.HO, 1).toFixed(2) + ' / ' + pk(d.HO, -1).toFixed(2), 'Peak ocean transport N / S (PW)']];
    el.innerHTML = items.map((i) => `<div class="stat"><b>${i[0]}</b><span>${i[1]}</span></div>`).join('');
  }

  function drawStone() {
    const el = $('stone'); if (!diag) { el.innerHTML = '<p class="hint">Run a simulation to fill this table.</p>'; return; }
    const ref = refFor(), d = diag;
    const pk = (h) => Math.max(...d.HT.map((v, j) => d.latE[j] * h > 0 ? v * h : 0));
    const cell = (v, r, n) => `<td>${v.toFixed(n)}${r != null ? ` <small>(${r.toFixed(n)})</small>` : ''}</td>`;
    let h = '<table><tr><th></th><th>−s₂a₀</th><th>−s₀a₂</th><th>−(2/7)s₂a₂</th><th>+i₂</th><th>Sum</th><th>1-term (PW)</th><th>4-term (PW)</th><th>Model peak (PW)</th></tr>';
    for (const [hn, hs] of [['NH', 1], ['SH', -1]]) {
      const s = d.stone[hn], r = (ref && ref[hn] && ref[hn].t1 != null) ? ref[hn] : {};
      h += `<tr><td>${hn}</td>` + cell(s.t1, r.t1, 3) + cell(s.t2, r.t2, 3) + cell(s.t3, r.t3, 3) + cell(s.t4, r.t4, 3) + cell(s.sum, r.sum, 3) +
        cell(s.oneTerm, r.one, 2) + cell(s.fourTerm, r.four, 2) + cell(pk(hs), r.realized, 2) + '</tr>';
    }
    h += '</table><p class="hint">a: planetary co-albedo, i: outgoing longwave, s: insolation; subscripts are Legendre orders (0 = mean, 2 = equator-to-pole gradient). ' +
      'The first term alone is Stone\'s estimate; the second carries the ice-albedo gradient.' + (ref ? ' Values in parentheses are from E&amp;M Table 1.' : '') + '</p>';
    el.innerHTML = h;
  }

  function draw() { drawMap(); drawCharts(); drawStats(); drawStone(); }
  setPreset('aqua');
  window.__sim = { get diag() { return diag; }, setPreset };
})();
