// node tools/leak.js <world> <days> [key=value ...]: where energy is created or lost. Each part of the time step is
// bracketed by the total stored energy; "physics" is net of the radiation at the top of the atmosphere. W/m2, global mean.
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', days = +(process.argv[3] || 20), params = { nlev: 8, budget: 1 };
for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = isNaN(+v) ? v : +v; }
const TR = require('../web/terrain.js'), W = TR.WORLDS[name]; let ME = null;
if (W) { const pl = Object.assign({}, TR.EARTH, W.planet); ME = TR.flood(TR.generate(W.terrain || 'flat', W.seed || 1, 36, 72), W.land || 0, 36, 72);
  Object.assign(params, { co2: Math.pow(2, pl.co2), S0: 1366 * pl.flux / 100, obliquity: pl.obliquity, radius: 6.371e6 * pl.radius, gravity: 9.81 * pl.gravity, rotDays: pl.rotDays, locked: pl.locked, yearDays: pl.yearDays, ecc: pl.ecc, psurf: 1e5 * pl.psurf, geoFlux: pl.geoFlux }, Object.assign({}, params)); }
const geo = ME ? ME.geo : PRE.IDEALIZED[name].make(36, 72), e = EBM.createModel(W ? params : {}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state(), ME ? ME.elev : undefined); g.params.budget = 0; g.step(20 * g.stepsPerDay); g.params.budget = 1;
const b = g.budget; for (const k in b) b[k] = 0; g.step(days * g.stepsPerDay);
const r = (x) => (x / b.t).toFixed(2).padStart(6);
console.log(`${name} ${JSON.stringify(params)}: dynamics ${r(b.dynamics)} physics ${r(b.physics)} ocean currents ${r(b.oceanCurrents)} filter ${r(b.filter)} ocean mixing ${r(b.oceanMixing)} | total leak ${r(b.dynamics + b.physics + b.oceanCurrents + b.filter + b.oceanMixing)} | TOA ${r(b.toa)}`);
