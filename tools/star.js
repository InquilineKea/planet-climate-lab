// node tools/star.js <teff> <days> [nlev] [flux%]: aquaplanet and modern-Earth response to the star's colour at fixed flux
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const teff = +(process.argv[2] || 5772), days = +(process.argv[3] || 200), nlev = +(process.argv[4] || 2), flux = +(process.argv[5] || 100);
const geo = PRE.IDEALIZED[process.argv[6] || 'aqua'].make(36, 72);
const params = Object.assign(EBM.starParams(teff), { nlat: 36, nlon: 72, nlev, S0: EBM.DEFAULTS.S0 * flux / 100 });
const e = EBM.createModel(params, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state());
g.step(days * g.stepsPerDay); const s = g.snapshot(), m = g.means();
let a = 0, w = 0; for (let j = 0; j < 36; j++) { const c = Math.cos((-87.5 + 5 * j) * Math.PI / 180); for (let i = 0; i < 72; i++) { a += s.alb[j * 72 + i] * c; w += c; } }
console.log(`Teff ${teff} flux ${flux}% day ${days} Tg ${s.global.Ta.toFixed(1)} ice ${(100 * s.global.ice).toFixed(1)}% albedo ${(a / w).toFixed(3)} precip ${m.global.P.toFixed(2)} bad ${s.bad}`);
