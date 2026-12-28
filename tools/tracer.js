// node tools/tracer.js <world> <days> [nlev]: release a puff of dye in the air and in the sea and report how much is kept and how far it spreads
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', days = +(process.argv[3] || 20), nlat = 36, nlon = 72;
const geo = PRE.IDEALIZED[name].make(nlat, nlon), e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM({ nlev: +(process.argv[4] || 8) }, geo, e.state()); g.step(20 * g.stepsPerDay); { const t0 = Date.now(); g.step(5 * g.stepsPerDay); console.log("5 days without tracer", Date.now() - t0, "ms"); }
let k = 22 * nlon + 20; while (geo[k] !== 0) k++;
g.tracer({ k }); g.tracer({ k, sea: true });
for (let d = 0; d <= days; d += 5) {
  const t = g.snapshot().tracer; let na = 0, no = 0; for (let i = 0; i < nlat * nlon; i++) { if (t.air[i] > 1) na++; if (t.sea[i] > 1) no++; }
  console.log(`day ${d}: air kept ${(100 * t.keptA).toFixed(2)}% peak ${t.peakA.toExponential(2)} cells>1% ${na} | sea kept ${(100 * t.keptO).toFixed(2)}% peak ${t.peakO.toExponential(2)} cells>1% ${no}`);
  const t0 = Date.now(); g.step(5 * g.stepsPerDay); if (d === 0) console.log('  5 days in', Date.now() - t0, 'ms');
}
