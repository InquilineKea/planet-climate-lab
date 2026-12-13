const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const geo = PRE.IDEALIZED.aqua.make(36, 72);
const params = {}; for (const a of process.argv.slice(3)) { const [k, v] = a.split('='); params[k] = +v; }
const e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state()), S = g.state;
const days = +process.argv[2] || 20; g.step(days * g.stepsPerDay);
const s = g.snapshot();
for (const j of [18, 22, 26, 30]) {
  let o = { lat: -87.5 + 5 * j }; const z = a => { let m = 0; for (let i = 0; i < 72; i++) m += a[j * 72 + i]; return +(m / 72).toFixed(2); };
  const rms = (a, b) => { let m = 0; for (let i = 0; i < 72; i++) m += a[j * 72 + i] ** 2 + b[j * 72 + i] ** 2; return +Math.sqrt(m / 72).toFixed(1); };
  Object.assign(o, { Ts: z(s.Ts), Ta: z(s.Ta), th0: z(S.th[0]), th1: z(S.th[1]), q: z(s.q), wsLow: rms(s.ul, s.vl), wsUp: rms(s.uu, s.vu), P: z(s.precip), z: z(s.z) });
  console.log(JSON.stringify(o));
}
