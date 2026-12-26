// node tools/radrun.js <world> <days> [key=value ...]: global energy budget of a run with the banded radiation (EVERY=n days per line)
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', days = +(process.argv[3] || 100);
const params = { radScheme: 'banded', nlev: 8 }; for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = isNaN(+v) ? v : +v; }
const geo = PRE.IDEALIZED[name].make(36, 72);
const e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(Object.assign({ oht: 1 }, params), geo, e.state());
const t0 = Date.now(); let done = 0;
while (done < days) {
  const nd = Math.min(days - done, +(process.env.EVERY || 20)); g.resetAcc(); g.step(nd * g.stepsPerDay); done += nd;
  const s = g.snapshot(), m = g.means(), G = m.global; let c = 0, w = 0;
  for (let j = 0; j < 36; j++) { const cw = Math.cos((-87.5 + 5 * j) * Math.PI / 180); for (let i = 0; i < 72; i++) { c += s.cloud[j * 72 + i] * cw; w += cw; } }
  console.log(`day ${done} (${((Date.now() - t0) / done).toFixed(0)} ms/day) T ${s.global.Ta.toFixed(2)} ice ${(s.global.ice * 100).toFixed(1)}% OLR ${G.OLR.toFixed(1)} ASR ${G.ASR.toFixed(1)} albedo ${G.albedo.toFixed(3)} net ${G.imbalance.toFixed(1)} rain ${G.P.toFixed(2)} cloud ${(c / w).toFixed(2)} bad ${s.bad}`);
  if (s.bad) break;
}
