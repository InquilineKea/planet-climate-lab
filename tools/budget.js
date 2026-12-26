const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const geo = PRE.IDEALIZED[process.argv[2] || 'aqua'].make(36, 72);
const params = {}; for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = +v; }
const e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state()), S = g.state, p = g.params;
const CP = 1004, MASS = 5e4 / 9.81, LV = 2.5e6, K = 287 / 1004, PI0 = 0.25 ** K, PI1 = 0.75 ** K;
function tot() {
  let a = 0, q = 0, o = 0, w = 0;
  for (let j = 0; j < 36; j++) { const c = Math.cos((-87.5 + 5 * j) * Math.PI / 180); for (let i = 0; i < 72; i++) { const k = j * 72 + i;
    a += c * CP * MASS * (S.th[0][k] * PI0 + S.th[1][k] * PI1); q += c * LV * MASS * S.q[k]; o += c * (geo[k] === 1 ? p.Cl * S.Tl[k] : S.E[k]); w += c; } }
  return [a / w, q / w, o / w];
}
g.step(20 * g.stepsPerDay);
const days = +process.argv[3] || 10; let t0 = tot(); g.resetAcc(); g.step(days * g.stepsPerDay); const t1 = tot(), m = g.means(), s = days * 86400;
console.log('dAtm', ((t1[0] - t0[0]) / s).toFixed(2), 'dLatent', ((t1[1] - t0[1]) / s).toFixed(2), 'dSfc', ((t1[2] - t0[2]) / s).toFixed(2), 'sum', ((t1[0] + t1[1] + t1[2] - t0[0] - t0[1] - t0[2]) / s).toFixed(2), 'TOA', m.global.imbalance.toFixed(2), 'P-E W/m2', ((m.zP.reduce((a, b, j) => a + (b - m.zE[j]) * Math.cos(m.lat[j] * Math.PI / 180), 0) / m.lat.reduce((a, b) => a + Math.cos(b * Math.PI / 180), 0)) * 2.5e6 / 86400).toFixed(2));
