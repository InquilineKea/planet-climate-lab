const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const geo = PRE.IDEALIZED[process.argv[2] || 'aqua'].make(36, 72);
const params = {}; for (const a of process.argv.slice(5)) { const [k, v] = a.split('='); params[k] = +v; }
const e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state()), S = g.state;
const N = +process.argv[3] || 200, ev = +process.argv[4] || 20;
const mx = a => { let m = 0, at = 0; for (let k = 0; k < a.length; k++) if (!(Math.abs(a[k]) <= m)) { m = Math.abs(a[k]); at = k; } return m.toExponential(2) + '@j' + Math.floor(at / 72); };
for (let s = 0; s < N; s += ev) { g.step(ev); console.log(s + ev, 'u0', mx(S.u[0]), 'u1', mx(S.u[1]), 'v0', mx(S.v[0]), 'v1', mx(S.v[1]), 'eta', mx(S.eta), 'q', mx(S.q), 'D0', mx(S.D[0])); }
