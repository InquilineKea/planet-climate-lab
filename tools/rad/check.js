// node tools/rad/check.js <ref.json>: web/rad.js against RRTMG reference columns (made by ref.py, converted to json)
const Rad = require('../../web/rad.js'), C = require('../../web/rad-coef.js'), cols = require(require('path').resolve(process.argv[2]));
const st = {}; const add = (g, name, e) => { const k = g + ' ' + name, s = st[k] || (st[k] = { n: 0, s: 0, s2: 0 }); s.n++; s.s += e; s.s2 += e * e; };
const sun = Rad.starBands(C, 5772), cache = {};
for (const c of cols) {
  const NL = c.NL, R = cache[NL] || (cache[NL] = Rad.create(C, NL)), dp = c.p.map((_, l) => c.pe[l + 1] - c.pe[l]);
  const cm = Math.max(...c.cf), g = cm === 0 ? 'clear ' : cm < 1 ? 'partly' : Math.max(...c.iwp) > 0 ? 'ice   ' : 'liquid';
  const o = R.column({ p: c.p, dp, T: c.T, q: c.q, Ts: c.Ts, Tair: c.Ts, mu: c.mu, S: 1360 * c.mu, albVis: c.alb, albNir: c.alb, co2: c.co2, ch4: c.ch4,
    o3: dp.map((_, l) => c.o3s * Rad.o3Layer(c.pe[l], c.pe[l + 1])), g: 9.81, cf: c.cf, lwp: c.lwp, iwp: c.iwp, sfrac: sun, aer: null });
  add(g, 'OLR', o.lwUp[0] - c.lwu[0]); add(g, 'LW down sfc', o.lwDn[NL] - c.lwd[NL]); add(g, 'SW up TOA', o.swUp[0] - c.swu[0]); add(g, 'SW down sfc', o.swDn[NL] - c.swd[NL]);
  for (let l = 0; l < NL; l++) { const net = i => o.swDn[i] - o.swUp[i] - o.lwDn[i] + o.lwUp[i], ref = i => c.swd[i] - c.swu[i] - c.lwd[i] + c.lwu[i]; add(g, 'layer heating', (net(l) - net(l + 1)) - (ref(l) - ref(l + 1))); }
}
for (const k in st) { const s = st[k]; console.log(k.padEnd(24), 'n', String(s.n).padStart(5), 'bias', (s.s / s.n).toFixed(2).padStart(7), 'rms', Math.sqrt(s.s2 / s.n).toFixed(2).padStart(6), 'W/m2'); }
