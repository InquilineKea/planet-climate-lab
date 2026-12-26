// node tools/rad/cloudfit.js <ref.json>: tune the cloud optics in web/rad.js (extinction, near-infrared absorption, asymmetry, longwave absorption) to RRTMG cloudy columns
const Rad = require('../../web/rad.js'), C = require('../../web/rad-coef.js'), cols = require(require('path').resolve(process.argv[2])).filter(c => Math.max(...c.cf) > 0);
const sun = Rad.starBands(C, 5772), cache = {};
const pre = cols.map(c => { const dp = c.p.map((_, l) => c.pe[l + 1] - c.pe[l]); return { c, R: cache[c.NL] || (cache[c.NL] = Rad.create(C, c.NL)),
  inp: { p: c.p, dp, T: c.T, q: c.q, Ts: c.Ts, Tair: c.Ts, mu: c.mu, S: 1360 * c.mu, albVis: c.alb, albNir: c.alb, co2: c.co2, ch4: c.ch4, o3: dp.map((_, l) => c.o3s * Rad.o3Layer(c.pe[l], c.pe[l + 1])), g: 9.81, cf: c.cf, lwp: c.lwp, iwp: c.iwp, sfrac: sun, aer: null } }; });
const P = [['LIQ', 'ext'], ['LIQ', 'g'], ['LIQ', 'lw'], ['LIQ', 'om', 3], ['LIQ', 'om', 4], ['LIQ', 'om', 5], ['ICE', 'ext'], ['ICE', 'g'], ['ICE', 'lw'], ['ICE', 'om', 3], ['ICE', 'om', 4], ['ICE', 'om', 5], ['cfPow']];
const get = q => q.length === 1 ? Rad[q[0]] : q.length === 2 ? Rad[q[0]][q[1]] : Rad[q[0]][q[1]][q[2]];
const set = (q, v) => { if (q.length === 1) Rad[q[0]] = v; else if (q.length === 2) Rad[q[0]][q[1]] = v; else Rad[q[0]][q[1]][q[2]] = v; };
function cost() { let s = 0; for (const { c, R, inp } of pre) { const o = R.column(inp), N = c.NL; for (const e of [o.lwUp[0] - c.lwu[0], o.lwDn[N] - c.lwd[N], o.swUp[0] - c.swu[0], o.swDn[N] - c.swd[N]]) s += e * e; } return Math.sqrt(s / (4 * pre.length)); }
let best = cost(); console.log('start rms', best.toFixed(2));
for (let it = 0, step = 0.3; it < 40; it++, step *= 0.85) for (const q of P) for (const d of [1 + step, 1 / (1 + step)]) {
  const v0 = get(q), isOm = q[1] === 'om', v = isOm ? Math.max(0.3, 1 - (1 - v0) * d) : q[1] === 'g' ? Math.min(0.95, v0 * (1 + (d - 1) * 0.2)) : v0 * d;
  set(q, v); const c = cost(); if (c < best) best = c; else set(q, v0);
}
console.log('end rms', best.toFixed(2)); for (const q of P) console.log(q.join('.'), +get(q).toPrecision(5));
