// node tools/prof.js <world> <days> [key=value ...]: zonal-mean temperature and relative humidity profiles, clear-sky outgoing heat by latitude band
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', days = +(process.argv[3] || 30), params = { nlev: 8, radScheme: 'banded' };
for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = isNaN(+v) ? v : +v; }
const geo = PRE.IDEALIZED[name].make(36, 72), e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state()); g.step(days * g.stepsPerDay);
const S = Object.assign({ Ts: g.snapshot().Ts }, g.state), NL = g.nlev, sig = g.sigma, nlat = 36, nlon = 72, PS = g.params.psurf;
const qs = (T, p) => { const es = 610.78 * Math.exp(17.27 * (T - 273.15) / (T - 35.85)); return 0.622 * es / Math.max(p - 0.378 * es, 1); };
const bands = [[0, 15, 'tropics 0-15'], [15, 35, 'subtropics 15-35'], [35, 60, 'midlat 35-60'], [60, 90, 'polar 60-90']];
for (const [a, b, nm] of bands) {
  const T = new Float64Array(NL), R = new Float64Array(NL), Q = new Float64Array(NL); let w = 0, ts = 0;
  for (let j = 0; j < nlat; j++) { const lat = Math.abs(-87.5 + 5 * j); if (lat < a || lat >= b) continue; const c = Math.cos(lat * Math.PI / 180);
    for (let i = 0; i < nlon; i++) { const k = j * nlon + i; w += c; ts += c * S.Ts[k];
      for (let l = 0; l < NL; l++) { const p = sig[l] * PS, t = S.th[l][k] * Math.pow(p / 1e5, 0.2857); T[l] += c * t; Q[l] += c * S.qL[l][k]; R[l] += c * S.qL[l][k] / qs(t, p); } } }
  console.log(nm, 'Ts', (ts / w).toFixed(1));
  for (let l = 0; l < NL; l++) console.log(`  ${(sig[l] * PS / 100).toFixed(0).padStart(5)} hPa  T ${(T[l] / w).toFixed(1)} K  RH ${(100 * R[l] / w).toFixed(0)}%  q ${(1000 * Q[l] / w).toFixed(3)} g/kg`);
}
const r = g.radCRE(), s = g.snapshot(); console.log('global', JSON.stringify(r, (k, v) => typeof v === 'number' ? +v.toFixed(1) : v), 'Ta', s.global.Ta.toFixed(2));
