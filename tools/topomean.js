// node tools/topomean.js <kind> <days> [nlev] [nlat] [topoDyn]: time-mean eddy height (stationary wave) after a 40-day spin-up
const GCM = require('../web/gcm.js'), TR = require('../web/terrain.js');
const kind = process.argv[2] || 'peak', days = +(process.argv[3] || 160), nlev = +(process.argv[4] || 2), nlat = +(process.argv[5] || 36), topoDyn = process.argv[6] == null ? 1 : +process.argv[6], nlon = 2 * nlat;
const f = TR.flood(TR.generate(kind, 1, nlat, nlon), 0.03, nlat, nlon);
const g = GCM.createGCM(Object.assign({ nlat, nlon, nlev, topoDyn, fixSeason: 0 }, JSON.parse(process.argv[7] || '{}')), f.geo, null, f.elev);
const m = new Float64Array(nlat * nlon), mo = new Float64Array(nlat * nlon), mp = new Float64Array(nlat * nlon); let c = 0, s;
for (let d = 0; d < days; d++) { g.step(g.stepsPerDay); s = g.snapshot(); if (s.bad) break; if (d >= 40) { c++; for (let k = 0; k < m.length; k++) { m[k] += s.zed[k]; mo[k] += s.om[k]; mp[k] += s.precip[k]; } } }
console.log(`${kind} nlev${nlev} ${nlat}x${nlon} topoDyn ${topoDyn} day ${(s.time / 86400).toFixed(0)} Tg ${s.global.Ta.toFixed(1)} bad ${s.bad}`);
const show = (a, name, latC, sc) => { const j = Math.floor((latC + 90) / 180 * nlat); let row = ''; for (let i = 0; i < nlon; i += nlon / 36) row += String(Math.round(a[j * nlon + i] / c * sc)).padStart(4); console.log(`${name} ${String(latC).padStart(3)}N:${row}`); };
console.log('columns: every 10 deg of longitude from 180W; the mountain is at column 18');
for (const la of [22, 32, 42, 52, 62]) show(m, 'Z eddy m', la, 1);
for (const la of [32, 42, 52]) show(mo, 'omega/10 ', la, 0.1);
for (const la of [32, 42, 52]) show(mp, 'rain x10 ', la, 10);
