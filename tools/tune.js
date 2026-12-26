// Fits the free parameters to the Enderton & Marshall (2009) reference values with Nelder-Mead.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const M = require('../web/model.js'), P = require('../web/presets.js'), REF = require('../web/em2009.js');
const YEARS = +process.env.YEARS || 50;
function summarize(key, over) {
  const m = M.createModel(over, P.IDEALIZED[key].make(36, 72));
  let d; for (let y = 0; y < YEARS; y++) d = m.stepYear();
  const n = d.zTa.length, out = { global: d.global };
  for (const [hn, h] of [['NH', 1], ['SH', -1]]) {
    let ht = 0, ho = 0, hol = 0;
    d.latE.forEach((l, j) => { if (l * h > 0) { if (d.HT[j] * h > ht) ht = d.HT[j] * h; if (d.HO[j] * h > ho) { ho = d.HO[j] * h; hol = Math.abs(l); } } });
    const at = l => d.HO[d.latE.indexOf(l * h)] * h;
    out[hn] = { Teq: (d.zTa[n / 2 - 1] + d.zTa[n / 2]) / 2, Tpole: h > 0 ? d.zTa[n - 1] : d.zTa[0], iceEdge: d.iceEdge[hn], iceArea: d.global.ice,
      HTmax: ht, HOmax: ho, HOlat: hol, HO50: at(50), HO60: at(60), HO70: at(70), HO45: at(45), t2: d.stone[hn].t2, t4: d.stone[hn].t4, sum: d.stone[hn].sum };
  }
  return out;
}
if (!isMainThread) { parentPort.postMessage(summarize(workerData.key, workerData.over)); return; }
const KEYS = ['aqua', 'ridge', 'eqpas', 'drake'];
function runAll(over) {
  return Promise.all(KEYS.map(key => new Promise((res, rej) => {
    const w = new Worker(__filename, { workerData: { key, over } }); w.on('message', res); w.on('error', rej);
  }))).then(r => Object.fromEntries(KEYS.map((k, i) => [k, r[i]])));
}
function cost(r) {
  let c = 0; const sq = (v, t, tol) => { c += Math.pow((v - t) / tol, 2); };
  for (const key of KEYS) for (const hn of ['NH', 'SH']) {
    const m = r[key][hn], t = REF.runs[key][hn];
    sq(m.Teq, t.Teq, 1.5); sq(m.Tpole, t.Tpole, 2); sq(m.HTmax, t.HTmax, 0.15); sq(m.HOmax, t.HOmax, 0.15); sq(m.HOlat, t.HOlat, 4);
    if (t.iceEdge) sq(m.iceEdge == null ? 90 : m.iceEdge, t.iceEdge, 2); else if (m.iceEdge != null) sq(m.iceEdge, 95, 3);
    if (t.t2 != null) { sq(m.t2, t.t2, 0.02); sq(m.t4, t.t4, 0.03); }
    if (t.HOhigh && t.HOhigh.max != null) sq(Math.max(m['HO' + t.HOhigh.lat], t.HOhigh.max), t.HOhigh.max, 0.08);
    if (t.HOhigh && t.HOhigh.min != null) sq(Math.min(m['HO' + t.HOhigh.lat], t.HOhigh.min + 0.05), t.HOhigh.min + 0.05, 0.08);
  }
  // EqPas ocean transport exceeds Ridge by ~0.5 PW up to 45 degrees
  sq(r.eqpas.NH.HO45 - r.ridge.NH.HO45, 0.5, 0.15);
  return c;
}
const names = ['A', 'Blocal', 'Da', 'moist', 'Dek', 'ekWidth', 'blockedTropics', 'Dgyre', 'gyreStart', 'gyrePolar', 'Deddy', 'eqBoost', 'albIce'];
const lo = [150, 0.05, 0.1, 0, 0.3, 8, 0.2, 0.02, 10, 0, 0, 0, 0.45];
const hi = [230, 2.0, 1.5, 3, 8, 35, 1, 1.5, 50, 6, 0.1, 2, 0.7];
const x0 = names.map(k => process.env[k] != null ? +process.env[k] : M.DEFAULTS[k]);
const toP = x => Object.fromEntries(names.map((k, i) => [k, Math.min(hi[i], Math.max(lo[i], x[i]))]));
let best = Infinity, evals = 0;
async function f(x) {
  let pen = 0; x.forEach((v, i) => { if (v < lo[i]) pen += 100 * Math.pow((lo[i] - v) / (hi[i] - lo[i]), 2); if (v > hi[i]) pen += 100 * Math.pow((v - hi[i]) / (hi[i] - lo[i]), 2); });
  const r = await runAll(toP(x)), c = cost(r) + pen; evals++;
  if (c < best) { best = c; console.log(evals, c.toFixed(2), JSON.stringify(toP(x), (k, v) => typeof v === 'number' ? +v.toFixed(4) : v)); }
  return c;
}
(async () => {
  const n = x0.length, maxEvals = +process.env.EVALS || 400;
  let S = [x0.slice()];
  for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += 0.15 * (x[i] !== 0 ? Math.abs(x[i]) : 0.1 * (hi[i] - lo[i])) + 0.02 * (hi[i] - lo[i]); S.push(x); }
  let F = []; for (const x of S) F.push(await f(x));
  while (evals < maxEvals) {
    const idx = F.map((v, i) => i).sort((a, b) => F[a] - F[b]); S = idx.map(i => S[i]); F = idx.map(i => F[i]);
    const c = Array(n).fill(0); for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) c[k] += S[i][k] / n;
    const comb = (a, t) => c.map((v, k) => v + t * (a[k] - v));
    const xr = comb(S[n], -1), fr = await f(xr);
    if (fr < F[0]) { const xe = comb(S[n], -2), fe = await f(xe); if (fe < fr) { S[n] = xe; F[n] = fe; } else { S[n] = xr; F[n] = fr; } }
    else if (fr < F[n - 1]) { S[n] = xr; F[n] = fr; }
    else {
      const xc = comb(S[n], fr < F[n] ? -0.5 : 0.5), fc = await f(xc);
      if (fc < Math.min(fr, F[n])) { S[n] = xc; F[n] = fc; }
      else for (let i = 1; i <= n; i++) { S[i] = S[0].map((v, k) => v + 0.5 * (S[i][k] - v)); F[i] = await f(S[i]); }
    }
  }
})();
