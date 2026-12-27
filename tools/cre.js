// node tools/cre.js <world> <days> [key=value ...]: cloud radiative effect of the banded scheme (Earth: longwave +28, shortwave -47 W/m2)
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', days = +(process.argv[3] || 30), params = { nlev: 8, radScheme: 'banded' };
for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = isNaN(+v) ? v : +v; }
const geo = PRE.IDEALIZED[name].make(36, 72), e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state()); g.step(days * g.stepsPerDay);
const acc = {}; const N = 8; for (let i = 0; i < N; i++) { g.step(g.stepsPerDay); const r = g.radCRE(); for (const k in r) acc[k] = (acc[k] || 0) + r[k] / N; }
const s = g.snapshot();
console.log(`${name} ${JSON.stringify(params)}: T ${s.global.Ta.toFixed(2)} | OLR ${acc.olr.toFixed(1)} (clear ${acc.olrClear.toFixed(1)}) ASR ${acc.asr.toFixed(1)} (clear ${acc.asrClear.toFixed(1)}) | LW CRE ${acc.lwCRE.toFixed(1)} SW CRE ${acc.swCRE.toFixed(1)} net ${(acc.lwCRE + acc.swCRE).toFixed(1)} | cloud ${acc.cloud.toFixed(2)} | TOA net ${(acc.asr - acc.olr).toFixed(1)}`);
