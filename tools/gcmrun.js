const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', days = +(process.argv[3] || 100);
const params = {}; for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = isNaN(+v) ? v : +v; }
const geo = PRE.IDEALIZED[name].make(36, 72);
const e = EBM.createModel(params, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(Object.assign({ oht: 1 }, params), geo, e.state());
const t0 = Date.now(); let done = 0;
const f = (a, d = 1) => Array.from(a).filter((_, i) => i % 2 === 0).map(x => x.toFixed(d).padStart(6)).join('');
while (done < days) {
  const nd = Math.min(days - done, +(process.env.EVERY || 50)); g.resetAcc(); g.step(nd * g.stepsPerDay); done += nd;
  const s = g.snapshot(), m = g.means();
  console.log(`day ${done} (${((Date.now() - t0) / done).toFixed(0)} ms/day) Tg ${s.global.Ta.toFixed(2)} ice ${(s.global.ice * 100).toFixed(1)}% imb ${m.global.imbalance.toFixed(1)} P ${m.global.P.toFixed(2)} mm/d bad ${s.bad}`);
  if (s.bad) break;
  console.log(' lat ' + f(m.lat, 0)); console.log(' u250' + f(m.zU0)); console.log(' u750' + f(m.zU1)); console.log(' Ta  ' + f(m.zTa));
  console.log(' T250' + f(m.zT0.map(x => x - 273.15))); console.log(' P   ' + f(m.zP)); console.log(' E   ' + f(m.zE));
  console.log(' psi ' + f(m.psi, 0)); console.log(' HA  ' + f(m.HA, 2)); console.log(' HO  ' + f(m.HO, 2));
}
