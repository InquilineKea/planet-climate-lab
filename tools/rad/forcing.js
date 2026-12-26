// node tools/rad/forcing.js: instantaneous clear-sky forcings of the banded scheme on a tropical-like column (W/m2, TOA net downward change)
const Rad = require('../../web/rad.js'), C = require('../../web/rad-coef.js');
const NL = 20, ps = 1e5, g = 9.81, p = new Float64Array(NL), dp = new Float64Array(NL), T = new Float64Array(NL), q = new Float64Array(NL), o3 = new Float64Array(NL);
for (let l = 0; l < NL; l++) { // l = 0 at the top, as in the GCM
  dp[l] = ps / NL; p[l] = (l + 0.5) * dp[l]; const z = -8000 * Math.log(p[l] / ps);
  T[l] = Math.max(210, 290 - 6.5e-3 * z); const es = 611 * Math.exp(17.27 * (T[l] - 273.15) / (T[l] - 35.85));
  q[l] = Math.max(3e-6, 0.7 * Math.pow(p[l] / ps, 1.5) * 0.622 * es / p[l]); o3[l] = Rad.o3Layer(p[l] - dp[l] / 2, p[l] + dp[l] / 2);
}
const rc = Rad.create(C, NL);
function net(o) {
  const c = Object.assign({ p, dp, T, q, o3, Ts: 290, Tair: 290, mu: 0.5, S: 680, albVis: 0.1, albNir: 0.1, co2: 280e-6, ch4: 0.8e-6, g,
    cf: new Float64Array(NL), lwp: new Float64Array(NL), iwp: new Float64Array(NL), sfrac: Rad.starBands(C, 5772), aer: null }, o);
  const r = rc.column(c); return { olr: r.olr, swUpTop: r.swUpTop, swSfc: r.swSfc, lwDnSfc: r.lwDnSfc };
}
const toa = (r) => 680 - r.swUpTop - r.olr, b = net({}), b0 = toa(b);
console.log(`base: OLR ${b.olr.toFixed(1)}  SW up TOA ${b.swUpTop.toFixed(1)}  SW absorbed sfc ${b.swSfc.toFixed(1)}  LW down sfc ${b.lwDnSfc.toFixed(1)}`);
const aer = (k, tau) => { const a = Rad.AEROSOLS[k], t = new Float64Array(NL); let s = 0; for (let l = 0; l < NL; l++) { t[l] = Math.max(0, Math.min((l + 1) / NL, a.bot) - Math.max(l / NL, a.top)); s += t[l]; } for (let l = 0; l < NL; l++) t[l] *= tau / s; return { tau: t, om: a.om, g: a.g, ang: a.ang }; };
const row = (name, o) => { const r = net(o); console.log(`${name.padEnd(34)} TOA ${(toa(r) - b0).toFixed(2).padStart(7)} (SW ${(b.swUpTop - r.swUpTop).toFixed(2)}, LW ${(b.olr - r.olr).toFixed(2)})   surface SW ${(r.swSfc - b.swSfc).toFixed(2).padStart(7)}   surface LW down ${(r.lwDnSfc - b.lwDnSfc).toFixed(2).padStart(7)}`); };
row('CO2 x2 (560 ppm)', { co2: 560e-6 }); row('CO2 x4', { co2: 1120e-6 }); row('CO2 x0.5', { co2: 140e-6 });
row('CH4 0.8 -> 1.9 ppm', { ch4: 1.9e-6 }); row('no ozone', { o3: new Float64Array(NL) }); row('water vapour x2', { q: q.map(v => 2 * v) });
for (const k of ['sulfate', 'dust', 'soot', 'volcanic', 'tholin']) row(k + ' tau 0.3', { aer: aer(k, 0.3) });
for (const [n, t] of [['F2', 6890], ['K5', 4440], ['M2', 3560]]) { const r0 = net({ sfrac: Rad.starBands(C, t) }), r1 = net({ sfrac: Rad.starBands(C, t), aer: aer('sulfate', 0.3) });
  console.log(`${n} star: planetary albedo ${(r0.swUpTop / 680).toFixed(3)}, sulfate tau 0.3 forcing ${(r0.swUpTop - r1.swUpTop).toFixed(2)}`); }
