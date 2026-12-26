// node tools/wavetest.js: equatorial warm-pulse experiment on the aquaplanet.
// prints an ASCII Hovmoller of equatorial surface-pressure zonal anomaly
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const nlat = 36, nlon = 72, geo = PRE.IDEALIZED.aqua.make(nlat, nlon);
const params = { nlat, nlon, nlev: 8 };
const e = EBM.createModel(params, geo); for (let y = 0; y < 30; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state());
console.log('dt', g.dt, 'spinning up 20 days');
g.step(20 * g.stepsPerDay);
const band = (s) => { // equatorial band psa zonal anomaly
  const j0 = Math.floor((0 - 8 + 90) / 180 * nlat), j1 = Math.floor((0 + 8 + 90) / 180 * nlat);
  const row = new Float64Array(nlon);
  for (let i = 0; i < nlon; i++) { let sum = 0; for (let j = j0; j <= j1; j++) sum += s.psa[j * nlon + i]; row[i] = sum / (j1 - j0 + 1); }
  let m = 0; for (const v of row) m += v / nlon;
  return Array.from(row, v => v - m);
};
// baseline noise floor: 4 days unperturbed
const rows0 = [];
const perDay = Math.round(g.stepsPerDay / 8); // every 3 h
for (let d = 0; d < 32; d++) { g.step(perDay); rows0.push(band(g.snapshot())); }
let nz = 0; for (const r of rows0) for (const v of r) nz = Math.max(nz, Math.abs(v));
console.log('unperturbed equatorial psa anomaly max (hPa):', nz.toFixed(2));
g.perturb(0, 0, 8, 10);
console.log('injected +8 K pulse at the equator, 0E; running 6 days');
const rows = [];
for (let d = 0; d < 48; d++) { g.step(perDay); rows.push(band(g.snapshot())); }
let mx = 0; for (const r of rows) for (const v of r) mx = Math.max(mx, Math.abs(v));
console.log('perturbed max |psa anomaly|:', mx.toFixed(2), 'hPa -- ascii Hovmoller (x: lon -180..180, y: time, 3h per row):');
const chars = ' .:-=+*#%@';
for (const r of rows) console.log(r.map(v => chars[Math.max(0, Math.min(9, Math.floor((v / mx + 1) * 4.999)))]).join(''));
// propagation diagnostic: centroid of positive anomaly east of 0 over time
console.log('eastward slope check: for each row, lon of max positive anomaly in 0..180E');
console.log(rows.map(r => { let bi = 0, bv = -1e9; r.forEach((v, i) => { const lon = -180 + (i + 0.5) * 5; if (lon > 0 && v > bv) { bv = v; bi = lon; } }); return bi; }).join(' '));
