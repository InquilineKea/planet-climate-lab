// node tools/ocean3.js <world> <days> [key=value ...]: the layered ocean (ocLayers=3, 6, 10 ...; bathy=flat|auto). Checks that the layer exchange conserves heat,
// then prints the layer temperatures, the upwelling and the climate every EVERY days (default 30).
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', days = +(process.argv[3] || 360);
const params = { nlev: 2 }; for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = isNaN(+v) ? v : +v; }
const geo = PRE.IDEALIZED[name].make(36, 72);
const e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(Object.assign({ oht: 1 }, params), geo, e.state());
g.step(5 * g.stepsPerDay);
const h0 = g.oceanMeans().heat; for (let i = 0; i < 30; i++) g.oceanDeep(86400); const h1 = g.oceanMeans().heat;
console.log(`conservation: 30 exchange steps change ocean heat by ${((h1 - h0) / h0).toExponential(2)} of its total (${((h1 - h0) / (30 * 86400)).toExponential(2)} W/m2)`);
const every = +(process.env.EVERY || 30), t0 = Date.now(); let done = 0;
const zm = (f, j) => { let s = 0, c = 0; for (let i = 0; i < 72; i++) if (geo[j * 72 + i] === 0) { s += f[j * 72 + i]; c++; } return c ? s / c : NaN; };
while (done < days) {
  const nd = Math.min(days - done, every); g.resetAcc(); const hb = g.oceanMeans().heat; g.step(nd * g.stepsPerDay); done += nd;
  const s = g.snapshot(), o = s.ocean, m = g.means();
  console.log(`day ${done} (${((Date.now() - t0) / done).toFixed(0)} ms/day) Tair ${s.global.Ta.toFixed(2)} ice ${(s.global.ice * 100).toFixed(1)}% net ${m.global.imbalance.toFixed(1)} | ocean T ${o.t1.toFixed(2)}` +
    (o.layers > 1 ? ' / ' + o.tl.map(x => x.toFixed(2)).join(' / ') : '') + ` uptake ${((o.heat - hb) / (nd * 86400)).toFixed(2)} W/m2 maxOHT ${Math.max(...Array.from(m.HO, Math.abs)).toFixed(2)} PW bad ${s.bad}`);
  if (s.bad) break;
}
const s = g.snapshot(), o = s.ocean;
console.log(`mean depth ${o.meanDepth.toFixed(0)} m, deepest ${o.maxDepth.toFixed(0)} m, layer centres (m): ${o.zMid.map(x => x.toFixed(0)).join(' ')}`);
if (s.to2) for (const j of [1, 5, 9, 13, 17, 18, 22, 26, 30, 34]) console.log(`lat ${(-87.5 + 5 * j).toFixed(1).padStart(6)}  SST ${zm(s.Ts, j).toFixed(1).padStart(6)}  thermocline ${zm(s.to2, j).toFixed(2).padStart(6)}  bottom ${zm(s.to3, j).toFixed(2).padStart(6)}  depth ${zm(s.depth, j).toFixed(0).padStart(5)}  upwelling ${(zm(s.ocUp, j) * 100).toFixed(2).padStart(6)} cm/day`);
