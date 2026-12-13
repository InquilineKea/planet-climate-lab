const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), T = require('../web/terrain.js');
const name = process.argv[2], days = +(process.argv[3] || 60), w = T.WORLDS[name], pl = Object.assign({}, T.EARTH, w.planet);
for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); if (k === 'terrain') w.terrain = v; else if (k === 'land') w.land = +v; else pl[k] = +v; }
const params = { nlat: 36, nlon: 72, co2: Math.pow(2, pl.co2), S0: 1366 * pl.flux / 100, obliquity: pl.obliquity, radius: 6.371e6 * pl.radius, gravity: 9.81 * pl.gravity,
  rotDays: pl.rotDays, locked: pl.locked, yearDays: pl.yearDays, ecc: pl.ecc, psurf: 1e5 * pl.psurf };
const { geo, elev } = T.flood(T.generate(w.terrain, w.seed || 1, 36, 72), w.land, 36, 72);
const e = EBM.createModel(params, geo); for (let y = 0; y < 30; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state(), elev), S = g.state;
const mx = (a) => { let m = 0, km = 0; for (let k = 0; k < a.length; k++) if (!(Math.abs(a[k]) <= m)) { m = Math.abs(a[k]); km = k; } return m.toFixed(3) + '@' + Math.floor(km / 72); };
const every = +(process.env.EVERY || g.stepsPerDay);
for (let d = 0; d < days * g.stepsPerDay; d += every) {
  g.step(every); const s = g.snapshot();
  console.log((d / g.stepsPerDay).toFixed(2), 'u0', mx(S.u[0]), 'u1', mx(S.u[1]), 'v0', mx(S.v[0]), 'th0', mx(S.th[0]), 'th1', mx(S.th[1]), 'q', mx(S.q), 'Ts', mx(s.Ts), 'eta', mx(S.eta));
  if (s.bad) break;
}
