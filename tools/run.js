// node tools/run.js [years] [key=value ...]  -> prints E&M comparison for the four reference geometries
const M = require('../web/model.js'), P = require('../web/presets.js'), REF = require('../web/em2009.js');
const years = +process.argv[2] || 60, over = {};
for (const a of process.argv.slice(3)) { const [k, v] = a.split('='); over[k] = isNaN(+v) ? v : +v; }
function peak(d, arr, hemi) { let b = 0, bl = 0; d.latE.forEach((l, j) => { const v = arr[j] * hemi; if (l * hemi > 0 && v > b) { b = v; bl = l; } }); return [b, bl]; }
function at(d, arr, l) { const j = d.latE.indexOf(l); return arr[j]; }
for (const key of (over.cfg ? over.cfg.split(',') : ['aqua', 'ridge', 'eqpas', 'drake'])) {
  const m = M.createModel(over, P.IDEALIZED[key].make(over.nlat || 36, over.nlon || 72));
  let d; const t0 = Date.now(); for (let y = 0; y < years; y++) d = m.stepYear();
  const f = (x, n = 1) => x == null ? 'none' : x.toFixed(n);
  console.log(`\n== ${key}  (${((Date.now() - t0) / 1000).toFixed(1)}s) Tglob ${f(d.global.Ta)} alb ${f(d.global.albedo, 3)} imbal ${f(d.global.imbalance, 2)} W/m2`);
  const n = d.zTa.length, eq = (d.zTa[n / 2 - 1] + d.zTa[n / 2]) / 2;
  for (const [hn, h] of [['NH', 1], ['SH', -1]]) {
    const r = (REF.runs[key] || {})[hn] || {};
    const [ht, hl] = peak(d, d.HT, h), [ho, ol] = peak(d, d.HO, h), s = d.stone[hn];
    console.log(` ${hn}: Tpole ${f(h > 0 ? d.zTa[n - 1] : d.zTa[0])} (${r.Tpole}) Teq ${f(eq)} (${r.Teq}) iceEdge ${f(d.iceEdge[hn])} (${r.iceEdge})` +
      ` | HTmax ${f(ht, 2)}@${hl} (${r.HTmax}@${r.HTlat}) HOmax ${f(ho, 2)}@${ol} (${r.HOmax}@${r.HOlat}) HO50 ${f(at(d, d.HO, 50 * h) * h, 2)} HO60 ${f(at(d, d.HO, 60 * h) * h, 2)} HO70 ${f(at(d, d.HO, 70 * h) * h, 2)}`);
    console.log(`     stone: -s2a0 ${f(s.t1, 3)} (${r.t1}) -s0a2 ${f(s.t2, 3)} (${r.t2}) i2 ${f(s.t4, 3)} (${r.t4}) sum ${f(s.sum, 3)} (${r.sum}) 4term ${f(s.fourTerm, 2)} (${r.four})`);
  }
}
