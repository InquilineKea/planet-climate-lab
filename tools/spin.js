// node tools/spin.js <rotStart d> <rotEnd d> <rampYr> <oblAmp> <oblPerYr> <days> [nlev] [yearDays]: drifting rotation and tilt-cycle check
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const a = process.argv.slice(2).map(Number), days = a[5] || 200, yearDays = a[7] || 365;
const geo = PRE.IDEALIZED.aqua.make(36, 72);
const params = { nlat: 36, nlon: 72, nlev: a[6] || 2, rotDays: a[0] || 1, rotEnd: a[1] || null, rotRampYr: a[2] || 1, oblAmp: a[3] || 0, oblPeriodYr: a[4] || 1, yearDays };
const e = EBM.createModel(params, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state());
for (let d = 0; d < days; d += 20) {
  g.step(20 * g.stepsPerDay); const s = g.snapshot(); let um = 0;
  for (const x of s.uUp || []) um = Math.max(um, Math.abs(x));
  console.log(`day ${d + 20} rot ${s.orb.rotDays.toFixed(2)} d tilt ${s.orb.obl.toFixed(1)} dec ${s.orb.dec.toFixed(1)} Tg ${s.global.Ta.toFixed(1)} ice ${(100 * s.global.ice).toFixed(1)}% jet ${(s.global.jet ?? um).toFixed(0)} bad ${s.bad}`);
  if (s.bad) break;
}
