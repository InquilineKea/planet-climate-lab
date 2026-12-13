// node tools/res.js <preset> <nlat> <days> [k=v...]: run an idealized geometry at another resolution / level count
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2], nlat = +process.argv[3], nlon = nlat === 96 ? 144 : 2 * nlat, days = +process.argv[4];
const params = { nlat, nlon }; for (const a of process.argv.slice(5)) { const [k, v] = a.split('='); params[k] = +v; }
const geo = PRE.IDEALIZED[name].make(nlat, nlon);
const e = EBM.createModel(params, geo); for (let y = 0; y < 30; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state());
const t0 = Date.now(); let done = 0; const every = +(process.env.EVERY || 20);
const f = (a, d = 0) => Array.from(a).filter((_, i) => i % Math.ceil(nlat / 18) === 0).map(x => x.toFixed(d).padStart(5)).join('');
while (done < days) {
  const nd = Math.min(days - done, every); g.resetAcc(); g.step(nd * g.stepsPerDay); done += nd;
  const s = g.snapshot(), m = g.means(); let um = 0, sm = 0; for (let k = 0; k < s.uu.length; k++) { um = Math.max(um, Math.hypot(s.uu[k], s.vu[k])); sm = Math.max(sm, Math.hypot(s.ul[k], s.vl[k])); }
  console.log(`${name} ${nlat}x${nlon} L${g.nlev} dt ${g.dt.toFixed(0)} day ${done} (${((Date.now() - t0) / done).toFixed(0)} ms/day) Tg ${s.global.Ta.toFixed(2)} ice ${(s.global.ice * 100).toFixed(1)}% imb ${m.global.imbalance.toFixed(1)} P ${m.global.P.toFixed(2)} jet ${um.toFixed(0)} sfc ${sm.toFixed(0)} HA ${Math.max(...m.HA.map(Math.abs)).toFixed(2)} HT ${Math.max(...m.HT.map(Math.abs)).toFixed(2)} psi ${Math.max(...m.psi.map(Math.abs)).toFixed(0)} bad ${s.bad}`);
  if (process.env.SEC && (done >= days || s.bad)) {
    for (let l = 0; l < g.nlev; l++) console.log(' u ' + (g.sigma[l] * 1000).toFixed(0).padStart(4) + f(m.xU.subarray(l * nlat, (l + 1) * nlat)));
    for (let l = 0; l < g.nlev; l++) console.log(' T ' + (g.sigma[l] * 1000).toFixed(0).padStart(4) + f(m.xT.subarray(l * nlat, (l + 1) * nlat)));
    for (let l = 0; l < g.nlev; l++) console.log(' q ' + (g.sigma[l] * 1000).toFixed(0).padStart(4) + f(m.xQ.subarray(l * nlat, (l + 1) * nlat), 1));
    console.log(' P     ' + f(m.zP, 1)); console.log(' Ta    ' + f(m.zTa));
  }
  if (s.bad) break;
}
