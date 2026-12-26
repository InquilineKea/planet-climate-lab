// node tools/topo.js <kind> <days> [nlev] [nlat] [topoDyn]: stability and stationary-wave check for a terrain world
const GCM = require('../web/gcm.js'), TR = require('../web/terrain.js');
const kind = process.argv[2] || 'peak', days = +(process.argv[3] || 60), nlev = +(process.argv[4] || 8), nlat = +(process.argv[5] || 36), topoDyn = process.argv[6] == null ? 1 : +process.argv[6], nlon = 2 * nlat;
const f = TR.flood(TR.generate(kind, 1, nlat, nlon), 0.03, nlat, nlon);
let em = 0, nl = 0; for (let k = 0; k < f.elev.length; k++) { em = Math.max(em, f.elev[k]); nl += f.geo[k]; }
const g = GCM.createGCM({ nlat, nlon, nlev, topoDyn, fixSeason: 0 }, f.geo, null, f.elev);
let s;
for (let d = 0; d < days; d += 2) { g.step(2 * g.stepsPerDay); s = g.snapshot(); if (s.bad) break; }
console.log(`${kind} nlev${nlev} ${nlat}x${nlon} topoDyn ${topoDyn} maxElev ${em.toFixed(0)} landCells ${nl} day ${(s.time / 86400).toFixed(0)} Tg ${s.global.Ta.toFixed(1)} bad ${s.bad}`);
// running-mean eddy height along 40N-ish and 50N
for (const latC of [30, 42, 55]) {
  const j = Math.floor((latC + 90) / 180 * nlat); let row = '', mx = 0;
  for (let i = 0; i < nlon; i += Math.max(1, nlon / 36)) { const v = s.zedM[j * nlon + i]; mx = Math.max(mx, Math.abs(v)); row += (v >= 0 ? ' ' : '') + Math.round(v) + ' '; }
  console.log(`zedM ${latC}N (m, every 10 deg from 180W) max ${mx.toFixed(0)}: ${row}`);
}
let omx = 0; for (const v of s.om) omx = Math.max(omx, Math.abs(v)); console.log('max |omega| hPa/day', omx.toFixed(0));
