// node tools/daynight.js [days] [key=value ...]: Modern Earth with the day-night cycle resolved; prints the day-to-night
// range of surface temperature over land and sea, sampled every model hour over the last two days.
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), ED = require('../web/earthdata.js').EarthData;
const days = +(process.argv[2] || 30), params = { nlev: 8, dayNight: true }; for (const a of process.argv.slice(3)) { const [k, v] = a.split('='); params[k] = v === 'true' ? true : v === 'false' ? false : isNaN(+v) ? v : +v; }
const nlat = 36, nlon = 72, n = nlat * nlon, bits = ED.decodeMask(ED.masks.modern), MF = ED.META, geo = new Uint8Array(n), lnd = new Float32Array(n), ct = new Float32Array(n);
for (let jf = 0; jf < MF.maskNlat; jf++) for (let i = 0; i < MF.maskNlon; i++) { const k = Math.min(nlat - 1, Math.floor((jf + 0.5) / MF.maskNlat * nlat)) * nlon + Math.min(nlon - 1, Math.floor((i + 0.5) / MF.maskNlon * nlon)); ct[k]++; lnd[k] += bits[jf * MF.maskNlon + i]; }
for (let k = 0; k < n; k++) geo[k] = lnd[k] * 2 >= ct[k] ? 1 : 0;
const e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state()); console.log('day-night resolved:', g.diurnal, 'steps per day:', g.stepsPerDay);
g.step((days - 2) * g.stepsPerDay);
const lo = new Float32Array(n).fill(1e9), hi = new Float32Array(n).fill(-1e9), hr = Math.round(g.stepsPerDay / 24); let prMax = 0;
for (let h = 0; h < 48; h++) { g.step(hr); const s = g.snapshot(); for (let k = 0; k < n; k++) { lo[k] = Math.min(lo[k], s.Ts[k]); hi[k] = Math.max(hi[k], s.Ts[k]); } if (s.bad) { console.log('UNSTABLE'); break; } }
const s = g.snapshot(); let rl = 0, wl = 0, ro = 0, wo = 0, mx = 0;
for (let j = 6; j < 30; j++) for (let i = 0; i < nlon; i++) { const k = j * nlon + i, c = Math.cos((-87.5 + 5 * j) * Math.PI / 180), r = hi[k] - lo[k]; if (geo[k] === 1) { rl += r * c; wl += c; mx = Math.max(mx, r); } else { ro += r * c; wo += c; } }
console.log(`day ${days}: global Tair ${s.global.Ta.toFixed(2)} C, ice ${(s.global.ice * 100).toFixed(1)}%, bad ${s.bad} | day-night range of surface temperature, 60S-60N: land ${(rl / wl).toFixed(1)} K (largest ${mx.toFixed(1)} K), sea ${(ro / wo).toFixed(2)} K`);
