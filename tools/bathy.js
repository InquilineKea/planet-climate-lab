// node tools/bathy.js [days] [key=value ...]: Modern Earth with measured sea-floor depths (ETOPO, cell means) and a layered ocean.
global.atob = (s) => Buffer.from(s, 'base64').toString('binary');
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), ED = require('../web/earthdata.js').EarthData;
const days = +(process.argv[2] || 90), params = { nlev: 2, ocLayers: 6 }; for (const a of process.argv.slice(3)) { const [k, v] = a.split('='); params[k] = isNaN(+v) ? v : +v; }
const nlat = 36, nlon = 72, n = nlat * nlon, e1 = ED.elevation(), elev = new Float32Array(n), bathy = new Float32Array(n), cnt = new Float32Array(n);
for (let jf = 0; jf < 180; jf++) for (let i = 0; i < 360; i++) { const k = Math.floor(jf / 5) * nlon + Math.floor(i / 5); elev[k] += e1[jf * 360 + i]; cnt[k]++; }
for (let k = 0; k < n; k++) { const m = elev[k] / cnt[k]; elev[k] = Math.max(0, m); bathy[k] = Math.max(0, -m); }
const bits = ED.decodeMask(ED.masks.modern), MF = ED.META, geo = new Uint8Array(n), lnd = new Float32Array(n), ct = new Float32Array(n);
for (let jf = 0; jf < MF.maskNlat; jf++) for (let i = 0; i < MF.maskNlon; i++) { const k = Math.min(nlat - 1, Math.floor((jf + 0.5) / MF.maskNlat * nlat)) * nlon + Math.min(nlon - 1, Math.floor((i + 0.5) / MF.maskNlon * nlon)); ct[k]++; lnd[k] += bits[jf * MF.maskNlon + i]; }
for (let k = 0; k < n; k++) geo[k] = lnd[k] * 2 >= ct[k] ? 1 : 0;
const e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state(), elev, params.bathy === 'flat' ? null : bathy);
const h0 = g.oceanMeans().heat; for (let i = 0; i < 30; i++) g.oceanDeep(86400); const h1 = g.oceanMeans().heat;
console.log(`conservation: 30 exchange steps change ocean heat by ${((h1 - h0) / h0).toExponential(2)} of its total`);
const nz = g.state.nz, hist = {}; for (let k = 0; k < n; k++) if (geo[k] !== 1) hist[nz[k] + 1] = (hist[nz[k] + 1] || 0) + 1;
console.log('ocean cells by number of layers:', JSON.stringify(hist));
const every = +(process.env.EVERY || 30); let done = 0;
while (done < days) {
  const nd = Math.min(every, days - done), hb = g.oceanMeans().heat; g.resetAcc(); g.step(nd * g.stepsPerDay); done += nd; const s = g.snapshot(), o = s.ocean;
  console.log(`day ${done} Tair ${s.global.Ta.toFixed(2)} ice ${(s.global.ice * 100).toFixed(1)}% | ocean T ${o.t1.toFixed(2)} / ${o.tl.map(x => x.toFixed(2)).join(' / ')} uptake ${((o.heat - hb) / (nd * 86400)).toFixed(2)} W/m2 mean depth ${o.meanDepth.toFixed(0)} m deepest ${o.maxDepth.toFixed(0)} m bad ${s.bad}`);
  if (s.bad) break;
}
