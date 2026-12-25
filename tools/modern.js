// node tools/modern.js <days> [nlev] [nlat]: modern Earth with real topography, stability check
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js');
const ED = require('../web/earthdata.js').EarthData;
const nlat = +(process.argv[4] || 36), nlon = +(process.env.NLON || 2 * nlat), N = nlat * nlon;
function sampleMask(key) {
  const bits = ED.decodeMask(ED.masks[key]), MF = ED.META, g = new Uint8Array(N), cnt = new Uint16Array(N), lnd = new Uint16Array(N);
  for (let jf = 0; jf < MF.maskNlat; jf++) {
    const j = Math.min(nlat - 1, Math.floor((jf + 0.5) / MF.maskNlat * nlat)), row = jf * MF.maskNlon;
    for (let i = 0; i < MF.maskNlon; i++) {
      const ii = Math.min(nlon - 1, Math.floor((i + 0.5) / MF.maskNlon * nlon)), k = j * nlon + ii;
      cnt[k]++; lnd[k] += bits[row + i];
    }
  }
  for (let k = 0; k < N; k++) g[k] = cnt[k] && lnd[k] * 2 >= cnt[k] ? 1 : 0;
  return g;
}
function sampleElev() {
  const e = ED.elevation(), out = new Float32Array(N), cnt = new Uint16Array(N);
  for (let jf = 0; jf < 180; jf++) {
    const j = Math.min(nlat - 1, Math.floor((jf + 0.5) / 180 * nlat)), row = jf * 360;
    for (let i = 0; i < 360; i++) {
      const ii = Math.min(nlon - 1, Math.floor((i + 0.5) / 360 * nlon)), k = j * nlon + ii;
      out[k] += e[row + i]; cnt[k]++;
    }
  }
  for (let k = 0; k < N; k++) out[k] = cnt[k] ? Math.max(0, out[k] / cnt[k]) : 0;
  return out;
}
const geo = sampleMask('modern'), elev = sampleElev();
let em = 0; for (let k = 0; k < N; k++) em = Math.max(em, elev[k]);
const params = { nlat, nlon, nlev: +(process.argv[3] || 8) };
const e = EBM.createModel(params, geo); for (let y = 0; y < 30; y++) e.stepYear();
const g = GCM.createGCM(Object.assign(params, JSON.parse(process.env.GP || "{}")), geo, e.state(), elev);
const days = +(process.argv[2] || 60), t0 = Date.now();
let out = '';
for (let d = 0; d < days; d += 20) {
  g.step(Math.min(20, days - d) * g.stepsPerDay);
  const s = g.snapshot();
  let um = 0; for (let k = 0; k < s.uu.length; k++) um = Math.max(um, Math.hypot(s.uu[k], s.vu[k]));
  out = `modern nlev${params.nlev} ${nlat}x${nlon} day ${Math.min(d + 20, days)} Tg ${s.global.Ta.toFixed(1)} ice ${(s.global.ice * 100).toFixed(1)}% imb ${s.global.imbalance.toFixed(1)} jet ${um.toFixed(0)} maxElev ${em.toFixed(0)} bad ${s.bad}`;
  if (s.bad) break;
}
console.log(out, `(${((Date.now() - t0) / days).toFixed(0)} ms/day)`);
