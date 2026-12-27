// node tools/ocheat.js <days> [key=value ...]: Modern Earth, where the ocean's heat goes: change of heat held by the mixed layer
// and by each layer under it (W/m2 of the whole globe) and each layer's mean temperature, by latitude band
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js');
const days = +(process.argv[2] || 365), params = { nlev: 2 }; for (const a of process.argv.slice(3)) { const [k, v] = a.split('='); params[k] = isNaN(+v) ? v : +v; }
const nlat = 36, nlon = 72, ME = require('./earth.js')(nlat, nlon), e = EBM.createModel({}, ME.geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, ME.geo, e.state(), ME.elev), S = g.state, p = g.params, CW = 4.1e6, NLO = S.To.length;
const bands = [[-90, -60], [-60, -30], [-30, 0], [0, 30], [30, 60], [60, 90]];
function tot() { const H = new Float64Array((NLO + 1) * 7), T = new Float64Array((NLO + 1) * 7), A = new Float64Array((NLO + 1) * 7); let w = 0;
  for (let j = 0; j < nlat; j++) { const lat = -90 + (j + 0.5) * 5, c = Math.cos(lat * Math.PI / 180), b = Math.min(5, Math.floor((lat + 90) / 30));
    for (let i = 0; i < nlon; i++) { const k = j * nlon + i; w += c; if (ME.geo[k] === 1) continue;
      for (const bb of [b, 6]) { H[bb] += c * S.E[k]; T[bb] += c * S.E[k]; A[bb] += c;
        for (let m = 0; m < S.nz[k]; m++) { const x = (m + 1) * 7 + bb; H[x] += c * CW * S.hL[m][k] * S.To[m][k]; T[x] += c * S.hL[m][k] * S.To[m][k]; A[x] += c * S.hL[m][k]; } } } }
  return { H: H.map(x => x / w), T: T.map((x, i) => x / (A[i] || 1)) }; }
g.step(+(process.env.SPIN || 20) * g.stepsPerDay); const a = tot(); g.step(days * g.stepsPerDay); const b = tot(), s = days * 86400;
console.log(JSON.stringify(params), 'Ta', g.snapshot().global.Ta.toFixed(2), '| columns: 90S-60S ... 60N-90N, all');
for (let l = 0; l <= NLO; l++) console.log(l ? `layer ${l} T ` + Array.from({ length: 7 }, (_, i) => b.T[l * 7 + i].toFixed(2).padStart(6)).join(' ') : 'mixed layer (energy)', '| heat gain W/m2', Array.from({ length: 7 }, (_, i) => ((b.H[l * 7 + i] - a.H[l * 7 + i]) / s).toFixed(2).padStart(6)).join(' '));
