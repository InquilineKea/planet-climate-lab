// node tools/dynbench.js <nlat> <nlon> <nlev> [steps]: CPU cost per step, full model vs dynamics only
const GCM = require('../web/gcm.js');
const nlat = +process.argv[2] || 36, nlon = +process.argv[3] || 72, nlev = +process.argv[4] || 8, steps = +process.argv[5] || 40;
for (const noPhys of [false, true]) {
  const g = GCM.createGCM({ nlat, nlon, nlev, noPhys }, new Uint8Array(nlat * nlon));
  g.step(4);
  const t0 = process.hrtime.bigint(); g.step(steps); const ms = Number(process.hrtime.bigint() - t0) / 1e6 / steps;
  let bad = false; for (const a of g.state.th) for (let k = 0; k < a.length; k += 7) if (!isFinite(a[k])) bad = true;
  console.log(`${nlat}x${nlon} L${nlev} ${noPhys ? 'dyn-only' : 'full    '} ${ms.toFixed(2)} ms/step  dt ${g.dt.toFixed(0)}s  ${(ms * g.stepsPerDay / 1000).toFixed(2)} s/day bad ${bad}`);
}
