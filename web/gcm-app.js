(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const GRIDS = { 36: [36, 72], 48: [48, 96], 64: [64, 128], 96: [96, 144], 180: [180, 360] };
  const HAS_GPU = typeof navigator !== 'undefined' && !!navigator.gpu;
  const QS = new URLSearchParams(location.search), RES = GRIDS[QS.get('res')] ? +QS.get('res') : 36;
  const NLEV = [2, 4, 8, 12, 16, 20].includes(+QS.get('lev')) ? +QS.get('lev') : 8;
  const USE_GPU = HAS_GPU && QS.get('gpu') !== '0'; // WebGPU by default where the browser has it; ?gpu=0 forces the CPU core
  const NLAT = GRIDS[RES][0], NLON = GRIDS[RES][1], N = NLAT * NLON, DEG = Math.PI / 180;
  const AGE_NAMES = { 20: 'Miocene', 34: 'Eocene-Oligocene', 56: 'Paleocene-Eocene', 66: 'End Cretaceous', 90: 'Late Cretaceous',
    120: 'Early Cretaceous', 150: 'Late Jurassic', 200: 'Triassic-Jurassic', 250: 'Permian-Triassic (Pangaea)', 300: 'Late Carboniferous',
    350: 'Early Carboniferous', 400: 'Devonian', 450: 'Late Ordovician', 500: 'Cambrian', 540: 'Ediacaran-Cambrian', 600: 'Ediacaran', 750: 'Cryogenian' };

  // ---- configurations ------------------------------------------------------------------
  const presets = {};
  for (const [k, v] of Object.entries(ClimatePresets.IDEALIZED)) presets[k] = { name: v.name, desc: v.desc, group: 'Idealized', make: () => v.make(NLAT, NLON) };
  // continental masks: 0.5-degree land masks (modern from ETOPO relief, past ages rasterised from the
  // Merdith et al. 2021 plate polygons), aggregated by majority into each model cell; modern elevation
  // is the 1-degree mean of the ETOPO 5-minute grid
  const edCache = {};
  const edMask = (key) => edCache[key] || (edCache[key] = EarthData.decodeMask(EarthData.masks[key]));
  function sampleEDMask(key) {
    const bits = edMask(key), MF = EarthData.META, g = new Uint8Array(N), cnt = new Uint16Array(N), lnd = new Uint16Array(N);
    for (let jf = 0; jf < MF.maskNlat; jf++) {
      const j = Math.min(NLAT - 1, Math.floor((jf + 0.5) / MF.maskNlat * NLAT)), row = jf * MF.maskNlon;
      for (let i = 0; i < MF.maskNlon; i++) {
        const ii = Math.min(NLON - 1, Math.floor((i + 0.5) / MF.maskNlon * NLON)), k = j * NLON + ii;
        cnt[k]++; lnd[k] += bits[row + i];
      }
    }
    for (let k = 0; k < N; k++) g[k] = cnt[k] && lnd[k] * 2 >= cnt[k] ? 1 : 0;
    return g;
  }
  function sampleEDElev() {
    const e = EarthData.elevation(), out = new Float32Array(N), cnt = new Uint16Array(N);
    for (let jf = 0; jf < 180; jf++) {
      const j = Math.min(NLAT - 1, Math.floor((jf + 0.5) / 180 * NLAT)), row = jf * 360;
      for (let i = 0; i < 360; i++) {
        const ii = Math.min(NLON - 1, Math.floor((i + 0.5) / 360 * NLON)), k = j * NLON + ii;
        out[k] += e[row + i]; cnt[k]++;
      }
    }
    for (let k = 0; k < N; k++) { const m = cnt[k] ? out[k] / cnt[k] : 0; out[k] = Math.max(0, m); bathy[k] = Math.max(0, -m); } // measured depth where the cell mean is below sea level
    return out;
  }
  // Mars: MOLA elevation at 1 degree, raised by MARS_BASE so the northern plains sit near zero (the model has no negative heights)
  const MARS_BASE = 5000;
  function sampleMarsElev() {
    const e = MarsData.elevation(), out = new Float32Array(N), cnt = new Uint16Array(N);
    for (let jf = 0; jf < 180; jf++) {
      const j = Math.min(NLAT - 1, Math.floor((jf + 0.5) / 180 * NLAT)), row = jf * 360;
      for (let i = 0; i < 360; i++) { const k = j * NLON + Math.min(NLON - 1, Math.floor((i + 0.5) / 360 * NLON)); out[k] += e[row + i] + MARS_BASE; cnt[k]++; }
    }
    for (let k = 0; k < N; k++) out[k] = Math.max(0, cnt[k] ? out[k] / cnt[k] : 0);
    return out;
  }
  for (const [k, v] of Object.entries(ClimateMasks.maps)) {
    presets[k] = {
      name: v.age ? `${v.age} Ma: ${AGE_NAMES[v.age] || ''}` : v.name, group: 'Earth through time',
      desc: v.age ? 'Continental crust positions (shelves count as land) from the Merdith et al. (2021) plate model, rasterised at 0.5 degrees.' : 'Present-day land mask and topography (ETOPO 5-minute relief).',
      make: () => typeof EarthData !== 'undefined' && EarthData.masks[k] ? sampleEDMask(k) : (() => {
        const g = new Uint8Array(N), mj = ClimateMasks.nlat, mi = ClimateMasks.nlon;
        for (let j = 0; j < NLAT; j++) { const r = v.rows[Math.min(mj - 1, Math.floor((j + 0.5) / NLAT * mj))]; for (let i = 0; i < NLON; i++) g[j * NLON + i] = r.charCodeAt(Math.min(mi - 1, Math.floor((i + 0.5) / NLON * mi))) - 48; }
        return g;
      })(),
      edElev: k === 'modern'
    };
  }
  const TR = ClimateTerrain;
  for (const [k, v] of Object.entries(TR.WORLDS)) presets[k] = { name: v.name, desc: v.desc, group: v.group || 'Exoplanets', world: v };
  const sel = $('preset');
  for (const grp of ['Idealized', 'Earth through time', 'Wave experiments', 'Solar System', 'Exoplanets']) {
    const og = document.createElement('optgroup'); og.label = grp;
    for (const [k, v] of Object.entries(presets)) if (v.group === grp) { const o = document.createElement('option'); o.value = k; o.textContent = v.name; og.appendChild(o); }
    sel.appendChild(og);
  }
  const custom = document.createElement('option'); custom.value = 'custom'; custom.textContent = 'Custom (painted)'; custom.hidden = true; sel.appendChild(custom);
  const startKey = QS.get('preset');
  let presetKey = presets[startKey] ? startKey : 'modern' in presets ? 'modern' : 'aqua';
  if (!presets[presetKey]) presetKey = Object.keys(presets)[0];
  let geo = new Uint8Array(N), elev = new Float32Array(N), bathy = new Float32Array(N), seedNo = 1, snap = null, ring = [], avg = null, hist = [], brush = -1, paused = false, seas = new Array(12).fill(null), meanDays = 30;
  sel.value = presetKey;

  // ---- layers --------------------------------------------------------------------------
  const BIOME = [['Ocean', '#10283f'], ['Ice', '#e8f0f8'], ['Tundra', '#b5b08a'], ['Boreal', '#3d6b52'], ['Temperate', '#4f9a4a'], ['Grass', '#c2cf7a'], ['Desert', '#e3c98a'], ['Savanna', '#a8a03c'], ['Rainforest', '#0f5a2a']];
  const CM = {
    thermal: [[0, '#2b0a4f'], [.15, '#3b4cc0'], [.35, '#7fb4f5'], [.5, '#f1f1e6'], [.65, '#f6c66a'], [.82, '#e2572b'], [1, '#6e0b1c']],
    rain: [[0, '#f3ecd6'], [.15, '#cfe6b8'], [.4, '#5fbf9b'], [.7, '#2374b8'], [1, '#2a1a6e']],
    vapor: [[0, '#1a1423'], [.3, '#33508f'], [.6, '#3fb0a8'], [1, '#f3f7c5']],
    gray: [[0, '#0b1a2a'], [1, '#ffffff']],
    div: [[0, '#143d8f'], [.5, '#f2f2f2'], [1, '#9c1c1c']],
    speed: [[0, '#0d1b2a'], [.3, '#1f6f8b'], [.6, '#9bd08a'], [.85, '#f6d743'], [1, '#f2603a']],
    soil: [[0, '#c9a36a'], [.5, '#8fb360'], [1, '#1e6b52']],
    relief: [[0, '#2f7d4a'], [.08, '#8fb360'], [.2, '#e0d08a'], [.4, '#c08a4a'], [.6, '#8a5a3c'], [.8, '#b9b2ad'], [1, '#ffffff']],
    biome: BIOME.map((b, i) => [i / (BIOME.length - 1), b[1]])
  };
  const mag = (a, b) => { const o = new Float32Array(N); for (let k = 0; k < N; k++) o[k] = Math.hypot(a[k], b[k]); return o; };
  const LAYERS = {
    Ts: { name: 'TS · Surface temperature', unit: '°C', min: -40, max: 40, cm: 'thermal', get: s => s.Ts },
    Ta: { name: 'TREFHT · Surface air temperature', unit: '°C', min: -40, max: 40, cm: 'thermal', get: s => s.Ta },
    t500: { name: 'T500 · Mid-troposphere temperature (500 hPa)', unit: '°C', min: -50, max: 10, cm: 'thermal', get: s => s.t500 },
    precip: { name: 'PRECT · Precipitation', unit: 'mm/day', min: 0, max: 16, cm: 'rain', get: s => s.precip },
    q: { name: 'Q · Humidity (lower level)', unit: 'g/kg', min: 0, max: 14, cm: 'vapor', get: s => s.q },
    cloud: { name: 'CLDTOT · Cloud cover', unit: '', min: 0, max: 1, cm: 'gray', get: s => s.cloud },
    ps: { name: 'PSL · Surface pressure anomaly', unit: 'hPa', min: -30, max: 30, cm: 'div', get: s => s.psa },
    zed: { name: 'Z500 eddy · Mid-level height minus its zonal mean (waves)', unit: 'm', min: -200, max: 200, cm: 'div', get: s => s.zed },
    zedM: { name: 'Z500 eddy, 10-day mean · Standing waves (mountains, coasts)', unit: 'm', min: -150, max: 150, cm: 'div', get: s => s.zedM },
    net: { name: 'Net radiation at the top of the atmosphere, mean of up to a year (+ gains heat, which winds and currents carry away)', unit: 'W/m²', min: -120, max: 120, cm: 'div', get: s => s.netM },
    creN: { name: 'Cloud radiative effect, net (+ warms, − cools; needs Banded radiation)', unit: 'W/m²', min: -100, max: 100, cm: 'div', get: s => s.creS && (s.creNet || (s.creNet = Float32Array.from(s.creS, (x, k) => x + s.creL[k]))) },
    creS: { name: 'Cloud radiative effect on sunlight (needs Banded radiation)', unit: 'W/m²', min: -150, max: 150, cm: 'div', get: s => s.creS },
    creL: { name: 'Cloud radiative effect on outgoing heat (needs Banded radiation)', unit: 'W/m²', min: -80, max: 80, cm: 'div', get: s => s.creL },
    om: { name: 'OMEGA500 · Mid-level vertical motion (blue = rising)', unit: 'hPa/day', min: -300, max: 300, cm: 'div', get: s => s.om },
    eke: { name: 'EKE250 · Storm tracks: jet-level eddy kinetic energy', unit: 'm²/s²', min: 0, max: 400, cm: 'speed', get: s => s.eke },
    vT: { name: "v'T' · Heat carried poleward by the waves (near surface)", unit: 'K m/s', min: -60, max: 60, cm: 'div', get: s => s.vT },
    eady: { name: 'Eady growth rate · Where baroclinic waves should grow', unit: '/day', min: 0, max: 1.2, cm: 'speed', get: s => s.eady },
    dT: { name: 'Model minus observed: surface air temperature (Modern Earth, annual mean)', unit: '°C', min: -15, max: 15, cm: 'div', get: () => sc && sc.dT },
    dP: { name: 'Model minus observed: precipitation (Modern Earth, annual mean)', unit: 'mm/day', min: -6, max: 6, cm: 'div', get: () => sc && sc.dP },
    dI: { name: 'Model minus observed: sea-ice cover (Modern Earth, annual mean)', unit: 'fraction', min: -1, max: 1, cm: 'div', ocean: true, get: () => sc && sc.dI },
    biome: { name: 'BIOME · Vegetation zones (settle after one model year)', unit: '', min: 0, max: 8, cm: 'biome', land: true, get: s => s.biome },
    alb: { name: 'ALBEDO · Share of sunlight reflected to space', unit: '', min: 0, max: 0.8, cm: 'gray', get: s => s.alb },
    sol: { name: 'SOLIN · Sunlight reaching the planet', unit: 'W/m²', min: 0, max: 1400, cm: 'speed', get: s => s.sol },
    elev: { name: 'PHIS · Terrain height', unit: 'm', min: 0, max: 6000, cm: 'relief', land: true, get: s => (s && s.elev) || elev },
    tree: { name: 'Tree cover (needs Plant cover: grows and spreads)', unit: '%', min: 0, max: 100, cm: 'soil', land: true, get: s => s.tree && (s.treeP || (s.treeP = Float32Array.from(s.tree, x => x * 100))) },
    grass: { name: 'Grass and shrub cover (needs Plant cover: grows and spreads)', unit: '%', min: 0, max: 100, cm: 'soil', land: true, get: s => s.grass && (s.grassP || (s.grassP = Float32Array.from(s.grass, x => x * 100))) },
    cland: { name: 'Carbon in plants and soil (after one model year)', unit: 'kg/m²', min: 0, max: 40, cm: 'soil', land: true, get: s => s.cLand },
    icesheet: { name: 'Ice-sheet thickness', unit: 'm', min: 0, max: 4000, cm: 'gray', land: true, get: s => s.iceH },
    wl: { name: 'UBOT/VBOT · Surface wind speed', unit: 'm/s', min: 0, max: 20, cm: 'speed', get: s => s.wl || (s.wl = mag(s.ul, s.vl)) },
    wu: { name: 'U250/V250 · Jet-level wind speed (250 hPa)', unit: 'm/s', min: 0, max: 60, cm: 'speed', get: s => s.wu || (s.wu = mag(s.uu, s.vu)) },
    oc: { name: 'Ocean current speed', unit: 'cm/s', min: 0, max: 4, cm: 'speed', ocean: true, get: s => s.wo || (s.wo = Float32Array.from(mag(s.uc, s.vc), x => x * 100)) },
    depth: { name: 'Sea-floor depth', unit: 'm', min: 0, max: 6000, cm: 'vapor', ocean: true, get: s => s.depth },
    to2: { name: 'Thermocline temperature (upper ocean under the mixed layer)', unit: '°C', min: -2, max: 24, cm: 'thermal', ocean: true, get: s => s.to2 },
    to3: { name: 'Bottom-water temperature (at the sea floor)', unit: '°C', min: -2, max: 10, cm: 'thermal', ocean: true, get: s => s.to3 },
    sss: { name: 'Sea-surface salinity', unit: 'g/kg', min: 31, max: 39, cm: 'vapor', ocean: true, get: s => s.sss },
    wup: { name: 'Ocean upwelling (+) and downwelling (−)', unit: 'cm/day', min: -20, max: 20, cm: 'div', ocean: true, get: s => s.ocUp && (s.wup || (s.wup = Float32Array.from(s.ocUp, x => x * 100))) },
    snow: { name: 'SNOWH · Snow depth on land', unit: 'cm', min: 0, max: 100, cm: 'gray', land: true, get: s => s.snow && (s.snowCm || (s.snowCm = Float32Array.from(s.snow, x => x / 3))) },
    tsoil: { name: 'Deep soil temperature', unit: '°C', min: -40, max: 40, cm: 'thermal', land: true, get: s => s.Td },
    soil: { name: 'SOILW · Soil moisture', unit: 'fraction', min: 0, max: 1, cm: 'soil', land: true, get: s => s.soil },
    trAir: { name: 'Tracer in the air (release one from a selected cell)', unit: '% of peak', min: 0, max: 30, cm: 'speed', get: s => s.tracer && s.tracer.air },
    trSea: { name: 'Tracer in the sea surface layer (release one from a selected sea cell)', unit: '% of peak', min: 0, max: 30, cm: 'speed', ocean: true, get: s => s.tracer && s.tracer.sea },
    geo: { name: 'Geography only', unit: '', min: 0, max: 1, cm: 'gray', get: () => null }
  };
  const laySel = $('layer');
  for (const [k, v] of Object.entries(LAYERS)) { const o = document.createElement('option'); o.value = k; o.textContent = v.name; laySel.appendChild(o); }
  let layer = 'Ts', vec = 'low', proj = 0;
  laySel.onchange = () => { layer = laySel.value; drawLegend(); };
  // the layer as drawn: the field itself, or its difference from the held reference run
  // Worlds far colder or hotter than the fixed temperature scale (Mars, Titan, a starless planet): fit the scale to the data
  function farScale(L, a) {
    if (a && L.cm === 'relief') { // terrain far taller than Earth's (Mars): stretch the scale to its highest cell
      if (snap._rk !== a) { let hi = 0; for (let k = 0; k < a.length; k++) if (a[k] > hi) hi = a[k]; snap._rk = a; snap._r = hi > 1.5 * L.max ? Object.assign({}, L, { max: Math.ceil(hi / 4000) * 4000 }) : null; }
      return snap._r || L;
    }
    if (!a || L.cm !== 'thermal' || L.unit !== '°C') return L;
    if (snap._fk !== layer) {
      let lo = 1e9, hi = -1e9, m = 0; for (let k = 0; k < a.length; k++) { const v = a[k]; m += v; if (v < lo) lo = v; if (v > hi) hi = v; } m /= a.length;
      snap._fk = layer; snap._f = null;
      if (m < L.min + 10 || m > L.max - 10) { const st = hi - lo > 40 ? 10 : hi - lo > 16 ? 5 : 1; let mn = Math.floor(lo / st) * st, mx = Math.ceil(hi / st) * st; if (mx - mn < 8) { mn -= 4; mx += 4; } snap._f = Object.assign({}, L, { min: mn, max: mx }); }
    }
    return snap._f || L;
  }
  let ref = null;
  function effLayer() {
    const L = LAYERS[layer], a = snap ? L.get(snap) : null; if (!snap) return { L, a };
    if (!ref || !$('cmpDiff').checked || !a || layer === 'biome' || layer === 'geo') return { L: farScale(L, a), a };
    const b = LAYERS[layer].get(ref.snap); if (!b || b.length !== a.length) return { L, a };
    if (snap._dk !== layer) { snap._dk = layer; snap._d = Float32Array.from(a, (x, k) => x - b[k]); }
    const h = (L.max - L.min) / 4; return { L: Object.assign({}, L, { min: -h, max: h, cm: 'div' }), a: snap._d };
  }
  function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
  const LUT = {};
  for (const [k, st] of Object.entries(CM)) {
    const l = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i++) {
      const t = i / 255; let a = 0; while (a < st.length - 2 && t > st[a + 1][0]) a++;
      const f = Math.min(1, Math.max(0, (t - st[a][0]) / (st[a + 1][0] - st[a][0]))), c0 = hex(st[a][1]), c1 = hex(st[a + 1][1]);
      for (let c = 0; c < 3; c++) l[i * 3 + c] = c0[c] + (c1[c] - c0[c]) * f;
    }
    LUT[k] = l;
  }
  let legSig = '';
  function drawLegend() {
    const c = $('legend'), g = c.getContext('2d'), L = effLayer().L, l = LUT[L.cm], w = c.width;
    legSig = L.min + ',' + L.max;
    g.clearRect(0, 0, w, c.height);
    if (layer === 'geo') return;
    if (layer === 'biome') { // named swatches instead of a scale
      const sw = (w - 20) / (BIOME.length - 1); g.font = '11px system-ui'; g.textAlign = 'center';
      for (let i = 1; i < BIOME.length; i++) { g.fillStyle = BIOME[i][1]; g.fillRect(10 + (i - 1) * sw + 2, 0, sw - 4, 10); g.fillStyle = '#8696aa'; g.fillText(BIOME[i][0], 10 + (i - 0.5) * sw, 23); }
      return;
    }
    for (let x = 0; x < w - 40; x++) { const i = Math.floor(x / (w - 40) * 255) * 3; g.fillStyle = `rgb(${l[i]},${l[i + 1]},${l[i + 2]})`; g.fillRect(20 + x, 0, 1, 10); }
    g.fillStyle = '#8696aa'; g.font = '11px system-ui'; g.textAlign = 'center';
    for (let t = 0; t <= 8; t++) { const v = L.min + (L.max - L.min) * t / 8; g.fillText((Math.abs(v) < 10 && v % 1 ? v.toFixed(1) : v.toFixed(0)), 20 + (w - 40) * t / 8, 23); }
    g.textAlign = 'right'; g.fillText(L.unit, w - 2, 9);
  }

  // ---- texture (equirectangular) ---------------------------------------------------------
  const TW = 720, TH = 360, SW = 1440, SH = 720;
  const fld = document.createElement('canvas'); fld.width = TW; fld.height = TH; const fg = fld.getContext('2d'), img = fg.createImageData(TW, TH);
  const trail = document.createElement('canvas'); trail.width = SW; trail.height = SH; const tg = trail.getContext('2d');
  const tex = document.createElement('canvas'); tex.width = SW; tex.height = SH; const xg = tex.getContext('2d');
  const xi0 = new Int32Array(TW), xi1 = new Int32Array(TW), xf = new Float32Array(TW), yj0 = new Int32Array(TH), yj1 = new Int32Array(TH), yf = new Float32Array(TH);
  for (let x = 0; x < TW; x++) { const f = (x + 0.5) / TW * NLON - 0.5, i = Math.floor(f); xi0[x] = (i + NLON) % NLON; xi1[x] = (i + 1) % NLON; xf[x] = f - i; }
  for (let y = 0; y < TH; y++) { const f = (1 - (y + 0.5) / TH) * NLAT - 0.5, j = Math.floor(f); yj0[y] = Math.max(0, j); yj1[y] = Math.min(NLAT - 1, j + 1); yf[y] = f - j; }
  function renderField() {
    const EL = effLayer(), L = EL.L, a = EL.a, l = LUT[L.cm], d = img.data, sc = 255 / (L.max - L.min), cells = $('cells').checked;
    if (L.min + ',' + L.max !== legSig) drawLegend();
    const ice = snap && $('showIce').checked ? snap.ice : null, cl = snap && $('showCloud').checked ? snap.cloud : null, ts = snap ? snap.Ts : null;
    for (let y = 0; y < TH; y++) {
      const rn = Math.min(NLAT - 1, Math.floor((1 - (y + 0.5) / TH) * NLAT)) * NLON, r0 = cells ? rn : yj0[y] * NLON, r1 = cells ? rn : yj1[y] * NLON, fy = yf[y];
      for (let x = 0; x < TW; x++) {
        const i0 = cells ? Math.floor(x / TW * NLON) : xi0[x], i1 = cells ? i0 : xi1[x], fx = xf[x], kn = rn + Math.floor(x / TW * NLON), land = geo[kn] === 1, p = (y * TW + x) * 4;
        let r, g, b;
        if (!a || (L.ocean && land) || (L.land && !land)) {
          if (land) { const e = Math.min(1, elev[kn] / 6000); r = 78 + 90 * e; g = 92 + 50 * e; b = 70 + 60 * e; } else if (geo[kn] === 2) { r = 26; g = 58; b = 92; } else { r = 16; g = 40; b = 70; }
        } else {
          const v = (a[r0 + i0] * (1 - fx) + a[r0 + i1] * fx) * (1 - fy) + (a[r1 + i0] * (1 - fx) + a[r1 + i1] * fx) * fy;
          let q = Math.round((v - L.min) * sc); q = q < 0 ? 0 : q > 255 ? 255 : q; q *= 3;
          r = l[q]; g = l[q + 1]; b = l[q + 2];
        }
        if (land && elev[kn] > 0) { const sh = Math.max(0.6, Math.min(1.35, 1 + (elev[rn + i0] - elev[rn + i1]) / 2500)); r *= sh; g *= sh; b *= sh; }
        let w = 0;
        if (ice) {
          if (land) { if (ts[kn] < -2) w = 0.55; }
          else { const v = (ice[r0 + i0] * (1 - fx) + ice[r0 + i1] * fx) * (1 - fy) + (ice[r1 + i0] * (1 - fx) + ice[r1 + i1] * fx) * fy; w = Math.min(0.85, v * 4); }
        }
        if (cl) { const v = (cl[r0 + i0] * (1 - fx) + cl[r0 + i1] * fx) * (1 - fy) + (cl[r1 + i0] * (1 - fx) + cl[r1 + i1] * fx) * fy; w = Math.max(w, Math.min(0.8, v * 0.9)); }
        if (w > 0) { r += (245 - r) * w; g += (248 - g) * w; b += (252 - b) * w; }
        d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = 255;
      }
    }
    fg.putImageData(img, 0, 0);
  }
  let coast = null, geoRev = 0;
  function buildCoast() {
    blkDirty = true; geoRev++;
    coast = new Path2D(); const cw = SW / NLON, ch = SH / NLAT, L = k => geo[k] === 1;
    for (let j = 0; j < NLAT; j++) for (let i = 0; i < NLON; i++) {
      const k = j * NLON + i, y = SH - (j + 1) * ch, x = i * cw;
      if (L(k) !== L(j * NLON + (i + 1) % NLON)) { coast.moveTo(x + cw, y); coast.lineTo(x + cw, y + ch); }
      if (j < NLAT - 1 && L(k) !== L(k + NLON)) { coast.moveTo(x, y); coast.lineTo(x + cw, y); }
    }
  }
  // flow particles
  const NP = 2200, px = new Float32Array(NP), py = new Float32Array(NP), page = new Int16Array(NP);
  function seed(i) { px[i] = Math.random() * 360 - 180; py[i] = Math.asin(Math.random() * 2 - 1) / DEG; page[i] = 30 + Math.random() * 90; }
  for (let i = 0; i < NP; i++) seed(i);
  function stepParticles() {
    tg.globalCompositeOperation = 'destination-out'; tg.fillStyle = 'rgba(0,0,0,0.07)'; tg.fillRect(0, 0, SW, SH); tg.globalCompositeOperation = 'source-over';
    if (!snap || vec === 'none') return;
    if (vec === 'deep' && !snap.ud) return;
    const U = vec === 'low' ? snap.ul : vec === 'up' ? snap.uu : vec === 'ek' ? snap.ue : vec === 'deep' ? snap.ud : snap.uc, V = vec === 'low' ? snap.vl : vec === 'up' ? snap.vu : vec === 'ek' ? snap.ve : vec === 'deep' ? snap.vd : snap.vc;
    const sc = vec === 'low' ? 0.05 : vec === 'up' ? 0.018 : vec === 'deep' ? 60 : 2.2;
    tg.strokeStyle = vec === 'oc' || vec === 'ek' || vec === 'deep' ? 'rgba(190,240,255,0.85)' : 'rgba(255,255,255,0.8)'; tg.lineWidth = 1.3; tg.beginPath();
    for (let i = 0; i < NP; i++) {
      const j = Math.min(NLAT - 1, Math.max(0, Math.floor((py[i] + 90) / 180 * NLAT))), ii = Math.min(NLON - 1, Math.floor((px[i] + 180) / 360 * NLON)), k = j * NLON + ii;
      const u = U[k], v = V[k];
      if (--page[i] < 0 || ((vec === 'oc' || vec === 'ek' || vec === 'deep') && geo[k] === 1) || Math.abs(py[i]) > 88) { seed(i); continue; }
      const nx = px[i] + u * sc / Math.max(0.15, Math.cos(py[i] * DEG)), ny = py[i] + v * sc;
      const x0 = (px[i] + 180) / 360 * SW, y0 = (90 - py[i]) / 180 * SH, x1 = (nx + 180) / 360 * SW, y1 = (90 - ny) / 180 * SH;
      if (Math.abs(x1 - x0) < 60) { tg.moveTo(x0, y0); tg.lineTo(x1, y1); }
      px[i] = nx > 180 ? nx - 360 : nx < -180 ? nx + 360 : nx; py[i] = ny;
    }
    tg.stroke();
  }
  function compose() {
    xg.imageSmoothingEnabled = !$('cells').checked; xg.drawImage(fld, 0, 0, SW, SH);
    const cw = SW / NLON, ch = SH / NLAT;
    if ($('gridl').checked) {
      xg.fillStyle = 'rgba(0,0,0,0.28)';
      for (let i = 0; i < NLON; i++) xg.fillRect(Math.round(i * cw), 0, 1, SH);
      for (let j = 1; j < NLAT; j++) xg.fillRect(0, Math.round(j * ch), SW, 1);
    } xg.fillStyle = 'rgba(0,0,0,0.45)';
    for (let k = 0; k < N; k++) if (geo[k] === 2) xg.fillRect((k % NLON) * cw + cw * 0.3, SH - (Math.floor(k / NLON) + 1) * ch, cw * 0.4, ch);
    xg.drawImage(trail, 0, 0);
    xg.strokeStyle = 'rgba(10,14,20,0.9)'; xg.lineWidth = 2; xg.stroke(coast);
    if (selK >= 0) { const x = (selK % NLON) * cw, y = SH - (Math.floor(selK / NLON) + 1) * ch, w = Math.max(1.5, Math.min(2.5, cw / 6));
      xg.lineWidth = w; xg.strokeStyle = '#000'; xg.strokeRect(x - w / 2, y - w / 2, cw + w, ch + w); xg.strokeStyle = '#fff'; xg.strokeRect(x + w / 2, y + w / 2, cw - w, ch - w); }
  }

  // ---- WebGL view --------------------------------------------------------------------------
  const cv = $('gl'); let lon0 = -30 * DEG, lat0 = 20 * DEG, zoom = 1;
  const gl = cv.getContext('webgl', { preserveDrawingBuffer: true, antialias: true });
  let progC, uniC = {}, stkBuf, stkN = 0, locCa, locCb, cutJ = -1, cutBuilt = -1;
  let prog, uni = {}, progB, uniB = {}, blkBuf, blkN = 0, blkDirty = true, locA, locB, quadBuf, quadLoc, mapY = 0;
  const cam = { x: 0, z: 0, yaw: 0.3, pitch: 0.8, zoom: 1.3 }; // blocks view: looked-at point, turn, tilt, zoom
  if (gl) {
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, 'attribute vec2 a; varying vec2 p; void main(){ p=a; gl_Position=vec4(a,0.,1.); }'));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `precision highp float; varying vec2 p; uniform sampler2D t; uniform vec2 rot; uniform float zoom, aspect, mapy; uniform int mode;
      const float PI=3.14159265;
      void main(){
        vec2 s = vec2(p.x*aspect, p.y)/zoom;
        if (mode==1) {
          vec2 m = vec2(p.x, p.y*2./aspect*1.0)/zoom; m.y = p.y/ (aspect/2.) / zoom + mapy;
          if (abs(m.x)>1. || abs(m.y)>1.) { gl_FragColor=vec4(0.012,0.024,0.04,1.); return; }
          float u = fract(m.x*0.5+0.5+rot.x/(2.*PI));
          gl_FragColor = texture2D(t, vec2(u, 0.5-m.y*0.5)); return;
        }
        float r2 = dot(s,s)/0.9025;
        if (r2>1.) { float g = exp(-(sqrt(r2)-1.)*18.); gl_FragColor=vec4(vec3(0.012,0.024,0.04)+vec3(0.25,0.5,0.9)*g*0.55,1.); return; }
        vec3 v = vec3(s/0.95, sqrt(1.-r2));
        float ca=cos(rot.y), sa=sin(rot.y), cb=cos(rot.x), sb=sin(rot.x);
        vec3 w = vec3(v.x, v.y*ca+v.z*sa, -v.y*sa+v.z*ca);
        w = vec3(w.x*cb+w.z*sb, w.y, -w.x*sb+w.z*cb);
        float lat = asin(clamp(w.y,-1.,1.)), lon = atan(w.x, w.z);
        vec3 c = texture2D(t, vec2(lon/(2.*PI)+0.5, 0.5-lat/PI)).rgb;
        float lim = 0.55+0.45*pow(v.z,0.45);
        c = c*lim + vec3(0.3,0.55,0.95)*pow(1.-v.z,4.)*0.5;
        gl_FragColor = vec4(c,1.);
      }`));
    gl.linkProgram(prog); gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    for (const k of ['rot', 'zoom', 'aspect', 'mode', 'mapy']) uni[k] = gl.getUniformLocation(prog, k);
    quadBuf = buf; quadLoc = loc;
    // blocks view: every grid cell as a box raised by its terrain, coloured from the same texture as the globe
    progB = gl.createProgram();
    gl.attachShader(progB, sh(gl.VERTEX_SHADER, `attribute vec3 a; attribute vec3 b; varying vec2 uv; varying float sd; uniform vec4 cam; uniform vec3 view;
      void main(){ vec3 q = a - vec3(cam.x, 0., cam.y); float cy=cos(cam.z), sy=sin(cam.z), cp=cos(cam.w), sp=sin(cam.w);
        float x = q.x*cy - q.z*sy, z = q.x*sy + q.z*cy; float s = view.x*0.9;
        gl_Position = vec4(x*s/view.y, (q.y*cp - z*sp)*s, -(q.y*sp + z*cp)*0.3, 1.); uv = b.xy; sd = b.z; }`));
    gl.attachShader(progB, sh(gl.FRAGMENT_SHADER, 'precision mediump float; varying vec2 uv; varying float sd; uniform sampler2D t; void main(){ gl_FragColor = vec4(texture2D(t, uv).rgb*sd, 1.); }'));
    gl.linkProgram(progB); blkBuf = gl.createBuffer();
    for (const k of ['cam', 'view']) uniB[k] = gl.getUniformLocation(progB, k);
    locA = gl.getAttribLocation(progB, 'a'); locB = gl.getAttribLocation(progB, 'b');
    // the layer stack: boxes with their own colours (air levels and ocean layers of the selected cell or row)
    progC = gl.createProgram();
    gl.attachShader(progC, sh(gl.VERTEX_SHADER, `attribute vec3 a; attribute vec3 b; varying vec3 col; uniform vec4 cam; uniform vec3 view;
      void main(){ vec3 q = a - vec3(cam.x, 0., cam.y); float cy=cos(cam.z), sy=sin(cam.z), cp=cos(cam.w), sp=sin(cam.w);
        float x = q.x*cy - q.z*sy, z = q.x*sy + q.z*cy; float s = view.x*0.9;
        gl_Position = vec4(x*s/view.y, (q.y*cp - z*sp)*s, -(q.y*sp + z*cp)*0.3, 1.); col = b; }`));
    gl.attachShader(progC, sh(gl.FRAGMENT_SHADER, 'precision mediump float; varying vec3 col; void main(){ gl_FragColor = vec4(col, 1.); }'));
    gl.linkProgram(progC); stkBuf = gl.createBuffer();
    for (const k of ['cam', 'view']) uniC[k] = gl.getUniformLocation(progC, k);
    locCa = gl.getAttribLocation(progC, 'a'); locCb = gl.getAttribLocation(progC, 'b');
  }
  // ---- layer stack ---------------------------------------------------------------------------
  // Air levels hold equal mass, so they are drawn equally thick; ocean layers are drawn by the square root of their
  // thickness so the mixed layer stays visible beside kilometres of deep water. Colour is temperature (-70 to 40 °C).
  const AIRH = 0.42, OCH = (m) => 0.0035 * Math.sqrt(m), oCol = (t) => { const l = LUT.thermal, i = Math.max(0, Math.min(255, Math.round((t + 2) / 32 * 255))) * 3; return [l[i] / 255, l[i + 1] / 255, l[i + 2] / 255]; }, tCol = (t) => { const l = LUT.thermal, i = Math.max(0, Math.min(255, Math.round((t + 70) / 110 * 255))) * 3; return [l[i] / 255, l[i + 1] / 255, l[i + 2] / 255]; };
  function buildStack() {
    stkN = 0; const mode = $('stack').value, c = snap && snap.column, sl = snap && snap.slice; cutJ = -1;
    if (mode === 'off' || selK < 0 || !c || c.k !== selK) return;
    const v = [], dx = 2 / NLON, dz = 1 / NLAT, j = Math.floor(selK / NLON);
    const box = (x0, x1, z0, z1, y0, y1, col) => { // z0: southern edge
      const f = (p, s) => { for (const q of [0, 1, 2, 0, 2, 3]) v.push(p[q * 3], p[q * 3 + 1], p[q * 3 + 2], col[0] * s, col[1] * s, col[2] * s); };
      f([x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1], 1); f([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0], 0.8); f([x1, y0, z1, x0, y0, z1, x0, y1, z1, x1, y1, z1], 0.55);
      f([x0, y0, z1, x0, y0, z0, x0, y1, z0, x0, y1, z1], 0.64); f([x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0], 0.7); f([x0, y0, z1, x1, y0, z1, x1, y0, z0, x0, y0, z0], 0.45);
    };
    const g = 0.0012; // gap between boxes, so the layers read as separate blocks
    if (mode === 'cell') { // the column lifted out of the map: ocean layers (or the ground) at the bottom, air levels above
      const i = selK % NLON, x0 = -1 + i * dx, z0 = 0.5 - j * dz, oc = c.ocean || [], hs = oc.map(o => OCH(o.bot - o.top)), base = blkH(selK) + 0.08; let y = base;
      for (let l = oc.length - 1; l >= 0; l--) { box(x0, x0 + dx, z0, z0 - dz, y + g, y + hs[l] - g, oCol(oc[l].T)); y += hs[l]; }
      if (c.soil) { box(x0, x0 + dx, z0, z0 - dz, y + g, y + 0.02 - g, tCol(c.soil.deep)); y += 0.02; box(x0, x0 + dx, z0, z0 - dz, y + g, y + 0.008 - g, tCol(c.soil.top)); y += 0.008; }
      y += 0.012; const n = c.levels.length;
      for (let l = n - 1; l >= 0; l--) { box(x0, x0 + dx, z0, z0 - dz, y + g, y + AIRH / n - g, tCol(c.levels[l].T)); y += AIRH / n; }
    } else if (sl && sl.j === j) { // a cut along the selected row: everything south of it is removed and the row shows its layers down to the sea floor
      cutJ = j; const z0 = 0.5 - j * dz, z1 = z0 - dz;
      for (let i = 0; i < NLON; i++) {
        const k = j * NLON + i, x0 = -1 + i * dx; let y = 0;
        for (let l = 0; l < sl.no; l++) { const h = sl.oH[l * NLON + i]; if (!(h > 0)) break; const hh = OCH(h); box(x0 + g, x0 + dx - g, z0, z1, y - hh + g, y - g, oCol(sl.oT[l * NLON + i])); y -= hh; }
        y = blkH(k) + 0.004;
        for (let l = sl.nl - 1; l >= 0; l--) { box(x0 + g, x0 + dx - g, z0, z1, y + g, y + AIRH / sl.nl - g, tCol(sl.T[l * NLON + i])); y += AIRH / sl.nl; }
      }
    }
    stkN = v.length / 6; gl.bindBuffer(gl.ARRAY_BUFFER, stkBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW);
  }
  const BASE = -0.03, blkH = (k) => geo[k] === 1 ? 0.012 + Math.min(9000, elev[k]) / 9000 * 0.22 : 0;
  function buildBlocks() {
    blkDirty = false; cutBuilt = cutJ; const v = [], dx = 2 / NLON, dz = 1 / NLAT;
    const quad = (p, u0, v0, u1, v1, s) => { const uu = [u0, u1, u1, u0], vv = [v0, v0, v1, v1]; for (const c of [0, 1, 2, 0, 2, 3]) v.push(p[c * 3], p[c * 3 + 1], p[c * 3 + 2], uu[c], vv[c], s); };
    for (let j = Math.max(0, cutJ); j < NLAT; j++) for (let i = 0; i < NLON; i++) {
      const k = j * NLON + i, h = blkH(k), x0 = -1 + i * dx, x1 = x0 + dx, z0 = 0.5 - j * dz, z1 = z0 - dz; // z0: southern edge (nearer the viewer)
      const u0 = i / NLON, u1 = (i + 1) / NLON, v0 = 1 - j / NLAT, v1 = 1 - (j + 1) / NLAT, uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
      quad([x0, h, z0, x1, h, z0, x1, h, z1, x0, h, z1], u0, v0, u1, v1, 1);
      const side = (nk, p, s) => { const hn = nk < 0 ? BASE : blkH(nk); if (hn < h) { p[1] = p[4] = h; p[7] = p[10] = hn; quad(p, uc, vc, uc, vc, s); } };
      side(j > Math.max(0, cutJ) ? k - NLON : -1, [x0, 0, z0, x1, 0, z0, x1, 0, z0, x0, 0, z0], 0.78);
      side(j < NLAT - 1 ? k + NLON : -1, [x1, 0, z1, x0, 0, z1, x0, 0, z1, x1, 0, z1], 0.55);
      side(i > 0 ? k - 1 : -1, [x0, 0, z1, x0, 0, z0, x0, 0, z0, x0, 0, z1], 0.64);
      side(i < NLON - 1 ? k + 1 : -1, [x1, 0, z0, x1, 0, z1, x1, 0, z1, x1, 0, z0], 0.7);
    }
    blkN = v.length / 6; gl.bindBuffer(gl.ARRAY_BUFFER, blkBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  }
  const g2 = gl ? null : cv.getContext('2d');
  function present() {
    if (!gl) { g2.fillStyle = '#03060a'; g2.fillRect(0, 0, cv.width, cv.height); g2.drawImage(tex, 0, (cv.height - cv.width / 2) / 2, cv.width, cv.width / 2); return; }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tex);
    const near = $('cells').checked ? gl.NEAREST : gl.LINEAR; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, proj === 2 ? near : gl.LINEAR);
    gl.viewport(0, 0, cv.width, cv.height);
    if (proj === 2) {
      if (gl && frame % 10 === 0 || stkDirty) { stkDirty = false; buildStack(); }
      if (blkDirty || cutBuilt !== cutJ) buildBlocks();
      gl.useProgram(progB); gl.enable(gl.DEPTH_TEST); gl.clearColor(0.012, 0.024, 0.04, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, blkBuf); gl.enableVertexAttribArray(locA); gl.enableVertexAttribArray(locB);
      gl.vertexAttribPointer(locA, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(locB, 3, gl.FLOAT, false, 24, 12);
      gl.uniform4f(uniB.cam, cam.x, cam.z, cam.yaw, cam.pitch); gl.uniform3f(uniB.view, cam.zoom, cv.width / cv.height, 0);
      gl.drawArrays(gl.TRIANGLES, 0, blkN);
      if (stkN) {
        gl.useProgram(progC); gl.bindBuffer(gl.ARRAY_BUFFER, stkBuf); gl.enableVertexAttribArray(locCa); gl.enableVertexAttribArray(locCb);
        gl.vertexAttribPointer(locCa, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(locCb, 3, gl.FLOAT, false, 24, 12);
        gl.uniform4f(uniC.cam, cam.x, cam.z, cam.yaw, cam.pitch); gl.uniform3f(uniC.view, cam.zoom, cv.width / cv.height, 0);
        gl.drawArrays(gl.TRIANGLES, 0, stkN);
      }
      gl.disable(gl.DEPTH_TEST); return;
    }
    gl.useProgram(prog); gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf); gl.enableVertexAttribArray(quadLoc); gl.vertexAttribPointer(quadLoc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(uni.rot, lon0, lat0); gl.uniform1f(uni.zoom, zoom); gl.uniform1f(uni.aspect, cv.width / cv.height); gl.uniform1i(uni.mode, proj); gl.uniform1f(uni.mapy, mapY);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  // screen -> [lat, lon] in degrees, or null
  function pick(ev) {
    const r = cv.getBoundingClientRect(), asp = cv.width / cv.height;
    const x = ((ev.clientX - r.left) / r.width * 2 - 1), y = -((ev.clientY - r.top) / r.height * 2 - 1);
    if (proj === 2 && gl) { // blocks: walk the line of sight from the viewer until it enters a block
      const s = cam.zoom * 0.9, xs = x * asp / s, ys = y / s, cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), st = 0.2 / NLAT;
      for (let d = 2.5; d > -2.5; d -= st) {
        const yy = ys * cp + d * sp, zr = -ys * sp + d * cp, wx = xs * cy + zr * sy + cam.x, wz = -xs * sy + zr * cy + cam.z;
        if (wx < -1 || wx >= 1 || wz > 0.5 || wz <= -0.5 || yy < BASE) continue;
        const i = Math.floor((wx + 1) / 2 * NLON), j = Math.min(NLAT - 1, Math.floor((0.5 - wz) * NLAT));
        if (j < cutJ) continue;
        if (yy <= blkH(j * NLON + i)) return [-90 + (j + 0.5) * 180 / NLAT, -180 + (i + 0.5) * 360 / NLON];
      }
      return null;
    }
    if (proj === 1 || !gl) {
      const mx = x / (gl ? zoom : 1), my = y / (asp / 2) / (gl ? zoom : 1) + (gl ? mapY : 0);
      if (Math.abs(mx) > 1 || Math.abs(my) > 1) return null;
      let lon = mx * 180 + (gl ? lon0 / DEG : 0); lon = ((lon + 180) % 360 + 360) % 360 - 180;
      return [my * 90, lon];
    }
    const sx = x * asp / zoom / 0.95, sy = y / zoom / 0.95, r2 = sx * sx + sy * sy;
    if (r2 > 1) return null;
    const vz = Math.sqrt(1 - r2), ca = Math.cos(lat0), sa = Math.sin(lat0), cb = Math.cos(lon0), sb = Math.sin(lon0);
    const wy = sy * ca + vz * sa, wz0 = -sy * sa + vz * ca, wx = sx * cb + wz0 * sb, wz = -sx * sb + wz0 * cb;
    return [Math.asin(Math.max(-1, Math.min(1, wy))) / DEG, Math.atan2(wx, wz) / DEG];
  }
  const cellOf = (ll) => [Math.min(NLAT - 1, Math.max(0, Math.floor((ll[0] + 90) / 180 * NLAT))), Math.min(NLON - 1, Math.max(0, Math.floor((ll[1] + 180) / 360 * NLON)))];
  let drag = null, geoDirty = false;
  let lastPerturb = 0;
  function paint(ev) {
    const ll = pick(ev); if (!ll) return;
    if (brush === 4) { // wave maker: inject a warm anomaly, paint nothing
      const now = performance.now();
      if (worker && now - lastPerturb > 400) { lastPerturb = now; worker.postMessage({ cmd: 'perturb', lat: ll[0], lon: ll[1], amp: 8 }); }
      return;
    }
    const [j0, i0] = cellOf(ll), r = +$('brushSize').value - 1; let ch = false;
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (dj * dj + di * di > r * r + 0.5) continue;
      const j = j0 + dj; if (j < 0 || j >= NLAT) continue;
      const k = j * NLON + ((i0 + di) % NLON + NLON) % NLON;
      if (brush === 3) { geo[k] = 1; elev[k] = Math.min(9000, elev[k] + 500); ch = true; }
      else if (geo[k] !== brush) { geo[k] = brush; if (brush !== 1) elev[k] = 0; ch = true; }
    }
    if (ch) { geoDirty = true; presetKey = 'custom'; custom.hidden = false; sel.value = 'custom'; $('presetDesc').textContent = 'Hand-painted geography.'; buildCoast(); emNote(); drawCharts(); }
  }
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, turn: e.shiftKey || e.button === 2 }; if (brush >= 0) paint(e); });
  cv.addEventListener('pointermove', (e) => {
    if (drag) {
      if (brush >= 0) paint(e);
      else {
        const r = cv.getBoundingClientRect(), dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (proj === 2 && gl) {
          if (drag.turn) { cam.yaw -= dx * 0.006; cam.pitch = Math.max(0.2, Math.min(1.5, cam.pitch + dy * 0.006)); }
          else { // slide the ground under the pointer
            const s = cam.zoom * 0.9, ax = dx * 2 / r.height / s, az = dy * 2 / r.height / s / Math.sin(cam.pitch), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
            cam.x = Math.max(-1, Math.min(1, cam.x - (ax * cy + az * sy))); cam.z = Math.max(-0.5, Math.min(0.5, cam.z - (-ax * sy + az * cy)));
          }
        } else if (proj === 1 && gl) { lon0 -= dx * 2 / r.width / zoom * Math.PI; mapY = Math.max(-1, Math.min(1, mapY + dy * 2 / r.height / (cv.width / cv.height / 2) / zoom)); }
        else { const s = 2.2 / r.height / zoom; lon0 -= dx * s; lat0 = Math.max(-89 * DEG, Math.min(89 * DEG, lat0 + dy * s)); }
        drag.x = e.clientX; drag.y = e.clientY;
      }
    }
    const ll = pick(e); let t = '';
    if (ll && snap) {
      const [j, i] = cellOf(ll), k = j * NLON + i, L = LAYERS[layer], a = L.get(snap);
      t = `${Math.abs(ll[0]).toFixed(0)}°${ll[0] >= 0 ? 'N' : 'S'} ${Math.abs(ll[1]).toFixed(0)}°${ll[1] >= 0 ? 'E' : 'W'}  ` + (a ? `${a[k].toFixed(1)} ${L.unit}  ` : '') +
        `wind ${Math.hypot(snap.ul[k], snap.vl[k]).toFixed(1)} m/s  rain ${snap.precip[k].toFixed(1)} mm/d` + (geo[k] === 1 ? '  land' : snap.ice[k] > 0 ? `  ice ${snap.ice[k].toFixed(1)} m` : '');
    }
    $('probe').textContent = t;
  });
  const trUI = { kind: '0', cont: false };
  // history of the selected cell and of one pinned cell, sampled from every picture the model sends
  const TSV = { Ta: ['Surface air temperature', '°C', (s, k) => s.Ta[k]], Ts: ['Surface temperature', '°C', (s, k) => s.Ts[k]], precip: ['Precipitation', 'mm/day', (s, k) => s.precip[k]], wind: ['Surface wind speed', 'm/s', (s, k) => Math.hypot(s.ul[k], s.vl[k])], jet: ['Jet-level wind speed', 'm/s', (s, k) => Math.hypot(s.uu[k], s.vu[k])], cloud: ['Cloud cover', 'fraction', (s, k) => s.cloud[k]], q: ['Humidity', 'g/kg', (s, k) => s.q[k]], psa: ['Surface pressure anomaly', 'hPa', (s, k) => s.psa[k]], ice: ['Sea-ice thickness', 'm', (s, k) => s.ice[k]], snow: ['Snow depth', 'cm', (s, k) => s.snow ? s.snow[k] / 3 : NaN] };
  const newTs = (k) => { const o = { k, t: [], v: {} }; for (const key in TSV) o.v[key] = []; return o; };
  let tsSel = newTs(-1), tsPin = newTs(-1), tsVar = 'Ta';
  function tsRecord(s) {
    for (const o of [tsSel, tsPin]) {
      if (o.k < 0 || o.k >= N || (o.t.length && s.year <= o.t[o.t.length - 1])) continue;
      o.t.push(s.year); for (const key in TSV) o.v[key].push(TSV[key][2](s, o.k));
      if (o.t.length > 1600) { const h = (a) => a.filter((x, i) => i % 2 === 0); o.t = h(o.t); for (const key in TSV) o.v[key] = h(o.v[key]); } // keep the whole span at half the detail
    }
  }
  const cellName = (k) => { const la = -90 + (Math.floor(k / NLON) + 0.5) * 180 / NLAT, lo = -180 + (k % NLON + 0.5) * 360 / NLON; return `${Math.abs(la).toFixed(1)}°${la >= 0 ? 'N' : 'S'} ${Math.abs(lo).toFixed(1)}°${lo >= 0 ? 'E' : 'W'}`; };
  // tile view (tile.js): what it needs to know about one cell
  const BIOME_N = ['', 'ice and snow', 'tundra', 'boreal forest', 'temperate forest', 'grassland', 'desert', 'savanna', 'rainforest'];
  let tile = null;
  function tileCell(k) {
    if (!snap || !(k >= 0 && k < N)) return null; const s = snap, j = Math.floor(k / NLON), la = (-90 + (j + 0.5) * 180 / NLAT) * Math.PI / 180;
    const km2 = 6371 * 6371 * (2 * Math.PI / NLON) * (Math.sin(la + Math.PI / NLAT / 2) - Math.sin(la - Math.PI / NLAT / 2)) * Math.pow(+$('radius').value, 2);
    const land = geo[k] === 1, tree = s.tree ? s.tree[k] : null, grass = s.grass ? s.grass[k] : null, b = Math.round(s.biome[k]);
    return { name: cellName(k), land, elev: land ? elev[k] : 0, Ts: s.Ts[k], Ta: s.Ta[k], precip: s.precip[k], cloud: s.cloud[k], u: s.ul[k], v: s.vl[k], ice: s.ice[k], snow: s.snow ? s.snow[k] : 0, soil: s.soil ? s.soil[k] : 0.3,
      sheet: s.iceH ? s.iceH[k] : 0, tree, grass, biome: b, light: $('dayNight').checked ? Math.min(1, s.sol[k] / 500) : null,
      cover: tree != null ? `trees ${(100 * tree).toFixed(0)}%, grass ${(100 * grass).toFixed(0)}%` : BIOME_N[b] || '', widthM: 6.371e6 * +$('radius').value * Math.PI / NLAT,
      areaTxt: `${Math.round(km2 / 2.58999).toLocaleString()} square mile (${Math.round(km2).toLocaleString()} km²)` };
  }
  function openTile(k) {
    if (!tile && typeof TileView !== 'undefined') tile = TileView.create($('view'), { get nlat() { return NLAT; }, get nlon() { return NLON; }, cell: tileCell, elev: () => elev, geo: () => geo, earth: () => presetKey === 'modern', mars: () => presetKey === 'mars' && typeof MarsData !== 'undefined' ? MARS_BASE : 0, rev: () => geoRev,
      select: (kk) => { selK = kk; tsSel = kk === tsPin.k ? JSON.parse(JSON.stringify(tsPin)) : newTs(kk); sendCell(); drawCell(); } });
    if (tile && snap) tile.open(k);
  }
  function drawTs() {
    const c = $('tsC'); if (!c) return; const g = c.getContext('2d'), W = c.width, H = c.height, x0 = 46, x1 = W - 8, y0 = 8, y1 = H - 20;
    g.clearRect(0, 0, W, H); g.font = '11px system-ui, sans-serif'; g.textBaseline = 'middle';
    const ser = [[tsSel, '#f59e42', []], [tsPin, '#4fc3f7', [5, 4]]].filter(x => x[0].k >= 0 && x[0].t.length > 1);
    g.strokeStyle = '#243447'; g.lineWidth = 1; g.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0);
    if (!ser.length) { g.fillStyle = '#9fb3c8'; g.textAlign = 'center'; g.fillText('Collecting… the chart starts when the cell is selected and grows as the model runs', (x0 + x1) / 2, (y0 + y1) / 2); return; }
    let lo = Infinity, hi = -Infinity, ta = Infinity, tb = -Infinity;
    for (const [o] of ser) { for (const x of o.v[tsVar]) if (isFinite(x)) { if (x < lo) lo = x; if (x > hi) hi = x; } ta = Math.min(ta, o.t[0]); tb = Math.max(tb, o.t[o.t.length - 1]); }
    if (!(hi >= lo)) { g.fillStyle = '#9fb3c8'; g.textAlign = 'center'; g.fillText('No values for this quantity here', (x0 + x1) / 2, (y0 + y1) / 2); return; }
    if (hi - lo < 1e-6) { hi += 0.5; lo -= 0.5; } const pad = 0.06 * (hi - lo); lo -= pad; hi += pad;
    const X = (t) => x0 + (x1 - x0) * (t - ta) / Math.max(tb - ta, 1e-9), Y = (v) => y1 - (y1 - y0) * (v - lo) / (hi - lo), f = (v) => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
    g.fillStyle = '#9fb3c8'; g.textAlign = 'right'; g.fillText(f(hi), x0 - 4, y0 + 5); g.fillText(f(lo), x0 - 4, y1 - 5);
    const span = tb - ta, lab = (t) => span < 0.2 ? `day ${(t * yearDays()).toFixed(0)}` : `year ${t.toFixed(2)}`;
    g.textAlign = 'left'; g.fillText(lab(ta), x0, H - 8); g.textAlign = 'right'; g.fillText(lab(tb), x1, H - 8);
    for (const [o, col, dash] of ser) {
      g.strokeStyle = col; g.lineWidth = 1.5; g.setLineDash(dash); g.beginPath(); let st = false;
      o.v[tsVar].forEach((v, i) => { if (!isFinite(v)) { st = false; return; } if (st) g.lineTo(X(o.t[i]), Y(v)); else { g.moveTo(X(o.t[i]), Y(v)); st = true; } }); g.stroke(); g.setLineDash([]);
    }
  }
  let selK = -1, stkDirty = true; // the selected grid cell
  const sendCell = () => { stkDirty = true; if (worker) worker.postMessage({ cmd: 'cell', k: selK }); };
  $('stack').onchange = () => { stkDirty = true; };
  cv.addEventListener('pointerup', (e) => { // a click without a drag selects the cell under the pointer
    if (!drag || brush >= 0 || Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 4) return;
    const ll = pick(e); if (ll) { const [j, i] = cellOf(ll); selK = selK === j * NLON + i ? -1 : j * NLON + i; } else selK = -1;
    tsSel = selK >= 0 && selK === tsPin.k ? JSON.parse(JSON.stringify(tsPin)) : newTs(selK); sendCell(); drawCell();
  });
  const endDrag = () => { drag = null; if (geoDirty) { geoDirty = false; worker.postMessage({ cmd: 'geo', geo, elev, bathy: $('bathy').value === 'flat' ? null : bathy }); ring = []; } };
  cv.addEventListener('dblclick', (e) => { const ll = pick(e); if (!ll) return; const [j, i] = cellOf(ll); selK = j * NLON + i; tsSel = selK === tsPin.k ? JSON.parse(JSON.stringify(tsPin)) : newTs(selK); sendCell(); drawCell(); openTile(selK); });
  cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const f = Math.exp(-e.deltaY * 0.0012); if (proj === 2 && gl) cam.zoom = Math.max(0.5, Math.min(80, cam.zoom * f)); else zoom = Math.max(0.6, Math.min(40, zoom * f)); }, { passive: false });

  // ---- controls ----------------------------------------------------------------------------
  function seg(id, cb) {
    $(id).addEventListener('click', (e) => { if (e.target.tagName !== 'BUTTON') return; [...$(id).children].forEach((b) => b.classList.toggle('on', b === e.target)); cb(e.target.dataset.v); });
  }
  seg('brush', (v) => { brush = +v; cv.classList.toggle('paint', brush >= 0); });
  seg('vec', (v) => { vec = v; tg.clearRect(0, 0, SW, SH); });
  seg('proj', (v) => { proj = +v; $('viewHint').textContent = proj === 2 ? 'Blocks: drag to move, Shift-drag or right-drag to turn and tilt, scroll to zoom, click a block to select it.' : 'Drag to turn, scroll to zoom (up to 40×), click a cell to select it, double-click it for its tile view.'; });
  $('res').value = String(RES);
  $('lev').value = String(NLEV);
  $('compute').value = USE_GPU ? '1' : '0';
  if (!HAS_GPU) { $('compute').options[1].disabled = true; $('compute').title = 'This browser has no WebGPU, so the model runs on the CPU'; }
  $('res').onchange = $('lev').onchange = $('compute').onchange = () => { const q = new URLSearchParams(); q.set('res', $('res').value); q.set('lev', $('lev').value); q.set('gpu', $('compute').value); if (presets[presetKey]) q.set('preset', presetKey); location.search = q.toString(); };
  const SPEED = { 1: { steps: 5, delay: 40 }, 2: { steps: 20, delay: 0 }, 3: { steps: 60, delay: 0 } };
  let speed = 2;
  seg('speed', (v) => { speed = +v; worker.postMessage(Object.assign({ cmd: 'speed' }, SPEED[v])); });
  const fmt = {
    co2: (v) => (Math.pow(2, +v)).toFixed(Math.pow(2, +v) < 1 ? 3 : 2).replace(/\.?0+$/, '') + '×',
    rotEnd: (v) => dur(Math.pow(2, +v) * 0.99727), rotYr: (v) => v + ' yr', oblAmp: (v) => +v ? '±' + (+v).toFixed(1) + '°' : 'off', oblPer: (v) => v + ' yr',
    solar: (v) => (+v).toFixed(1) + '%', obl: (v) => (+v).toFixed(1) + '°', oht: (v) => (+v).toFixed(2) + '×', brushSize: (v) => v
  };
  const banded = () => $('rad').value === 'banded' && NLEV >= 4;
  Object.assign(fmt, { ch4: (v) => { const x = Math.pow(2, +v); return x < 10 ? x.toFixed(2) : x.toFixed(0); }, o3: (v) => (+v).toFixed(2) + '×', h2o: (v) => Math.pow(2, +v).toFixed(2).replace(/\.?0+$/, '') + '×', aerTau: (v) => (+v).toFixed(2) });
  function radNote() {
    $('radNote').textContent = NLEV < 4 ? 'Banded radiation needs 4 or more levels (Levels, top bar); this run uses the simple scheme.' : $('rad').value === 'banded' ? 'Banded: every gas and the aerosol act in each band and each air layer. Several times slower than Simple. CO₂ 1× = 280 ppm.' : 'Simple: methane, ozone, water vapour and the aerosol shift the outgoing heat, the planetary albedo and the sunlight absorbed in the air by amounts worked out with the banded code on one reference column. CO₂ 1× = 280 ppm.';
  }
  const rotDays = () => Math.pow(2, +$('rot').value) * 0.99727, yearDays = () => Math.pow(2, +$('year').value);
  function params() {
    return Object.assign(ClimateModel.starParams(+$('star').value), { vegFeedback: $('veg').checked ? 1 : 0 }, baseParams(),
      { radScheme: banded() ? 'banded' : 'simple', ch4ppm: Math.pow(2, +$('ch4').value), o3Scale: +$('o3').value, h2oScale: Math.pow(2, +$('h2o').value), aerType: $('aer').value, aerTau: +$('aerTau').value });
  }
  const GASES = { air: [1004, 287, 1], n2: [1040, 296.8, 1.05], co2: [844, 188.9, 2.6], h2: [14300, 4124, 0.23], he: [12000, 3600, 0.2] }; // cp, R (J/kg/K), Rayleigh scattering per molecule relative to air
  let GP = {}; try { GP = JSON.parse(QS.get('gp') || '{}'); } catch (e) { } // ?gp={"name":value}: set model constants that have no control, for tuning runs
  function baseParams() {
    const gs = GASES[$('gas').value];
    return { ...GP, dayNight: $('dayNight').checked, cpAir: gs[0], rAir: gs[1], rayScale: gs[2], nlat: NLAT, nlon: NLON, nlev: NLEV, co2: Math.pow(2, +$('co2').value), S0: ClimateModel.DEFAULTS.S0 * +$('solar').value / 100, obliquity: +$('obl').value, oht: +$('oht').value, ocLayers: +$('ocLayers').value, ocAccel: +$('ocAccel').value, ocMoc: +$('ocMoc').value, ocSalt: +$('ocSalt').value, iceAccel: +$('iceAccel').value, vegDyn: +$('vegDyn').value, carbon: +$('carbon').value, carbEmit: +$('carbEmit').value, carbVolc: +$('carbVolc').value, ocDepth: +$('ocDepth').value, bathy: $('bathy').value, init: $('init').value,
      radius: 6.371e6 * +$('radius').value, gravity: 9.81 * +$('gravity').value, rotDays: rotDays(), locked: $('locked').checked, yearDays: yearDays(), ecc: +$('ecc').value, psurf: 1e5 * Math.pow(2, +$('psurf').value), geoFlux: +$('geo').value, peri: +$('peri').value, fixSeason: $('season').value === '' ? null : +$('season').value,
      oblAmp: +$('oblAmp').value, oblPeriodYr: +$('oblPer').value, rotEnd: $('rotRamp').checked && !$('locked').checked ? Math.pow(2, +$('rotEnd').value) * 0.99727 : null, rotRampYr: +$('rotYr').value,
      startTa: coldStart ? coldStart.Ta : null, startIce: coldStart ? coldStart.ice : 0 };
  }
  const dur = (d) => d < 2 ? (d * 24).toFixed(1) + ' h' : d < 1000 ? d.toFixed(d < 20 ? 1 : 0) + ' d' : (d / 365).toFixed(1) + ' yr';
  Object.assign(fmt, { radius: (v) => (+v).toFixed(3), gravity: (v) => (+v).toFixed(3), rot: () => $('locked').checked ? 'locked' : dur(rotDays()), year: () => dur(yearDays()),
    ecc: (v) => (+v).toFixed(2), psurf: (v) => Math.pow(2, +v).toFixed(+v < -3 ? 3 : 2), land: (v) => v + '%', geo: (v) => (+v).toFixed(2), peri: (v) => v + '°' });
  let coldStart = null;
  $('init').addEventListener('change', () => { coldStart = null; });
  $('season').onchange = () => { if (worker) worker.postMessage({ cmd: 'params', params: { fixSeason: params().fixSeason } }); };
  $('seasVar').onchange = () => drawSeasons();
  $('secVar').onchange = () => drawSection();
  const LIVE = { co2: 1, solar: 1, obl: 1, oht: 1 }, PLANET = { ch4: 1, o3: 1, h2o: 1, aerTau: 1, rotEnd: 1, rotYr: 1, oblAmp: 1, oblPer: 1, radius: 1, gravity: 1, rot: 1, year: 1, ecc: 1, psurf: 1, geo: 1, peri: 1 };
  function starNote() {
    const p = ClimateModel.starParams(+$('star').value);
    $('starNote').textContent = `${Math.round(100 * p.starFvis)}% of its light is visible (Sun: ${Math.round(100 * ClimateModel.visibleFraction(ClimateModel.SUN_TEFF))}%). Ice and snow reflect ${Math.round(100 * p.albIce)}% of it.`;
  }
  let restartTimer = 0;
  const restartSoon = () => { clearTimeout(restartTimer); restartTimer = setTimeout(start, 500); };
  $('rad').onchange = () => { radNote(); restartSoon(); }; $('aer').onchange = restartSoon; $('iceAccel').onchange = restartSoon; $('vegDyn').onchange = restartSoon; $('carbon').onchange = restartSoon; for (const id of ['carbEmit', 'carbVolc']) $(id).onchange = () => { if (worker) worker.postMessage({ cmd: 'params', params: { [id]: +$(id).value } }); }; $('ocLayers').onchange = restartSoon; $('ocMoc').onchange = restartSoon; $('ocSalt').onchange = restartSoon; radNote();
  $('star').onchange = () => { starNote(); restartSoon(); }; $('veg').onchange = restartSoon; starNote();
  function setPlanet(pl) {
    const P = Object.assign({}, TR.EARTH, pl);
    $('star').value = String(P.star || 5772); starNote(); $('gas').value = P.gas || 'air';
    $('radius').value = P.radius; $('gravity').value = P.gravity; $('rot').value = Math.log2(P.rotDays / 0.99727); $('locked').checked = P.locked;
    $('year').value = Math.log2(P.yearDays); $('ecc').value = P.ecc; $('psurf').value = Math.log2(P.psurf); $('solar').value = P.flux; $('obl').value = P.obliquity; $('co2').value = P.co2; $('geo').value = P.geoFlux; $('peri').value = P.peri; $('season').value = '';
    for (const id of Object.keys(fmt)) if ($(id + 'O')) $(id + 'O').textContent = fmt[id]($(id).value);
  }
  function makeTerrain() {
    const kind = $('terrain').value, opt = { relief: +$('relief').value, rough: +$('rough').value };
    const f = TR.flood(TR.generate(kind === 'flat' ? 'continents' : kind, seedNo, NLAT, NLON, opt), +$('land').value / 100, NLAT, NLON, +$('ocDepth').value);
    geo = f.geo; elev = f.elev; bathy = f.depth; if (kind === 'flat') { elev.fill(0); bathy.fill(0); } $('seedO').textContent = 'seed ' + seedNo;
    let hi = 0, lo = 0; for (let k = 0; k < N; k++) { if (elev[k] > hi) hi = elev[k]; if (bathy[k] > lo) lo = bathy[k]; }
    $('terrNote').textContent = kind === 'flat' ? 'Flat: no mountains, sea floor from the Sea floor setting.' : `This map: highest point ${Math.round(hi).toLocaleString()} m, deepest sea floor ${Math.round(lo).toLocaleString()} m.`;
  }
  function loadPreset(key) {
    presetKey = key; const P = presets[key]; custom.hidden = true; $('presetDesc').textContent = P.desc;
    coldStart = (P.world && P.world.start) || null; $('init').value = coldStart ? 'snowball' : 'warm';
    bathy = new Float32Array(N); $('terrNote').textContent = ''; $('terrSpec').value = '';
    if (P.world && P.world.data === 'mars' && typeof MarsData !== 'undefined') { geo = new Uint8Array(N).fill(1); elev = sampleMarsElev(); setPlanet(P.world.planet); $('terrain').value = 'flat'; $('land').value = 100; $('seedO').textContent = ''; $('terrNote').textContent = 'Measured Mars elevation (MOLA), raised 5 km so the northern plains sit near zero.'; }
    else if (P.world && P.world.map) { geo = presets[P.world.map].make(); elev = new Float32Array(N); setPlanet(P.world.planet); $('terrain').value = 'flat'; $('seedO').textContent = ''; }
    else if (P.world) { $('terrain').value = P.world.terrain; $('land').value = Math.round(P.world.land * 100); seedNo = P.world.seed || 1; setPlanet(P.world.planet); makeTerrain(); }
    else { geo = P.make(); elev = P.edElev && typeof EarthData !== 'undefined' ? sampleEDElev() : new Float32Array(N); setPlanet({}); $('terrain').value = 'flat'; $('seedO').textContent = ''; }
    if (!P.world || P.world.map) { let l = 0, w = 0; for (let j = 0; j < NLAT; j++) { const c = Math.cos((-90 + (j + 0.5) * 180 / NLAT) * Math.PI / 180); for (let i = 0; i < NLON; i++) { w += c; if (geo[j * NLON + i] === 1) l += c; } } $('land').value = Math.round(100 * l / w); }
    $('landO').textContent = fmt.land($('land').value);
    buildCoast(); ring = []; avg = null; emNote();
  }
  for (const [k, v] of Object.entries(TR.KINDS)) { const o = document.createElement('option'); o.value = k; o.textContent = v.name; $('terrain').appendChild(o); }
  function terrainChanged() {
    makeTerrain(); presetKey = 'custom'; custom.hidden = false; sel.value = 'custom'; $('presetDesc').textContent = 'Generated terrain.';
    buildCoast(); ring = []; avg = null; emNote(); if (worker) worker.postMessage({ cmd: 'geo', geo, elev, bathy });
  }
  { const o = document.createElement('option'); o.value = ''; o.textContent = 'Custom (settings below)'; $('terrSpec').appendChild(o); }
  for (const [k, v] of Object.entries(TR.SPECS)) { const o = document.createElement('option'); o.value = k; o.textContent = `${v.name}: relief ×${v.relief}, roughness ×${v.rough}, land ${v.land}%, ocean ${v.depth} m`; $('terrSpec').appendChild(o); }
  Object.assign(fmt, { relief: (v) => (+v).toFixed(2) + '×', rough: (v) => (+v).toFixed(2) + '×', ocDepth: (v) => (+v).toLocaleString() });
  $('terrSpec').onchange = () => {
    const sp = TR.SPECS[$('terrSpec').value]; if (!sp) return;
    $('terrain').value = sp.kind; $('relief').value = sp.relief; $('rough').value = sp.rough; $('land').value = sp.land; $('ocDepth').value = sp.depth;
    for (const id of ['relief', 'rough', 'land', 'ocDepth']) $(id + 'O').textContent = fmt[id]($(id).value);
    terrainChanged(); restartSoon(); // the layer stack is sized for the deepest water at the start of a run
  };
  for (const id of ['relief', 'rough']) { $(id + 'O').textContent = fmt[id]($(id).value); $(id).addEventListener('input', () => { $(id + 'O').textContent = fmt[id]($(id).value); }); $(id).addEventListener('change', () => { $('terrSpec').value = ''; if ($('terrain').value !== 'flat') { terrainChanged(); restartSoon(); } }); }
  $('ocDepthO').textContent = fmt.ocDepth($('ocDepth').value); $('ocDepth').addEventListener('input', () => { $('ocDepthO').textContent = fmt.ocDepth($('ocDepth').value); });
  $('ocDepth').addEventListener('change', () => { $('terrSpec').value = ''; if ($('terrain').value !== 'flat' && presetKey === 'custom') terrainChanged(); restartSoon(); });
  $('bathy').onchange = restartSoon; $('dayNight').onchange = restartSoon; $('gas').onchange = restartSoon; $('ocAccel').onchange = () => { if (worker) worker.postMessage({ cmd: 'params', params: { ocAccel: +$('ocAccel').value } }); };
  $('terrain').onchange = terrainChanged; $('land').addEventListener('change', terrainChanged);
  $('reseed').onclick = () => { seedNo = 1 + Math.floor(Math.random() * 99999); if ($('terrain').value === 'flat') $('terrain').value = 'continents'; terrainChanged(); };
  $('rotRamp').onchange = restartSoon;
  $('locked').onchange = () => { $('rotO').textContent = fmt.rot(); restartSoon(); };
  for (const id of Object.keys(fmt)) {
    const el = $(id), o = $(id + 'O'), up = () => { o.textContent = fmt[id](el.value); };
    el.addEventListener('input', () => { up(); if (LIVE[id]) { const p = params(); worker.postMessage({ cmd: 'params', params: Object.assign({ S0: p.S0, obliquity: p.obliquity, oht: p.oht }, id === 'co2' ? { co2: p.co2 } : {}) }); } else if (PLANET[id]) restartSoon(); }); up();
  }
  sel.onchange = () => { loadPreset(sel.value); start(); };
  $('play').onclick = () => { paused = !paused; $('play').textContent = paused ? 'Run' : 'Pause'; worker.postMessage({ cmd: 'pause', value: paused }); };
  $('restart').onclick = () => { paused = false; $('play').textContent = 'Pause'; start(); };

  // ---- worker --------------------------------------------------------------------------------
  let worker = null, lastT = 0, lastModelT = 0, rate = 0, hov = [], hovDirty = true, forceCpu = false, retryNote = '';
  const HOVMAX = 220;
  let pendingRestore = null; const hw = { compute: '', note: '', fps: 0, ft: 0, fn: 0 };
  function retryOnCpu(reason) {
    if (forceCpu || presetKey !== 'titan') return false;
    forceCpu = true; retryNote = reason + ' Restarting Titan with the 64-bit CPU reference core.';
    $('compute').value = '0'; paused = false; $('play').textContent = 'Pause'; start(); return true;
  }
  function start() {
    if (worker) worker.terminate();
    worker = new Worker('gcm-worker.js?v=titan-fix-20261229'); ring = []; avg = null; hist = []; rec = []; decades = []; decAcc = null; snap = null; lastT = 0; rate = 0; hw.compute = ''; seas = new Array(12).fill(null); meanDays = 30; hov = []; hovDirty = true; tsSel = newTs(selK); tsPin = newTs(tsPin.k);
    $('avg').textContent = 'Waiting for the first model steps…'; $('probe').textContent = ''; $('status').textContent = retryNote; drawCharts();
    worker.onerror = (e) => { const msg = 'Calculation stopped: ' + (e.message || 'worker error'); if (hw.compute === 'gpu' && retryOnCpu(msg)) return; paused = true; $('play').textContent = 'Run'; $('status').textContent = msg + '. Press Restart to try again.'; };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'status') $('status').textContent = retryNote || m.text;
      else if (m.type === 'gpu-failed') { if (retryOnCpu(m.text)) return; paused = true; $('play').textContent = 'Run'; $('status').textContent = m.text + ' Switch Compute to CPU.'; }
      else if (m.type === 'dump') saveRun(m.dump);
      else if (m.type === 'ready') { hw.compute = m.compute; hw.note = retryNote || m.note || ''; $('status').textContent = hw.note; meanDays = m.meanDays; if (m.compute !== 'gpu') { $('compute').value = '0'; if (m.note) forceCpu = true; } }
      else if (m.type === 'unstable') { if (hw.compute === 'gpu' && retryOnCpu('GPU numerical instability.')) return; paused = true; $('play').textContent = 'Run'; $('status').textContent = 'The model became numerically unstable; last valid fields retained. Press Restart.'; }
      else if (m.type === 'snap') {
        snap = m.snap; tsRecord(snap); if (tile) tile.update(); const now = performance.now();
        { // Hovmoller rows: band-averaged zonal anomaly of the chosen field
          const f = $('hovVar').value, latC = +$('hovLat').value, a = snap[f];
          if (a) {
            const j0 = Math.max(0, Math.floor((latC - 8 + 90) / 180 * NLAT)), j1 = Math.min(NLAT - 1, Math.floor((latC + 8 + 90) / 180 * NLAT));
            const row = new Float32Array(NLON);
            for (let i = 0; i < NLON; i++) { let sum = 0; for (let j = j0; j <= j1; j++) sum += a[j * NLON + i]; row[i] = sum / (j1 - j0 + 1); }
            let zm = 0; for (const v of row) zm += v / NLON;
            for (let i = 0; i < NLON; i++) row[i] -= zm;
            hov.push({ t: snap.time, row }); if (hov.length > HOVMAX) hov.shift(); hovDirty = true;
          }
        }
        if (!lastT) { lastT = now; lastModelT = snap.time; }
        else if (now - lastT > 1500) { rate = (snap.time - lastModelT) / 86400 / ((now - lastT) / 1000); lastT = now; lastModelT = snap.time; }
        dirty = true;
      } else if (m.type === 'preview') {
        if (!ring.length && m.means.days > 0) { average([m.means], true); drawCharts(); }
      } else if (m.type === 'means') {
        const perYr = Math.max(1, Math.round(yearDays() / meanDays)), cap = perYr * +$('avgWin').value;
        ring.push(m.means); while (ring.length > cap) ring.shift();
        record(m.means, perYr);
        if (snap) { const ph = ((snap.year - 0.5 * meanDays / yearDays()) % 1 + 1) % 1; seas[Math.min(11, Math.floor(ph * 12))] = m.means; }
        hist.push({ t: snap ? snap.year : hist.length / 12, Ta: m.means.global.Ta, ice: m.means.global.ice * 100 }); if (hist.length > 2400) { hist = hist.filter((_, i) => i % 2 === 1); }
        average(); drawCharts();
      }
    };
    worker.postMessage({ cmd: 'init', params: Object.assign(params(), QS.get('topo') === '0' ? { topoDyn: 0 } : {}), // ?topo=0: terrain only changes drag, rain and temperature
      geo, elev, bathy: $('bathy').value === 'flat' ? null : bathy, spinYears: 30, paused, gpu: USE_GPU && !forceCpu, restore: pendingRestore });
    pendingRestore = null; if (selK >= 0) worker.postMessage({ cmd: 'cell', k: selK });
    worker.postMessage(Object.assign({ cmd: 'speed' }, SPEED[speed]));
  }
  // long-run record: one row of global numbers per averaging period, and the zonal means of each decade
  let rec = [], decades = [], decAcc = null;
  const DKEYS = ['zTa', 'zTs', 'zIce', 'zU0', 'zU1', 'zP', 'zE', 'zASR', 'zOLR', 'psi', 'HA', 'HO', 'HT'];
  function record(m, perYr) {
    const g = m.global, o = snap && snap.ocean, yr = snap ? snap.year : rec.length / perYr;
    rec.push([yr, g.Ta, g.ice * 100, g.ASR, g.OLR, g.imbalance, g.albedo, g.P, o ? o.t1 : NaN, o && o.t2 != null ? o.t2 : NaN, o && o.t3 != null ? o.t3 : NaN, snap && snap.carbon ? snap.carbon.ppm : NaN, snap && snap.carbon ? snap.carbon.land : NaN, snap && snap.iceVol != null ? snap.iceVol / 1e15 : NaN]);
    if (rec.length > 20000) rec.splice(0, rec.length - 20000);
    if (!decAcc) { decAcc = { n: 0, y0: yr - 1 / perYr, s: {} }; for (const k of DKEYS) decAcc.s[k] = new Float64Array(m[k].length); decAcc.Ta = 0; decAcc.ice = 0; }
    for (const k of DKEYS) for (let j = 0; j < m[k].length; j++) decAcc.s[k][j] += m[k][j];
    decAcc.n++; decAcc.Ta += g.Ta; decAcc.ice += g.ice * 100;
    if (decAcc.n >= 10 * perYr) {
      const d = { year_start: +decAcc.y0.toFixed(2), year_end: +yr.toFixed(2), global_Tair_C: +(decAcc.Ta / decAcc.n).toFixed(3), sea_ice_pct: +(decAcc.ice / decAcc.n).toFixed(3) };
      for (const k of DKEYS) d[k] = Array.from(decAcc.s[k], v => +(v / decAcc.n).toFixed(4));
      decades.push(d); if (decades.length > 200) decades.shift(); decAcc = null;
    }
    $('recNote').textContent = `Long-run record: ${rec.length} averaging periods (${(rec.length / perYr).toFixed(1)} years), ${decades.length} complete decade${decades.length === 1 ? '' : 's'}.`;
    const len = +$('runLen').value;
    if (len && snap && snap.year >= len && !paused) { $('play').click(); $('status').textContent = `Reached ${len} model year${len > 1 ? 's' : ''}: paused. Download the long-run record, or press Run to continue.`; $('runLen').value = '0'; }
  }
  // score against observations: only meaningful for the Modern Earth map; uses the months in the averaging window
  let sc = null;
  function scoreRun() {
    sc = null;
    if (presetKey !== 'modern' || typeof ClimateScore === 'undefined' || !ring.length || !avg) return;
    const m = { Ta: new Float32Array(N), P: new Float32Array(N), ice: new Float32Array(N), u250: avg.zU0 };
    for (const r of ring) for (let k = 0; k < N; k++) { m.Ta[k] += r.Ta[k] / ring.length; m.P[k] += r.P[k] / ring.length; m.ice[k] += r.ice[k] / ring.length; }
    sc = ClimateScore.score(m, NLAT, NLON, geo); sc.months = ring.length;
  }
  // Rain-belt check after Bischoff and Schneider (2014): rain-weighted latitude within 30° of the equator, the latitude where the
  // atmosphere's energy transport changes sign, and their first-order estimate -F0 / (a * net energy input at the equator)
  function rainBelt() {
    const m = ring.length && ring[ring.length - 1]; if (!m || $('locked').checked) return null;
    const lat = m.lat, latE = m.latE, P = m.zP, H = m.HA, a = 6.371e6 * +$('radius').value;
    let sw = 0, sl = 0, je = 0, efe = NaN;
    for (let j = 0; j < lat.length; j++) if (Math.abs(lat[j]) <= 30) { const w = P[j] * P[j] * P[j] * Math.cos(lat[j] * Math.PI / 180); sw += w; sl += w * lat[j]; }
    if (!(sw > 0)) return null;
    for (let j = 0; j < latE.length; j++) if (Math.abs(latE[j]) < Math.abs(latE[je])) je = j;
    for (let j = 0; j < latE.length - 1; j++) if (H[j] * H[j + 1] < 0 && Math.abs(latE[j]) < 40) { const z = latE[j] + (latE[j + 1] - latE[j]) * H[j] / (H[j] - H[j + 1]); if (!(Math.abs(z) > Math.abs(efe))) efe = z; }
    if (je < 1 || je > latE.length - 2) return { rain: sl / sw, efe, th: NaN };
    const nei = (H[je + 1] - H[je - 1]) * 1e15 / (2 * Math.PI * a * a * (Math.sin(latE[je + 1] * Math.PI / 180) - Math.sin(latE[je - 1] * Math.PI / 180)));
    return { rain: sl / sw, efe, th: nei > 2 ? -H[je] * 1e15 / (2 * Math.PI * a * a * nei) * 180 / Math.PI : NaN };
  }
  const AKEYS = ['zTa', 'zTs', 'zIce', 'zU0', 'zU1', 'zT0', 'zT1', 'zP', 'zE', 'zASR', 'zOLR', 'psi', 'HA', 'HO', 'HT', 'HOd', 'HOl', 'HOm', 'HOa'];
  function average(samples = ring, provisional = false) {
    if (!samples.length) { avg = null; sc = null; return; }
    avg = { lat: samples[0].lat, latE: samples[0].latE, n: samples.length, last: samples[samples.length - 1], provisional };
    for (const k of AKEYS) { const o = new Float64Array(samples[0][k].length); for (const m of samples) for (let j = 0; j < o.length; j++) o[j] += m[k][j] / samples.length; avg[k] = o; }
    if (provisional) { sc = null; $('avg').textContent = `Provisional mean of ${samples[0].days.toFixed(2)} model days; full seasonal interval requires ${meanDays.toFixed(1)} days.`; return; }
    scoreRun();
    $('avg').textContent = Math.abs(meanDays - 30.4) < 1 ? ring.length > 24 ? `mean of last ${(ring.length / 12).toFixed(1)} years` : `mean of last ${ring.length} month${ring.length > 1 ? 's' : ''}` : `mean of last ${ring.length} × ${+meanDays.toFixed(1)} days`;
  }

  // ---- charts ----------------------------------------------------------------------------------
  const C0 = '#dfe7f1', C1 = '#ff9f43', C2 = '#4cc3ff';
  function chart(id, o) {
    const c = $(id), g = c.getContext('2d'), W = c.width, H = c.height, ml = 38, mr = 8, mt = 6, mb = 18;
    g.clearRect(0, 0, W, H);
    let lo = Infinity, hi = -Infinity;
    for (const s of o.series) for (const v of s.y) { if (v < lo) lo = v; if (v > hi) hi = v; }
    for (const m of o.marks || []) { lo = Math.min(lo, m.y); hi = Math.max(hi, m.y); }
    if (!isFinite(lo)) { lo = 0; hi = 1; }
    if (o.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (hi - lo < (o.minSpan || 1e-6)) { const m = (hi + lo) / 2, h = (o.minSpan || 1) / 2; lo = m - h; hi = m + h; }
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const x0 = o.x0 === undefined ? -90 : o.x0, x1 = o.x1 === undefined ? 90 : o.x1;
    const X = (x) => ml + (x - x0) / (x1 - x0 || 1) * (W - ml - mr), Y = (y) => mt + (hi - y) / (hi - lo) * (H - mt - mb);
    g.font = '10.5px system-ui'; g.fillStyle = '#8696aa'; g.strokeStyle = '#243243'; g.lineWidth = 1;
    const step = niceStep((hi - lo) / 4);
    g.textAlign = 'right';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { g.beginPath(); g.moveTo(ml, Y(v)); g.lineTo(W - mr, Y(v)); g.stroke(); g.fillText(+v.toFixed(6), ml - 4, Y(v) + 3); }
    g.textAlign = 'center';
    if (o.x0 === undefined) for (let v = -90; v <= 90; v += 30) { g.fillText(v === 0 ? 'Eq' : Math.abs(v) + (v < 0 ? '°S' : '°N'), X(v), H - 5); g.beginPath(); g.moveTo(X(v), mt); g.lineTo(X(v), H - mb); g.stroke(); }
    else if (o.xlab) { g.textAlign = 'left'; g.fillText(o.xlab[0], ml, H - 5); g.textAlign = 'right'; g.fillText(o.xlab[1], W - mr, H - 5); }
    else { g.fillText(x0.toFixed(1) + ' yr', ml + 18, H - 5); g.fillText(x1.toFixed(1) + ' yr', W - mr - 18, H - 5); }
    if (lo < 0 && hi > 0) { g.strokeStyle = '#4a5d75'; g.beginPath(); g.moveTo(ml, Y(0)); g.lineTo(W - mr, Y(0)); g.stroke(); }
    for (const s of o.series) {
      g.strokeStyle = s.c; g.lineWidth = s.dash ? 1.2 : 1.8; g.setLineDash(s.dash ? [4, 3] : []); g.beginPath();
      s.y.forEach((v, i) => { const xx = X(s.x[i]), yy = Y(v); if (i) g.lineTo(xx, yy); else g.moveTo(xx, yy); }); g.stroke(); g.setLineDash([]);
    }
    for (const m of o.marks || []) { const xx = X(m.x), yy = Y(m.y); g.fillStyle = m.c; g.strokeStyle = '#0b1118'; g.lineWidth = 1; g.beginPath(); g.moveTo(xx, yy - 5); g.lineTo(xx + 5, yy); g.lineTo(xx, yy + 5); g.lineTo(xx - 5, yy); g.closePath(); g.fill(); g.stroke(); }
  }
  function niceStep(r) { const p = Math.pow(10, Math.floor(Math.log10(r))), f = r / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; }
  function emMarks() {
    const r = EM2009.runs[presetKey], T = [], H = [];
    if (!r) return { T, H };
    for (const [h, s] of [['NH', 1], ['SH', -1]]) {
      const v = r[h];
      T.push({ x: s * 2, y: v.Teq, c: C1 }, { x: s * 87, y: v.Tpole, c: C1 });
      H.push({ x: s * v.HTlat, y: s * v.HTmax, c: C0 }, { x: s * v.HOlat, y: s * v.HOmax, c: C2 });
    }
    return { T, H };
  }
  function emNote() {
    $('emNote').textContent = EM2009.runs[presetKey] ? 'Diamonds: values reported by Enderton & Marshall (2009) for this geometry (annual means of a coupled GCM).' : '';
  }
  const hexRGB = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  function ramp(cm, t) {
    const s = CM[cm]; t = Math.min(1, Math.max(0, t));
    for (let i = 1; i < s.length; i++) if (t <= s[i][0]) { const a = hexRGB(s[i - 1][1]), b = hexRGB(s[i][1]), f = (t - s[i - 1][0]) / (s[i][0] - s[i - 1][0] || 1); return `rgb(${a.map((v, c) => Math.round(v + (b[c] - v) * f)).join(',')})`; }
    return s[s.length - 1][1];
  }
  const SEASV = { zTa: 'thermal', zP: 'rain', zIce: 'gray', zSol: 'speed', zU0: 'div' };
  const hemi = (m, sgn) => { let s = 0, w = 0; m.lat.forEach((l, j) => { if (l * sgn > 0) { const c = Math.cos(l * Math.PI / 180); s += m.zTa[j] * c; w += c; } }); return s / w; };
  function drawSeasons() {
    const key = $('seasVar').value, c = $('cSeas'), g = c.getContext('2d'), W = c.width, H = c.height, ml = 38, mr = 8, mt = 6, mb = 18, pw = W - ml - mr, ph = H - mt - mb;
    g.clearRect(0, 0, W, H); g.fillStyle = '#0b131d'; g.fillRect(ml, mt, pw, ph);
    let lo = Infinity, hi = -Infinity;
    for (const m of seas) if (m) for (const v of m[key]) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (key === 'zU0' && isFinite(lo)) { hi = Math.max(Math.abs(lo), Math.abs(hi)); lo = -hi; }
    if (key === 'zIce') { lo = 0; hi = 1; }
    if (hi - lo < 1e-9) hi = lo + 1;
    $('seasRange').textContent = isFinite(lo) ? `(colours span ${+lo.toFixed(1)} to ${+hi.toFixed(1)})` : '';
    seas.forEach((m, b) => { if (!m) return; const n = m[key].length; for (let j = 0; j < n; j++) { g.fillStyle = ramp(SEASV[key], (m[key][j] - lo) / (hi - lo)); g.fillRect(ml + b * pw / 12, mt + (n - 1 - j) * ph / n, pw / 12 + 0.6, ph / n + 0.6); } });
    g.font = '10.5px system-ui'; g.fillStyle = '#8696aa'; g.textAlign = 'right';
    for (let v = -60; v <= 60; v += 30) g.fillText(v === 0 ? 'Eq' : Math.abs(v) + (v < 0 ? '°S' : '°N'), ml - 4, mt + (90 - v) / 180 * ph + 3);
    g.textAlign = 'center';
    ['N spring', 'N summer', 'N autumn', 'N winter'].forEach((t, i) => g.fillText(t, ml + (i + 0.5) * pw / 4, H - 5));
    g.strokeStyle = '#243243'; for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(ml + i * pw / 4, mt); g.lineTo(ml + i * pw / 4, H - mb); g.stroke(); }
    if (snap) {
      const x = ml + snap.orb.phase * pw; g.strokeStyle = '#ffffff'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, mt); g.lineTo(x, H - mb); g.stroke(); g.lineWidth = 1;
      const y = mt + (90 - snap.orb.dec) / 180 * ph; g.fillStyle = '#ffd24a'; g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill();
    }
    const xs = [], n = [], s = []; seas.forEach((m, b) => { if (m) { xs.push((b + 0.5) / 12); n.push(hemi(m, 1)); s.push(hemi(m, -1)); } });
    chart('cSeasL', { series: xs.length ? [{ x: xs, y: n, c: C1 }, { x: xs, y: s, c: C2 }] : [], x0: 0, x1: 1, minSpan: 4, xlab: ['N spring equinox', 'one year later'] });
  }
  const SECV = { xU: 'div', xT: 'thermal', xQ: 'rain', xPsi: 'div' };
  function drawSection() {
    const key = $('secVar').value, c = $('cSec'), g = c.getContext('2d'), W = c.width, H = c.height, ml = 38, mr = 8, mt = 6, mb = 18, pw = W - ml - mr, ph = H - mt - mb;
    g.clearRect(0, 0, W, H); g.fillStyle = '#0b131d'; g.fillRect(ml, mt, pw, ph);
    g.font = '10.5px system-ui'; g.fillStyle = '#8696aa';
    if (key === 'xMoc') { // overturning of the ocean: northward flow above each depth, summed around the globe
      const oz = snap && snap.ocZ, a = oz && oz.psi;
      if (!a) { $('secRange').textContent = ''; g.textAlign = 'center'; g.fillText('needs deep currents and more than one ocean layer', ml + pw / 2, mt + ph / 2); return; }
      const zb = oz.z[oz.layers], yz = (z) => mt + ph * Math.sqrt(z / zb), ne = NLAT - 1; let hi = 1e-9;
      for (const v of a) if (Math.abs(v) > hi) hi = Math.abs(v);
      $('secRange').textContent = `(±${+hi.toFixed(1)}; red: northward near the surface, southward at depth)`;
      for (let l = 0; l < oz.layers - 1; l++) { const y0 = yz(0.5 * (oz.z[l] + oz.z[l + 1])), y1 = yz(0.5 * (oz.z[l + 1] + oz.z[l + 2])); for (let j = 0; j < ne; j++) { g.fillStyle = ramp('div', 0.5 + 0.5 * a[l * ne + j] / hi); g.fillRect(ml + (j + 0.5) * pw / NLAT, y0, pw / NLAT + 0.6, y1 - y0 + 0.6); } }
      g.fillStyle = '#8696aa'; g.textAlign = 'right';
      for (const z of [0, 100, 500, 1000, 2000, 4000, 8000]) if (z <= zb) g.fillText(z + (z === 0 ? ' m' : ''), ml - 4, yz(z) + (z === 0 ? 8 : 3));
      g.textAlign = 'center'; for (let v = -60; v <= 60; v += 30) g.fillText(v === 0 ? 'Eq' : Math.abs(v) + (v < 0 ? '°S' : '°N'), ml + (v + 90) / 180 * pw, H - 5);
      return;
    }
    if (key === 'xOc' || key === 'xOcS') { // zonal-mean ocean temperature or salinity of the latest state; depth axis stretched near the surface
      const oz = snap && snap.ocZ, sal = key === 'xOcS', F = oz && (sal ? oz.S : oz.T);
      if (!F) { $('secRange').textContent = ''; g.textAlign = 'center'; g.fillText('needs more than one ocean layer', ml + pw / 2, mt + ph / 2); return; }
      const zb = oz.z[oz.layers], yz = (z) => mt + ph * Math.sqrt(z / zb); let lo = Infinity, hi = -Infinity;
      for (const v of F) if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo < 1e-9) hi = lo + 1; $('secRange').textContent = `(${+lo.toFixed(sal ? 2 : 1)} to ${+hi.toFixed(sal ? 2 : 1)})`;
      for (let l = 0; l < oz.layers; l++) for (let j = 0; j < NLAT; j++) { const v = F[l * NLAT + j]; if (!isFinite(v)) continue; g.fillStyle = ramp(sal ? 'vapor' : 'thermal', (v - lo) / (hi - lo)); g.fillRect(ml + j * pw / NLAT, yz(oz.z[l]), pw / NLAT + 0.6, yz(oz.z[l + 1]) - yz(oz.z[l]) + 0.6); }
      g.fillStyle = '#8696aa'; g.textAlign = 'right';
      for (const z of [0, 100, 500, 1000, 2000, 4000, 8000]) if (z <= zb) g.fillText(z + (z === 0 ? ' m' : ''), ml - 4, yz(z) + (z === 0 ? 8 : 3));
      g.textAlign = 'center'; for (let v = -60; v <= 60; v += 30) g.fillText(v === 0 ? 'Eq' : Math.abs(v) + (v < 0 ? '°S' : '°N'), ml + (v + 90) / 180 * pw, H - 5);
      return;
    }
    const m = avg && avg.last, a = m && m[key];
    if (!a) { $('secRange').textContent = ''; g.textAlign = 'center'; g.fillText('fills in after the first averaging period', ml + pw / 2, mt + ph / 2); return; }
    const nl = m.nlev, rows = key === 'xPsi' ? nl - 1 : nl, n = a.length / rows, ps = +$('psurf').value, pb = 1000 * Math.pow(2, ps);
    let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (SECV[key] === 'div') { hi = Math.max(Math.abs(lo), Math.abs(hi)); lo = -hi; }
    if (hi - lo < 1e-9) hi = lo + 1;
    $('secRange').textContent = `(${+lo.toFixed(1)} to ${+hi.toFixed(1)})`;
    // levels are equal-mass layers; streamfunction rows sit on the interfaces between them, at cell edges in latitude
    for (let l = 0; l < rows; l++) {
      const y0 = key === 'xPsi' ? (l + 0.5) / nl : l / nl, y1 = key === 'xPsi' ? (l + 1.5) / nl : (l + 1) / nl;
      for (let j = 0; j < n; j++) { g.fillStyle = ramp(SECV[key], (a[l * n + j] - lo) / (hi - lo)); g.fillRect(ml + (key === 'xPsi' ? j + 0.5 : j) * pw / NLAT, mt + y0 * ph, pw / NLAT + 0.6, (y1 - y0) * ph + 0.6); }
    }
    g.fillStyle = '#8696aa'; g.textAlign = 'right';
    for (const f of [0, 0.25, 0.5, 0.75, 1]) g.fillText(Math.round(f * pb) + (f === 0 ? ' hPa' : ''), ml - 4, mt + f * ph + (f === 0 ? 8 : f === 1 ? 0 : 3));
    g.textAlign = 'center';
    for (let v = -60; v <= 60; v += 30) g.fillText(v === 0 ? 'Eq' : Math.abs(v) + (v < 0 ? '°S' : '°N'), ml + (v + 90) / 180 * pw, H - 5);
  }
  function seasonText(o) {
    const obl = +$('obl').value, ecc = +$('ecc').value, held = $('season').value !== '' ? ' (held)' : '';
    if (Math.abs(obl) < 1 && ecc < 0.01) return 'no seasons';
    const t = [];
    if (Math.abs(obl) >= 1) t.push('northern ' + ['spring', 'summer', 'autumn', 'winter'][Math.floor(o.ls / 90) % 4] + held, 'Sun overhead ' + Math.abs(o.dec).toFixed(0) + '°' + (o.dec >= 0 ? 'N' : 'S'));
    if (ecc >= 0.01) t.push('sunlight ×' + (1 / (o.r * o.r)).toFixed(2));
    return t.join(' · ');
  }
  function drawHov() {
    const c = $('cHov'), g = c.getContext('2d'), W = c.width, H = c.height, ml = 38, mr = 8, mt = 6, mb = 18, pw = W - ml - mr, ph = H - mt - mb;
    g.clearRect(0, 0, W, H); g.fillStyle = '#0b131d'; g.fillRect(ml, mt, pw, ph);
    g.font = '10.5px system-ui'; g.fillStyle = '#8696aa';
    if (!hov.length) { $('hovRange').textContent = ''; g.textAlign = 'center'; g.fillText('builds up as the model runs', ml + pw / 2, mt + ph / 2); return; }
    let hi = 0;
    for (const e of hov) for (const v of e.row) hi = Math.max(hi, Math.abs(v));
    hi = Math.max(hi, $('hovVar').value === 'psa' ? 0.3 : $('hovVar').value === 'precip' ? 1 : 0.5);
    $('hovRange').textContent = `(±${hi < 1 ? hi.toFixed(2) : hi.toFixed(1)})`;
    const sh = ph / HOVMAX;
    hov.forEach((e, r) => {
      const y = mt + ph - (hov.length - r) * sh;
      for (let i = 0; i < NLON; i++) { g.fillStyle = ramp($('hovVar').value === 'precip' ? 'rain' : 'div', (e.row[i] / hi + 1) / 2); g.fillRect(ml + i * pw / NLON, y, pw / NLON + 0.6, sh + 0.7); }
    });
    g.fillStyle = '#8696aa'; g.textAlign = 'center';
    for (let v = -180; v <= 180; v += 60) g.fillText(Math.abs(v) + (v < 0 ? '°W' : v > 0 ? '°E' : ''), ml + (v + 180) / 360 * pw, H - 5);
    if (hov.length > 1) {
      const day = 86400, span = (hov[hov.length - 1].t - hov[0].t) / day;
      g.textAlign = 'right'; g.fillText('now', ml - 4, mt + ph); g.fillText(span < 20 ? `${span.toFixed(1)} d ago` : `${(span / 30.4).toFixed(1)} mo ago`, ml - 4, mt + ph - (hov.length - 1) * sh + 4);
    }
  }
  $('hovVar').onchange = $('hovLat').onchange = () => { hov = []; hovDirty = true; };
  function drawCharts() {
    drawSection();
    drawHov();
    const a = avg, e = emMarks();
    const z = (k, c) => ({ x: a.lat, y: a[k], c }), ze = (k, c) => ({ x: a.latE, y: a[k], c }), R = ref && ref.avg, rz = (k) => R && R[k] ? [{ x: R[k].length === R.lat.length ? R.lat : R.latE, y: R[k], c: '#9fb3c8', dash: true }] : [];
    chart('cT', { series: a ? [...rz('zTa'), z('zTa', C1)] : [], marks: e.T, minSpan: 10 });
    chart('cU', { series: a ? [...rz('zU0'), z('zU0', C1), z('zU1', C2)] : [], zero: true, minSpan: 10 });
    chart('cPsi', { series: a ? [...rz('psi'), ze('psi', C0)] : [], zero: true, minSpan: 20 });
    chart('cP', { series: a ? [...rz('zP'), z('zP', C1), z('zE', C2)] : [], zero: true, minSpan: 2 });
    // the transport the radiation budget requires: net radiation summed from the south pole to each latitude
    let imp = [];
    if (a && a.zASR) {
      const re = 6.371e6 * +$('radius').value, ar = a.lat.map((l) => 2 * Math.PI * re * re * (Math.sin((l + 90 / NLAT) * Math.PI / 180) - Math.sin((l - 90 / NLAT) * Math.PI / 180)));
      let tot = 0, at = 0; a.lat.forEach((l, j) => { tot += (a.zASR[j] - a.zOLR[j]) * ar[j]; at += ar[j]; });
      const y = []; let c = 0; for (let j = 0; j < a.latE.length; j++) { c += (a.zASR[j] - a.zOLR[j] - tot / at) * ar[j]; y.push(c / 1e15); }
      imp = [{ x: a.latE, y, c: '#7be07b', dash: true }];
    }
    chart('cH', { series: a ? [...rz('HT'), ...imp, ze('HT', C0), ze('HA', C1), ze('HO', C2)] : [], marks: e.H, zero: true, minSpan: 2 });
    drawSeasons();
    const hx = hist.map(h => h.t);
    chart('cS', { series: [{ x: hx, y: hist.map(h => h.Ta), c: C1 }, { x: hx, y: hist.map(h => h.ice), c: C2 }], x0: hx[0] || 0, x1: hx[hx.length - 1] || 1, minSpan: 5 });
  }
  function drawAxis() { // side view: star on the left, tilted spin axis, a tick that turns once per rotation
    const c = $('axis'), g = c.getContext('2d'), o = snap && snap.orb; g.clearRect(0, 0, c.width, c.height); if (!o || o.obl == null) return;
    const cx = 92, cy = 50, R = 26, locked = $('locked').checked, a = (locked ? 0 : o.dec) * DEG; // tilt toward the star = the sun's declination
    g.strokeStyle = '#f5c542'; g.fillStyle = '#f5c542'; g.lineWidth = 1.5;
    for (const y of [-12, 0, 12]) { g.beginPath(); g.moveTo(6, cy + y); g.lineTo(46, cy + y); g.stroke(); g.beginPath(); g.moveTo(52, cy + y); g.lineTo(44, cy + y - 4); g.lineTo(44, cy + y + 4); g.fill(); }
    g.save(); g.translate(cx, cy); g.rotate(-a);
    g.fillStyle = '#1d3a5f'; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
    g.fillStyle = 'rgba(0,0,0,.55)'; g.save(); g.rotate(a); g.beginPath(); g.arc(0, 0, R, -Math.PI / 2, Math.PI / 2); g.fill(); g.restore();
    g.strokeStyle = '#9fb3c8'; g.lineWidth = 1; g.beginPath(); g.ellipse(0, 0, R, R * 0.18, 0, 0, 7); g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, -R - 12); g.lineTo(0, R + 12); g.stroke();
    if (!locked) { const ph = (snap.time / 86400 / o.rotDays % 1) * 2 * Math.PI, x = R * Math.sin(ph); if (Math.cos(ph) > 0) { g.fillStyle = '#ff6b6b'; g.beginPath(); g.arc(x, R * 0.18 * Math.cos(ph), 3, 0, 7); g.fill(); } }
    g.restore();
    g.fillStyle = '#9fb3c8'; g.font = '11px system-ui'; g.textAlign = 'center';
    g.fillText(`tilt ${o.obl.toFixed(1)}°  ·  ${locked ? 'locked' : dur(o.rotDays)}`, c.width / 2, c.height - 4);
  }
  function drawStats() {
    drawAxis();
    if (!snap) return;
    let pw = 0, w = 0, jet = 0;
    for (let j = 0; j < NLAT; j++) { const c = Math.cos((-90 + (j + 0.5) * 180 / NLAT) * DEG); for (let i = 0; i < NLON; i++) { const k = j * NLON + i; pw += snap.precip[k] * c; w += c; jet = Math.max(jet, Math.hypot(snap.uu[k], snap.vu[k])); } }
    const st = [[snap.global.Ta.toFixed(1) + ' °C', 'Global mean air temperature'], [(snap.global.ice * 100).toFixed(1) + ' %', 'Sea-ice cover'],
      [(snap.global.imbalance >= 0 ? '+' : '') + snap.global.imbalance.toFixed(1) + ' W/m²', 'Top-of-atmosphere imbalance'], [(pw / w).toFixed(2) + ' mm/d', 'Global precipitation'], [jet.toFixed(0) + ' m/s', 'Strongest jet-level wind']];
    if (snap.gasF && (Math.abs(snap.gasF.lw) > 0.05 || Math.abs(snap.gasF.alb) > 3e-4 || Math.abs(snap.gasF.atm) > 2e-3)) {
      const f = snap.gasF, sg = (x, d) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d);
      st.push([`${sg(f.lw, 1)} / ${sg(-f.alb * 0.25 * params().S0, 1)} W/m²`, 'Gases and aerosol on a reference column: heat trapped / sunlight absorbed by the planet']);
      st.push([`${sg(f.sfc, 1)} W/m²`, 'Same column: sunlight reaching the surface']);
    }
    if (sc) {
      const f = (x, d) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d);
      st.push([`${f(sc.T.bias, 1)} / ${sc.T.rmse.toFixed(1)} °C`, `Against observations (${sc.months >= 12 ? 'annual mean' : sc.months + ' months so far'}): temperature bias / RMS error, pattern r = ${sc.T.corr.toFixed(2)}`]);
      st.push([`${f(sc.P.bias, 2)} / ${sc.P.rmse.toFixed(2)} mm/d`, `Against observations: rain bias / RMS error, pattern r = ${sc.P.corr.toFixed(2)}`]);
      st.push([`${sc.ice.nh.toFixed(1)} / ${sc.ice.sh.toFixed(1)} M km²`, `Sea-ice extent north / south (observed ${sc.ice.nhObs.toFixed(1)} / ${sc.ice.shObs.toFixed(1)})`]);
      if (sc.jet) st.push([`${sc.jet.nh.speed.toFixed(0)} m/s at ${Math.abs(sc.jet.nh.lat).toFixed(0)}°N, ${sc.jet.sh.speed.toFixed(0)} at ${Math.abs(sc.jet.sh.lat).toFixed(0)}°S`, `Jet (observed ${sc.jet.nhObs.speed.toFixed(0)} m/s at ${Math.abs(sc.jet.nhObs.lat).toFixed(0)}°N, ${sc.jet.shObs.speed.toFixed(0)} at ${Math.abs(sc.jet.shObs.lat).toFixed(0)}°S)`]);
    }
    if (snap.fix && Math.abs(snap.fix.rate) > 0.005) st.push([`${snap.fix.rate >= 0 ? '+' : '−'}${Math.abs(snap.fix.rate).toFixed(1)} W/m²`, 'Energy fixer: heating that cancels what the numerics create or lose']);
    if (snap.ocZ && snap.ocZ.psi) {
      let hi = 0, lo = 0; for (const v of snap.ocZ.psi) { if (v > hi) hi = v; if (v < lo) lo = v; }
      st.push([`${hi.toFixed(0)} / ${(-lo).toFixed(0)} Sv`, 'Ocean overturning: strongest cell turning northward / southward at the surface']);
    }
    if (snap.ocean && snap.ocean.layers > 1) {
      const o = snap.ocean, d = o.t3 != null;
      st.push([`${o.t1.toFixed(1)} / ${o.t2.toFixed(1)}${d ? ' / ' + o.t3.toFixed(1) : ''} °C`, `Ocean: mixed layer / ${d ? `to ${Math.round(o.thermoZ)} m / below` : 'below'}`]);
      if (snap.snow) { const nl = Math.round(Math.sqrt(geo.length / 2)), no = 2 * nl; let a = 0, w = 0, m = 0; for (let j = 0; j < nl; j++) { const c = Math.cos((j + 0.5 - nl / 2) * Math.PI / nl); for (let i = 0; i < no; i++) { const k = j * no + i; if (geo[k] !== 1) continue; w += c; if (snap.snow[k] > 15) a += c; if (snap.snow[k] > m) m = snap.snow[k]; } } if (w > 0) st.push([`${(100 * a / w).toFixed(0)} % / ${(m / 3).toFixed(0)} cm`, 'Snow: share of land covered (deeper than 5 cm) / deepest']); }
      if (snap.tracer) { const t = snap.tracer, pc = x => (100 * x).toFixed(x > 0.995 && x < 1.005 ? 1 : 0) + '%'; st.push([[t.air ? pc(t.keptA) + ' air' : '', t.sea ? pc(t.keptO) + ' sea' : ''].filter(Boolean).join(' / '), `Tracer still there, of all released (${t.kind ? 'smoke or dust' : 'dye'}${t.src ? ', steady source' : ''})`]); }
      if (snap.iceVol != null) st.push([`${(snap.iceVol / 1e15).toFixed(1)} M km³`, 'Ice sheets: volume of land ice (Earth today: about 30)']);
      if (ref) { const d = snap.global.Ta - ref.snap.global.Ta; st.push([`${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} °C`, `Global air temperature against the held reference (${ref.label})`]); }
      if (snap.carbon) { const c = snap.carbon, f = x => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(Math.abs(x) < 10 ? 2 : 0);
        st.push([`${c.ppm.toFixed(c.ppm < 100 ? 1 : 0)} ppm`, 'Carbon cycle: CO₂ in the air']);
        st.push([`${c.atm.toFixed(0)} / ${c.land.toFixed(0)} / ${(c.surf + c.deep).toFixed(0)} Gt`, 'Carbon held: air / plants and soil / ocean']);
        st.push([`${f(c.resp - c.npp)} / ${f(-c.sea)} / ${f(c.volc + c.emit - c.weath)}`, 'Carbon into the air (Gt a year): from land / from sea / volcanoes and emissions minus rock weathering']); }
      if (snap.sss) { let lo = Infinity, hi = -Infinity; for (let k = 0; k < snap.sss.length; k++) if (geo[k] !== 1 && snap.to2 && snap.depth[k] > 0) { const v = snap.sss[k]; if (v < lo) lo = v; if (v > hi) hi = v; } if (hi >= lo) st.push([`${lo.toFixed(1)} to ${hi.toFixed(1)} g/kg`, 'Sea-surface salinity: freshest to saltiest']); }
      st.push([`${Math.round(o.meanDepth).toLocaleString()} m`, `Mean ocean depth (${o.layers} layers)`]);
    }
    if (avg) {
      const ie = avg.last.iceEdge, f = (v) => v == null ? 'none' : Math.abs(v).toFixed(0) + '°';
      st.push([`${f(ie.SH)} S / ${f(ie.NH)} N`, 'Ice edge (last month)']);
      st.push([Math.max(...Array.from(avg.HT, Math.abs)).toFixed(2) + ' PW', 'Peak total heat transport']);
    }
    const rb = rainBelt(); if (rb) st.push([`${rb.rain.toFixed(0)}° / ${isFinite(rb.efe) ? rb.efe.toFixed(0) + '°' : 'none'}`, `Rain belt latitude / where the air's north-south energy flow is zero, last ${+meanDays.toFixed(0)} days. Theory (Bischoff and Schneider 2014): they move together; estimate from the flow across the equator ${isFinite(rb.th) && Math.abs(rb.th) < 45 ? rb.th.toFixed(0) + '°' : 'not valid here'}`]);
    if (snap.cre) st.push([`${snap.cre.sw.toFixed(0)} / +${snap.cre.lw.toFixed(0)} W/m²`, `Cloud radiative effect: sunlight / heat, net ${(snap.cre.sw + snap.cre.lw).toFixed(0)} (Earth about −47 / +28)`]);
    else if (!banded()) st.push(['not computed', 'Cloud radiative effect: Simple radiation has no separate clouds; choose Banded']);
    $('stats').innerHTML = st.map(s => `<div class="stat"><b>${s[0]}</b><span>${s[1]}</span></div>`).join('');
    const yr = snap.year, d = Math.floor((yr % 1) * yearDays());
    $('clock').textContent = `Year ${Math.floor(yr)}  day ${String(d).padStart(3, '0')}  ·  ${snap.time < 86400 ? (snap.time / 3600).toFixed(1) + ' model hours elapsed · ' : ''}${seasonText(snap.orb)}` + (snap.orb.obl != null && (+$('oblAmp').value || $('rotRamp').checked) ? `  ·  tilt ${snap.orb.obl.toFixed(1)}°  ·  rotation ${dur(snap.orb.rotDays)}` : '');
    $('rate').textContent = paused ? 'paused' : `${rate < 0.1 ? rate.toFixed(3) : rate.toFixed(1)} model days/s`;
  }

  // ---- export ----------------------------------------------------------------------------------
  function download(name, text, type) { const a = document.createElement('a'); a.href = typeof text === 'string' && text.startsWith('data:') ? text : URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); }
  $('csv').onclick = () => {
    if (!avg || avg.provisional) { $('status').textContent = 'Full zonal means are available after the first averaging interval; the visible preview is provisional.'; return; }
    const rows = ['lat,Tair_C,Tsfc_C,ice_frac,u250_ms,u750_ms,T250_K,T750_K,precip_mmday,evap_mmday,ASR_Wm2,OLR_Wm2'];
    avg.lat.forEach((l, j) => rows.push([l, avg.zTa[j], avg.zTs[j], avg.zIce[j], avg.zU0[j], avg.zU1[j], avg.zT0[j], avg.zT1[j], avg.zP[j], avg.zE[j], avg.zASR[j], avg.zOLR[j]].map(v => +(+v).toFixed(4)).join(',')));
    rows.push('', 'lat_edge,psi500_1e9kgs,H_atm_PW,H_ocean_PW,H_total_PW');
    avg.latE.forEach((l, j) => rows.push([l, avg.psi[j], avg.HA[j], avg.HO[j], avg.HT[j]].map(v => +(+v).toFixed(4)).join(',')));
    download(`climate_${presetKey}_zonal.csv`, rows.join('\n'), 'text/csv');
  };
  $('scsv').onclick = () => {
    if (!seas.some(Boolean)) { $('status').textContent = 'The seasonal cycle is available after the first twelfth of a model year.'; return; }
    const rows = ['year_fraction_from_N_spring_equinox,lat,Tair_C,Tsfc_C,ice_frac,precip_mmday,evap_mmday,sunlight_Wm2,ASR_Wm2,OLR_Wm2,u_upper_ms,u_lower_ms'];
    seas.forEach((m, b) => { if (m) m.lat.forEach((l, j) => rows.push([(b + 0.5) / 12, l, m.zTa[j], m.zTs[j], m.zIce[j], m.zP[j], m.zE[j], m.zSol[j], m.zASR[j], m.zOLR[j], m.zU0[j], m.zU1[j]].map(v => +(+v).toFixed(4)).join(','))); });
    download(`climate_${presetKey}_seasonal.csv`, rows.join('\n'), 'text/csv');
  };
  $('json').onclick = () => {
    if (!snap) return;
    const o = { preset: presetKey, params: params(), year: snap.year, nlat: NLAT, nlon: NLON, order: 'row-major, south to north, 180W to 180E', geo: Array.from(geo), elevation_m: Array.from(elev, v => Math.round(v)), sea_floor_depth_m: Array.from(snap.depth, v => Math.round(v)), ocean_section: snap.ocZ ? { layer_edges_m: snap.ocZ.z.map(v => Math.round(v)), zonal_mean_T_C: Array.from(snap.ocZ.T, v => isFinite(v) ? +v.toFixed(3) : null) } : null, fields: {} };
    for (const k of ['Ts', 'Ta', 't500', 'ul', 'vl', 'uu', 'vu', 'uc', 'vc', 'ice', 'z', 'psa', 'sol', 'precip', 'q', 'cloud', 'soil']) o.fields[k] = Array.from(snap[k], v => +v.toFixed(4));
    for (const k of ['eke', 'vT', 'eady', 'ue', 've', 'ocUp']) o.fields[k] = Array.from(snap[k], v => +v.toFixed(4));
    download(`climate_${presetKey}_fields.json`, JSON.stringify(o), 'application/json');
  };
  $('rec').onclick = () => {
    if (!rec.length) { $('status').textContent = 'The long-run record starts after the first averaging period.'; return; }
    const rows = ['year,Tair_C,sea_ice_pct,ASR_Wm2,OLR_Wm2,imbalance_Wm2,albedo,precip_mmday,ocean_mixed_layer_C,ocean_upper_C,ocean_deep_C,CO2_ppm,land_carbon_Gt,land_ice_Mkm3'];
    for (const r of rec) rows.push(r.map(v => isFinite(v) ? +(+v).toFixed(4) : '').join(','));
    download(`climate_${presetKey}_record.csv`, rows.join('\n'), 'text/csv');
  };
  $('dec').onclick = () => {
    if (!decades.length) { $('status').textContent = 'Decade means are available after ten model years.'; return; }
    download(`climate_${presetKey}_decades.json`, JSON.stringify({ preset: presetKey, params: params(), lat: avg ? Array.from(avg.lat) : null, lat_edge: avg ? Array.from(avg.latE) : null,
      units: { zTa: 'C', zTs: 'C', zIce: 'fraction', zU0: 'm/s (250 hPa)', zU1: 'm/s (750 hPa)', zP: 'mm/day', zE: 'mm/day', zASR: 'W/m2', zOLR: 'W/m2', psi: '1e9 kg/s', HA: 'PW', HO: 'PW', HT: 'PW' }, decades }), 'application/json');
  };
  $('avgWin').onchange = () => { if (ring.length) average(); drawCharts(); };
  $('png').onclick = () => download(`climate_${presetKey}.png`, cv.toDataURL('image/png'));

  // ---- main loop -------------------------------------------------------------------------------
  let dirty = true, frame = 0;
  function tick() {
    frame++; { const t = performance.now(); if (!hw.ft) hw.ft = t; hw.fn++; if (t - hw.ft > 2000) { hw.fps = hw.fn * 1000 / (t - hw.ft); hw.ft = t; hw.fn = 0; } }
    if (dirty || frame % 6 === 0) { renderField(); dirty = false; if (frame % 3 === 0) drawStats(); if (selK >= 0 && frame % 30 === 0 && !(document.activeElement && /^(cellClear|tr\w+|ts\w+|tileB)$/.test(document.activeElement.id))) drawCell(); }
    if (hovDirty && frame % 12 === 0) { hovDirty = false; drawHov(); }
    stepParticles(); compose(); present();
    requestAnimationFrame(tick);
  }
  // ---- selected grid cell: every per-cell quantity the model sends ---------------------------------
  function drawCell() {
    const el = $('cell'); if (selK < 0 || selK >= N) { el.hidden = true; return; }
    el.hidden = false; const k = selK, j = Math.floor(k / NLON), i = k % NLON, la = -90 + (j + 0.5) * 180 / NLAT, lo = -180 + (i + 0.5) * 360 / NLON, land = geo[k] === 1;
    const dla = 180 / NLAT, dlo = 360 / NLON, R = +$('radius').value * 6371, km2 = R * R * (dlo * DEG) * (Math.sin((la + dla / 2) * DEG) - Math.sin((la - dla / 2) * DEG));
    let h = `<b>Selected cell</b> ${Math.abs(la).toFixed(1)}°${la >= 0 ? 'N' : 'S'} ${Math.abs(lo).toFixed(1)}°${lo >= 0 ? 'E' : 'W'} · row ${j + 1} of ${NLAT}, column ${i + 1} of ${NLON} · ${Math.round(km2).toLocaleString()} km² · ` +
      (land ? `land, ${Math.round(elev[k]).toLocaleString()} m above sea level` : geo[k] === 2 ? 'submerged ridge' : `sea, ${bathy[k] > 0 ? Math.round(bathy[k]).toLocaleString() + ' m deep' : 'depth set by the model'}`) +
      ` <button id="cellClear">Clear</button><div class="trbar" title="A tracer is a dye that changes nothing: it only shows where the winds carry what starts in this cell, or, released into the sea, where something floating would drift (slowly: years to cross an ocean). Dye is never lost; smoke or dust settles in about 20 days and is washed out by rain. A steady source keeps adding one puff a day until you release again or clear."><b>Tracer</b> <select id="trKind"><option value="0">Dye (never lost)</option><option value="1">Smoke or dust (rains out)</option></select> <label class="chk"><input type="checkbox" id="trCont"> steady source</label> <button id="trAirB">Release into the air</button>${land ? '' : ' <button id="trSeaB">Release into the sea</button>'} <button id="trClr">Clear tracer</button></div><div class="cellgrid">`;
    if (snap) {
      const dir = (u, v) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((Math.atan2(-u, -v) / DEG + 360) % 360) / 45) % 8];
      const item = (v, n) => `<div><b>${v}</b><span>${n}</span></div>`;
      h += item(`${Math.hypot(snap.ul[k], snap.vl[k]).toFixed(1)} m/s from ${dir(snap.ul[k], snap.vl[k])}`, 'Surface wind') + item(`${Math.hypot(snap.uu[k], snap.vu[k]).toFixed(1)} m/s from ${dir(snap.uu[k], snap.vu[k])}`, 'Jet-level wind');
      for (const [key, L] of Object.entries(LAYERS)) {
        if (key === 'geo' || (L.land && !land) || (L.ocean && land)) continue;
        let a = null; try { a = L.get(snap); } catch (e) { a = null; }
        if (!a || a.length !== N || !isFinite(a[k])) continue;
        const x = a[k], name = L.name.replace(/^[A-Z0-9_]+ · /, '').replace(/ \(.*\)$/, '');
        h += item(key === 'biome' ? BIOME[Math.round(x)][0] : `${Math.abs(x) >= 100 ? x.toFixed(0) : Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(2)} ${L.unit}`, name);
      }
    }
    el.innerHTML = h + '</div><div class="tsbar"><b>Over time</b> <select id="tsVar">' + Object.entries(TSV).map(([key, v]) => `<option value="${key}">${v[0]} (${v[1]})</option>`).join('') + '</select> <span style="color:#f59e42">— this cell</span>' + (tsPin.k >= 0 && tsPin.k !== selK ? ` <span style="color:#4fc3f7">- - pinned ${cellName(tsPin.k)}</span>` : '') + ` <button id="tsPinB" title="Keep recording this cell, then select another one: the chart shows both, to compare them">${tsPin.k === selK ? 'Unpin' : 'Pin this cell to compare'}</button> <button id="tsCsvB">Download CSV</button> <button id="tileB" title="This cell and its neighbours as a small 3D landscape: relief, trees, grass, snow, cloud and rain (double-clicking a cell does the same)">Open tile view</button></div>` + '<canvas id="tsC" width="700" height="150"></canvas><div id="prof" class="profbox"></div><p class="hint">Column under the cell, top of the air first. Air levels hold equal mass. In Blocks, "Layers" draws these as stacked blocks (colour: air -70 to 40 °C, ocean -2 to 30 °C).</p>'; $('cellClear').onclick = () => { selK = -1; sendCell(); drawCell(); };
    $('tsVar').value = tsVar; $('tsVar').onchange = () => { tsVar = $('tsVar').value; drawTs(); };
    $('tileB').onclick = () => openTile(selK);
    $('tsPinB').onclick = () => { tsPin = tsPin.k === selK ? newTs(-1) : JSON.parse(JSON.stringify(tsSel)); drawCell(); };
    $('tsCsvB').onclick = () => {
      const keys = Object.keys(TSV), rows = ['cell,model_year,' + keys.map(k => `${TSV[k][0]} (${TSV[k][1]})`).join(',')];
      for (const o of [tsSel, tsPin]) if (o.k >= 0 && (o === tsSel || o.k !== tsSel.k)) o.t.forEach((t, i) => rows.push(`${cellName(o.k)},${t.toFixed(5)},` + keys.map(k => isFinite(o.v[k][i]) ? +o.v[k][i].toFixed(4) : '').join(',')));
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' })); a.download = 'cell-history.csv'; a.click();
    };
    drawTs();
    $('trKind').value = trUI.kind; $('trCont').checked = trUI.cont;
    $('trKind').onchange = () => { trUI.kind = $('trKind').value; }; $('trCont').onchange = () => { trUI.cont = $('trCont').checked; };
    const rel = (sea) => { if (!worker) return; worker.postMessage({ cmd: 'tracer', k: selK, sea, cont: trUI.cont, kind: +trUI.kind }); layer = sea ? 'trSea' : 'trAir'; laySel.value = layer; drawLegend(); };
    $('trAirB').onclick = () => rel(false); if ($('trSeaB')) $('trSeaB').onclick = () => rel(true);
    $('trClr').onclick = () => { if (worker) worker.postMessage({ cmd: 'tracer', clear: true }); };
    drawProfile();
  }
  function drawProfile() { // the column under the selected cell: a table of every air level and ocean layer, and two curves
    const box = $('prof'); if (!box) return; const col = snap && snap.column;
    if (!col || col.k !== selK) { box.innerHTML = '<p class="hint">Waiting for the model to send this column…</p>'; return; }
    const L = col.levels, n = L.length, sw = (c) => `<i class="sw" style="background:rgb(${c.map(x => Math.round(x * 255)).join(',')})"></i>`;
    const dir = (u, v) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((Math.atan2(-u, -v) / DEG + 360) % 360) / 45) % 8];
    const trS = L.reduce((a, v) => a + (v.tr || 0), 0);
    let h = '<canvas id="profC" width="250" height="' + (40 + 19 * n) + '"></canvas><table class="prof"><tr><th></th><th>Pressure</th><th>Height</th><th>Temp.</th><th>Rel. hum.</th><th>Vapour</th><th>Wind</th>' + (trS > 0 ? '<th title="Share of the air tracer in this column that sits in each level">Tracer</th>' : '') + '</tr>';
    for (const v of L) h += `<tr><td>${sw(tCol(v.T))}</td><td>${v.p.toFixed(0)} hPa</td><td>${v.z.toFixed(1)} km</td><td>${v.T.toFixed(1)} °C</td><td>${isFinite(v.rh) ? v.rh.toFixed(0) + ' %' : '–'}</td><td>${isFinite(v.rh) ? (v.q < 1 ? v.q.toFixed(3) : v.q.toFixed(1)) + ' g/kg' : '–'}</td><td>${Math.hypot(v.u, v.v).toFixed(1)} m/s ${dir(v.u, v.v)}</td>${trS > 0 ? `<td>${(100 * v.tr / trS).toFixed(0)} %</td>` : ''}</tr>`;
    h += `<tr class="sfc"><td>${sw(tCol(col.Ts))}</td><td colspan="7">Surface ${col.Ts.toFixed(1)} °C, air just above it ${col.Ta.toFixed(1)} °C` + (col.ice > 0 ? `, sea ice ${col.ice.toFixed(2)} m thick` : '') + '</td></tr>';
    const m = (z) => z < 1000 ? z.toFixed(0) + ' m' : (z / 1000).toFixed(2) + ' km';
    if (col.ocean) col.ocean.forEach((o, q) => { h += `<tr><td>${sw(oCol(o.T))}</td><td colspan="2">${q ? 'Ocean' : 'Mixed layer'} ${m(o.top)} to ${m(o.bot)}</td><td>${o.T.toFixed(2)} °C</td><td colspan="3">${o.S.toFixed(2)} g/kg salt</td></tr>`; });
    else if (col.soil) { const s = col.soil;
      h += `<tr><td>${sw(tCol(s.top))}</td><td colspan="2">Top soil</td><td>${s.top.toFixed(1)} °C</td><td colspan="3">${(100 * s.water).toFixed(0)} % of the water it can hold, snow ${(s.snow / 3).toFixed(0)} cm</td></tr>` +
        `<tr><td>${sw(tCol(s.deep))}</td><td colspan="2">Deep soil</td><td>${s.deep.toFixed(1)} °C</td><td colspan="3">${s.ice > 0 ? 'ice sheet ' + s.ice.toFixed(0) + ' m thick' : ''}</td></tr>`; }
    box.innerHTML = h + '</table>';
    const c = $('profC'), g = c.getContext('2d'), top = 34, yL = (l) => top + 19 * l + 6;
    g.font = '11px system-ui, sans-serif'; g.textBaseline = 'middle';
    const panel = (x0, w, title, vals, colr, zero) => {
      const ok = vals.filter(isFinite); if (!ok.length) return; let lo = zero ? 0 : Math.min(...ok), hi = zero ? 100 : Math.max(...ok); if (hi - lo < 1e-6) hi = lo + 1;
      const X = (v) => x0 + 8 + (w - 16) * (v - lo) / (hi - lo);
      g.fillStyle = colr; g.textAlign = 'left'; g.fillText(title, x0 + 2, 9); g.fillStyle = '#9fb3c8'; g.fillText(`${lo.toFixed(0)}`, x0 + 2, 23); g.textAlign = 'right'; g.fillText(`${hi.toFixed(0)}`, x0 + w - 2, 23);
      g.strokeStyle = '#243447'; g.lineWidth = 1; g.strokeRect(x0 + 0.5, top - 3.5, w - 1, 19 * n);
      g.strokeStyle = colr; g.lineWidth = 1.8; g.beginPath(); let st = false;
      vals.forEach((v, l) => { if (!isFinite(v)) return; if (st) g.lineTo(X(v), yL(l)); else { g.moveTo(X(v), yL(l)); st = true; } }); g.stroke();
      g.fillStyle = colr; vals.forEach((v, l) => { if (isFinite(v)) { g.beginPath(); g.arc(X(v), yL(l), 2.6, 0, 7); g.fill(); } });
    };
    panel(0, 122, 'Temperature °C', L.map(v => v.T), '#f59e42'); panel(128, 122, 'Rel. humidity %', L.map(v => v.rh), '#4fc3f7', true);
  }
  // ---- settings links, saved runs, reference run, guided experiments ------------------------------
  const ctrls = () => Array.from(document.querySelectorAll('#left input[id], #left select[id]')).filter(e => e.id !== 'preset' && e.type !== 'file' && e.id !== 'guide');
  function getSettings() { const v = {}; for (const e of ctrls()) v[e.id] = e.type === 'checkbox' ? e.checked : e.value; return { preset: presetKey, seed: seedNo, layer, v }; }
  let painted = false; cv.addEventListener('pointerup', () => { if (presetKey === 'custom' && brush >= 0) painted = true; });
  function applySettings(s, maps) { // maps: geo, elev and bathy of a saved run (a link carries none, so painted maps are not in it)
    if (presets[s.preset]) { sel.value = s.preset; loadPreset(s.preset); }
    for (const e of ctrls()) { if (!(e.id in s.v)) continue; if (e.type === 'checkbox') e.checked = !!s.v[e.id]; else e.value = s.v[e.id]; }
    for (const id of Object.keys(fmt)) if ($(id + 'O')) $(id + 'O').textContent = fmt[id]($(id).value);
    if (s.v.init && s.v.init !== 'snowball') coldStart = null;
    radNote(); starNote(); painted = false;
    if (maps) { geo = maps.geo; elev = maps.elev; bathy = maps.bathy; painted = true; }
    else if (s.preset === 'custom') { seedNo = s.seed || 1; makeTerrain(); }
    if (maps || s.preset === 'custom') { presetKey = 'custom'; custom.hidden = false; sel.value = 'custom'; $('presetDesc').textContent = maps ? 'Map from a saved run.' : 'Generated terrain.'; buildCoast(); ring = []; avg = null; emNote(); }
    if (s.layer && LAYERS[s.layer]) { layer = s.layer; laySel.value = s.layer; drawLegend(); }
  }
  const DEFAULTS = getSettings();
  const b64 = (a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let t = ''; for (let i = 0; i < u.length; i += 32768) t += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(t); };
  const unb64 = (t, T) => { const s = atob(t), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new T(u.buffer); };
  $('link').onclick = () => {
    const s = getSettings(), d = s.v;
    const url = location.origin + location.pathname + location.search + '#s=' + encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify({ preset: s.preset, seed: s.seed, layer: s.layer, v: d })))));
    const done = (ok) => { $('shareNote').textContent = (ok ? 'Link copied. ' : 'Copy this link: ' + url + ' ') + (painted ? 'A hand-painted map is not in the link: use Save run for that.' : 'It reopens these settings and starts a fresh run.'); };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => done(true), () => done(false)); else done(false);
  };
  $('save').onclick = () => { if (worker) { $('shareNote').textContent = 'Saving…'; worker.postMessage({ cmd: 'dump' }); } };
  function saveRun(d) {
    const A = {}; for (const [k, a] of Object.entries(d.A)) A[k] = Array.isArray(a) ? a.map(b64) : b64(a);
    const f = { format: 'planet-climate-lab run 1', grid: [NLAT, NLON], levels: NLEV, settings: getSettings(), maps: { geo: b64(geo), elev: b64(elev), bathy: b64(bathy) }, dump: Object.assign({}, d, { A }), rec, hist };
    download(`climate_${presetKey}_year${(d.time / 86400 / yearDays()).toFixed(0)}_run.json`, JSON.stringify(f), 'application/json');
    $('shareNote').textContent = 'Run saved. Load it later with Load run, on the same grid and level count.';
  }
  $('load').onclick = () => $('loadFile').click();
  $('loadFile').onchange = async () => {
    const file = $('loadFile').files[0]; $('loadFile').value = ''; if (!file) return;
    let f; try { f = JSON.parse(await file.text()); } catch (e) { f = null; }
    if (!f || !/^planet-climate-lab run/.test(f.format || '')) { $('shareNote').textContent = 'That file is not a saved run.'; return; }
    if (f.grid[0] !== NLAT || f.grid[1] !== NLON || f.levels !== NLEV) { $('shareNote').textContent = `That run was saved on a ${f.grid[0]}×${f.grid[1]} grid with ${f.levels} levels. Pick those under Grid and Levels in the top bar, then load it again.`; return; }
    applySettings(f.settings, { geo: unb64(f.maps.geo, Uint8Array), elev: unb64(f.maps.elev, Float32Array), bathy: unb64(f.maps.bathy, Float32Array) });
    const A = {}; for (const [k, a] of Object.entries(f.dump.A)) A[k] = Array.isArray(a) ? a.map(x => unb64(x, Float32Array)) : unb64(a, Float32Array);
    pendingRestore = Object.assign({}, f.dump, { A }); start(); rec = f.rec || []; hist = f.hist || [];
    $('shareNote').textContent = `Loaded ${file.name}: the run continues from where it was saved.`;
  };
  $('hold').onclick = () => {
    if (!snap) return;
    ref = { snap, avg: avg && !avg.provisional ? avg : null, label: `${presets[presetKey] ? presets[presetKey].name : 'custom map'}, year ${snap.year.toFixed(1)}` };
    $('cmpNote').textContent = `Reference: ${ref.label}${ref.avg ? '' : ' (no completed zonal means yet, so the charts have no dashed line)'}. Change settings or the world; the charts show it dashed and a stats tile gives the temperature difference.`; $('cmpDiff').disabled = false; drawCharts();
  };
  $('unhold').onclick = () => { ref = null; $('cmpDiff').checked = false; $('cmpDiff').disabled = true; $('cmpNote').textContent = ''; drawLegend(); drawCharts(); dirty = true; };
  $('cmpDiff').onchange = () => { drawLegend(); dirty = true; };
  const GUIDES = {
    co2x2: { name: 'Doubling CO₂', preset: 'modern', v: { co2: '1', runLen: '30' }, layer: 'Ts', text: 'Modern Earth with CO₂ at 2× (560 ppm). For a comparison, first run World: Modern Earth with this set to None for a few years and press "Hold as reference", then pick this again. Watch the global temperature tile climb and the sea-ice edge retreat; tick "Map shows difference from reference" to see the poles warm most.' },
    drake: { name: 'Opening Drake Passage', preset: 'drake', v: { ocLayers: '10', runLen: '30' }, layer: 'Ts', text: 'A pole-to-pole ridge with a gap in the south. Hold it as reference, then pick World: Ridge (no gap) and compare: the gap lets a circumpolar current isolate the southern pole, which cools and grows ice. Flow: Ocean currents.' },
    snowball: { name: 'Falling into a snowball', preset: 'aqua', v: { solar: '90', runLen: '30' }, layer: 'Ts', text: 'An ocean planet with the Sun dimmed to 90%. Ice spreads from the poles; once it passes about 30° latitude its own reflection takes over and it runs to the equator. Raise the Sun back to 100% afterwards: the ice stays. That is hysteresis.' },
    locked: { name: 'A tidally locked planet', preset: 'eyeball', v: {}, layer: 'Ts', text: 'One side always faces the star. Watch the warm "eye" under the star, the winds converging on it at the surface and leaving it aloft, and the frozen night side. Layer: Clouds or Precipitation shows the permanent storm.' },
    pulse: { name: 'A fossil-fuel pulse', preset: 'modern', v: { carbon: '100', carbEmit: '10', runLen: '10' }, layer: 'Ts', text: 'Carbon cycle on at 100×, with 10 Gt of carbon a year emitted (about today\'s rate), starting after the first model year. Each model year is a century of emissions. Watch the CO₂ tile, where the carbon goes (air / land / ocean), then set Emissions to 0 and see how slowly CO₂ falls.' },
    iceage: { name: 'Growing an ice age', preset: 'modern', v: { co2: '-0.75', iceAccel: '1000', vegDyn: '10', runLen: '10' }, layer: 'icesheet', text: 'CO₂ at 0.6× (about 170 ppm, a glacial value) with ice sheets at 1,000×, so each model year is a millennium of ice. Watch whether ice spreads from the Arctic over the northern continents and how the tree cover retreats (layer: Tree cover).' },
    pangaea: { name: 'One supercontinent', preset: 'pangaea', v: { carbon: '10000', runLen: '30' }, layer: 'precip', text: 'All land in one block. The interior is far from the sea: look for a dry heart and large seasonal temperature swings (Seasonal chart). With the carbon cycle at 10,000×, dry land weathers rock slowly, so CO₂ drifts to where weathering balances the volcanoes.' },
    tilt: { name: 'A planet on its side', preset: 'aqua', v: { obl: '60', runLen: '10' }, layer: 'Ts', text: 'Tilt 60°. Over a year the poles now receive more sunlight than the equator. Watch the seasonal chart: the warmest belt jumps from pole to pole and the jets reverse.' }
  };
  for (const [k, v] of Object.entries(GUIDES)) { const o = document.createElement('option'); o.value = k; o.textContent = v.name; $('guide').appendChild(o); }
  $('guide').onchange = () => {
    const G = GUIDES[$('guide').value]; if (!G) { $('guideNote').textContent = ''; return; }
    const key = presets[G.preset] ? G.preset : 'aqua'; loadPreset(key); const cur = getSettings().v, pv = {}; // what the world itself sets stays
    for (const id of ['star', 'radius', 'gravity', 'rot', 'locked', 'year', 'ecc', 'psurf', 'solar', 'obl', 'co2', 'geo', 'peri', 'season', 'terrain', 'land', 'init', 'terrSpec']) pv[id] = cur[id];
    applySettings({ preset: key, layer: LAYERS[G.layer] ? G.layer : 'Ts', v: Object.assign({}, DEFAULTS.v, pv, G.v) });
    $('guideNote').textContent = G.text; paused = false; $('play').textContent = 'Pause'; start();
  };
  // ---- speed and compatibility report: what this device and browser give the model --------------------
  $('hwBtn').onclick = async () => {
    const L = [], nav = navigator; let ad = null, err = '';
    if (nav.gpu) { try { ad = await nav.gpu.requestAdapter(); } catch (e) { err = e.message; } }
    const info = ad && (ad.info || (ad.requestAdapterInfo ? await ad.requestAdapterInfo().catch(() => null) : null));
    L.push('Planet Climate Lab speed and compatibility report');
    L.push('Browser: ' + nav.userAgent);
    L.push(`Device: ${nav.hardwareConcurrency || '?'} CPU threads${nav.deviceMemory ? ', about ' + nav.deviceMemory + ' GB memory' : ''}, screen ${screen.width}×${screen.height} at ${window.devicePixelRatio || 1}×`);
    L.push('WebGPU: ' + (!nav.gpu ? 'not offered by this browser' : !ad ? 'no adapter' + (err ? ' (' + err + ')' : '') : `${info ? [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ') || 'adapter with no name given' : 'adapter'}${ad.isFallbackAdapter || (info && info.isFallbackAdapter) ? ' (software fallback)' : ''}, largest buffer ${Math.round(ad.limits.maxStorageBufferBindingSize / 1048576)} MB`));
    L.push('Globe drawing: ' + (gl ? 'WebGL' : '2D canvas (no WebGL)'));
    L.push(`Model: ${hw.compute === 'gpu' ? 'running on the GPU' : 'running on the CPU'}${hw.note ? ' — ' + hw.note : ''}`);
    L.push(`Run: ${presets[presetKey] ? presets[presetKey].name : 'custom map'}, grid ${NLAT}×${NLON}, ${NLEV} levels, ${banded() ? 'Banded' : 'Simple'} radiation, ${$('ocLayers').value} ocean layer(s), day-night ${$('dayNight').checked ? 'on' : 'off'}, speed ${['', 'Slow', 'Fast', 'Max'][speed]}`);
    L.push(`Speed: ${paused ? 'paused (press Run and try again)' : rate > 0 ? `${rate.toFixed(2)} model days per second (${(1000 / rate).toFixed(0)} ms per model day, a model year in ${(s => s < 120 ? s.toFixed(0) + ' s' : s < 7200 ? (s / 60).toFixed(0) + ' min' : (s / 3600).toFixed(1) + ' h')(yearDays() / rate)})` : 'not measured yet (wait a few seconds)'}; screen ${hw.fps ? hw.fps.toFixed(0) : '?'} frames per second`);
    L.push('State: ' + (snap ? `model year ${snap.year.toFixed(2)}, ${snap.bad ? 'UNSTABLE' : 'stable'}, global air ${snap.global.Ta.toFixed(1)} °C` : 'no model output yet'));
    const t = L.join('\n'); $('hwOut').textContent = t; $('hwOut').hidden = false;
    if (nav.clipboard) nav.clipboard.writeText(t).then(() => { $('hwNote').textContent = 'Copied. Paste it wherever you report how the simulator runs on this device.'; }, () => { $('hwNote').textContent = 'Select and copy the text below.'; });
  };
  let linked = false;
  { const m = /[#&]s=([^&]+)/.exec(location.hash); if (m) try { const s = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1]))))); s.v = s.v || {}; applySettings(s); linked = true; } catch (e) { $('status').textContent = 'The settings in this link could not be read.'; } }
  if (!linked) loadPreset(presetKey);
  drawLegend(); drawCharts(); start(); tick();
  window.__lab = { get snap() { return snap; }, get ring() { return ring; }, get avg() { return avg; }, get hist() { return hist; }, get rec() { return rec; }, get score() { return sc; }, get webgl() { return !!gl; }, select(k) { selK = k; tsSel = newTs(k); sendCell(); drawCell(); } };
})();
