// node tools/world.js <world> <days>: run an exoplanet preset and print a summary
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), T = require('../web/terrain.js');
const name = process.argv[2], days = +(process.argv[3] || 60), w = T.WORLDS[name], pl = Object.assign({}, T.EARTH, w.planet);
for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); if (k === 'terrain') w.terrain = v; else if (k === 'start') delete w.start; else if (k === 'map') w.map = v; else if (k === 'land') w.land = +v; else pl[k] = +v; }
const params = { nlat: 36, nlon: 72, nlev: pl.nlev || 2, co2: Math.pow(2, pl.co2), S0: 1366 * pl.flux / 100, obliquity: pl.obliquity, radius: 6.371e6 * pl.radius, gravity: 9.81 * pl.gravity,
  rotDays: pl.rotDays, locked: pl.locked, yearDays: pl.yearDays, ecc: pl.ecc, psurf: 1e5 * pl.psurf, geoFlux: pl.geoFlux, startTa: w.start ? w.start.Ta : null, startIce: w.start ? w.start.ice : 0 };
let { geo, elev } = T.flood(T.generate(w.terrain || 'flat', w.seed || 1, 36, 72), w.land || 0, 36, 72);
if (w.map) { const M = require('../web/masks.js').maps[w.map].rows; geo = new Uint8Array(36 * 72); for (let j = 0; j < 36; j++) for (let i = 0; i < 72; i++) geo[j * 72 + i] = +M[j][i]; }
let st = null; if (!w.start) { const e = EBM.createModel(params, geo); for (let y = 0; y < 30; y++) e.stepYear(); st = e.state(); }
const g = GCM.createGCM(params, geo, st, elev);
const t0 = Date.now(); let out = '';
for (let d = 0; d < days; d += 20) {
  g.step(20 * g.stepsPerDay); const s = g.snapshot();
  let um = 0, tmin = 1e9, tmax = -1e9, pm = 0; for (let k = 0; k < s.uu.length; k++) { um = Math.max(um, Math.hypot(s.uu[k], s.vu[k])); tmin = Math.min(tmin, s.Ts[k]); tmax = Math.max(tmax, s.Ts[k]); pm = Math.max(pm, s.precip[k]); }
  out = `${name} ${process.argv.slice(4).join(" ")} day ${d + 20} dt ${g.dt} diurnal ${g.diurnal} Tg ${s.global.Ta.toFixed(1)} Ts ${tmin.toFixed(0)}..${tmax.toFixed(0)} ice ${(s.global.ice * 100).toFixed(0)}% imb ${s.global.imbalance.toFixed(1)} jet ${um.toFixed(0)} Pmax ${pm.toFixed(0)} fix ${s.fix ? s.fix.rate.toFixed(1) : "-"} bad ${s.bad}`;
  if (process.env.VERBOSE) console.log(out);
  if (s.bad) break;
}
console.log(out, `(${((Date.now() - t0) / days).toFixed(0)} ms/day)`);
