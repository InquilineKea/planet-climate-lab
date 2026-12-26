// node tools/ndbg.js <preset> <nlev> <steps> <every> [k=v]: per-level maxima, to locate instabilities
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2], nlat = 36, nlon = 72;
const params = { nlat, nlon, nlev: +process.argv[3] }; for (const a of process.argv.slice(6)) { const [k, v] = a.split('='); params[k] = +v; }
const geo = PRE.IDEALIZED[name].make(nlat, nlon), e = EBM.createModel(params, geo); for (let y = 0; y < 30; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state()), S = g.state;
const mx = (a) => { let m = 0, at = 0; for (let k = 0; k < a.length; k++) if (!(Math.abs(a[k]) <= m)) { m = Math.abs(a[k]); at = k; } return m.toFixed(1) + '@' + Math.floor(at / nlon); };
const rng = (a) => { let lo = 1e9, hi = -1e9; for (const x of a) { if (x < lo) lo = x; if (x > hi) hi = x; } return lo.toFixed(0) + '..' + hi.toFixed(0); };
for (let s = 0; s <= +process.argv[4]; s += +process.argv[5]) {
  console.log('step', s, 'u', S.u.map(mx).join(' '), '| v', S.v.map(mx).join(' '));
  console.log('   th', S.th.map(rng).join(' '), '| q', S.qL.map(a => (1000 * Math.max(...a)).toFixed(1)).join(' '));
  g.step(+process.argv[5]);
}
