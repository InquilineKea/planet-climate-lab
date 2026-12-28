// node tools/energy.js <world> <days> [key=value ...]: does the model conserve energy? Compares the change of the total
// energy stored in the air (enthalpy, latent heat, kinetic), ocean (all layers, with sea ice) and land with the net
// radiation at the top of the atmosphere over the same period. residual = storage change - TOA net (W/m2, global mean).
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', days = +(process.argv[3] || 60);
const params = { nlev: 8 }; for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = v === 'true' ? true : isNaN(+v) ? v : +v; }
const nlat = 36, nlon = 72, TR = require('../web/terrain.js'), W = TR.WORLDS[name];
let ME = name === 'modern' ? require('./earth.js')(nlat, nlon) : null;
if (W) { // an exoplanet preset: its terrain and planet settings
  const pl = Object.assign({}, TR.EARTH, W.planet); ME = TR.flood(TR.generate(process.env.TERRAIN || W.terrain || 'flat', W.seed || 1, nlat, nlon), W.land || 0, nlat, nlon);
  Object.assign(params, { co2: Math.pow(2, pl.co2), S0: 1366 * pl.flux / 100, obliquity: pl.obliquity, radius: 6.371e6 * pl.radius, gravity: 9.81 * pl.gravity, rotDays: pl.rotDays, locked: pl.locked, yearDays: pl.yearDays, ecc: pl.ecc, psurf: 1e5 * pl.psurf, geoFlux: pl.geoFlux }, Object.assign({}, params));
}
const geo = ME ? ME.geo : PRE.IDEALIZED[name].make(nlat, nlon);
const e = EBM.createModel(W ? params : {}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state(), ME && !process.env.NOELEV ? ME.elev : undefined), S = g.state, p = g.params, NL = g.nlev;
const CP = p.cpAir, KAP = p.rAir / CP, LV = 2.5e6, MASS = p.psurf / (p.gravity * NL), CW = 4.1e6;
function tot() {
  let a = 0, q = 0, ke = 0, o = 0, l = 0, w = 0; const cw = CW / Math.max(1, p.ocAccel);
  for (let j = 0; j < nlat; j++) { const c = Math.cos((-90 + (j + 0.5) * 180 / nlat) * Math.PI / 180); for (let i = 0; i < nlon; i++) { const k = j * nlon + i; w += c;
    for (let L = 0; L < NL; L++) { a += c * CP * MASS * S.th[L][k] * Math.pow(g.sigma[L], KAP); const Q = NL === 2 ? (L === 1 ? S.q[k] : 0) : S.qL[L][k]; q += c * LV * MASS * Q; ke += c * 0.5 * MASS * (S.u[L][k] ** 2 + S.v[L][k] ** 2); }
    if (geo[k] === 1) { const ct = Math.min(p.ClTop, 0.5 * p.Cl); l += c * (ct * S.Tl[k] + (p.Cl - ct) * S.Td[k] - 3.34e5 * S.snow[k] + S.eIce[k]); } else { o += c * S.E[k]; for (let m = 0; m < S.nz[k]; m++) o += c * cw * S.hL[m][k] * S.To[m][k]; } } }
  return { air: a / w, latent: q / w, ke: ke / w, ocean: o / w, land: l / w };
}
g.step(+(process.env.SPIN || 20) * g.stepsPerDay);
const t0 = tot(); g.resetAcc(); g.step(days * g.stepsPerDay); const t1 = tot(), m = g.means(), s = days * 86400, snap = g.snapshot();
const d = {}; let sum = 0; for (const k in t0) { d[k] = (t1[k] - t0[k]) / s; sum += d[k]; }
console.log(`${name} ${JSON.stringify(params)}: T ${snap.global.Ta.toFixed(2)} C | storage change: air ${d.air.toFixed(2)} latent ${d.latent.toFixed(2)} kinetic ${d.ke.toFixed(3)} ocean ${d.ocean.toFixed(2)} land ${d.land.toFixed(2)} = ${sum.toFixed(2)} | TOA net ${m.global.imbalance.toFixed(2)} (ASR ${m.global.ASR.toFixed(1)} OLR ${m.global.OLR.toFixed(1)}) | residual ${(sum - m.global.imbalance - (p.geoFlux || 0)).toFixed(2)} W/m2`);
