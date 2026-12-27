/* Banded two-stream radiation for one column.
   Longwave: 11 bands, 4 k-terms each for the main absorber (H2O, CO2, O3 or CH4), grey minor absorbers, water-vapour continuum,
   absorption and emission only, linear-in-optical-depth source. Shortwave: 6 bands, k-terms for O3 and H2O, grey CO2/CH4/O2,
   Rayleigh scattering, cloud and aerosol scattering by delta-Eddington layers combined with the adding method.
   The band coefficients (rad-coef.js) are least-squares fits to RRTMG clear-sky fluxes; this is not a line-by-line or
   research-grade code. Layer index 0 is the top of the atmosphere. */
(function (root) {
  'use strict';
  const SIG = 5.670374e-8, DIFF = 1.66, P0 = 1e5, GE = 9.81, MW = [1, 44.01 / 28.97, 1e3 * 16.04 / 28.97, 1e3 * 48 / 28.97, 1e-3];
  function fracAbove(x) { let s = 0; for (let n = 1; n < 40; n++) s += Math.exp(-n * x) * (x * x * x / n + 3 * x * x / (n * n) + 6 * x / (n * n * n) + 6 / (n * n * n * n)); return 15 / Math.pow(Math.PI, 4) * s; }
  // share of a star's light in each shortwave band: blackbody at teff, corrected by the Sun's real-to-blackbody ratio per band
  function starBands(C, teff) {
    const e = C.swEdges, n = e.length - 1, f = new Float64Array(n); let s = 0;
    for (let b = 0; b < n; b++) { f[b] = (fracAbove(14387.769 / (e[b + 1] * teff)) - fracAbove(14387.769 / (e[b] * teff))) * -1 * C.sunFrac[b] / C.sunBB[b]; s += f[b]; }
    for (let b = 0; b < n; b++) f[b] /= s; return f;
  }
  // analytic ozone profile (volume mixing ratio) averaged over a layer between pressures pa < pb (Pa)
  function o3Layer(pa, pb) { let s = 0; const lo = Math.max(pa, 20); for (let i = 0; i < 60; i++) { const p = lo + (pb - lo) * i / 59; const x = Math.log(p / 1000) / 1.3; s += 8e-6 * Math.exp(-x * x) + 3e-8; } return s / 60; }
  // cloud optics per g/m2 of condensate (10 micron drops, 30 micron crystals), tuned to RRTMG cloudy columns by tools/rad/cloudfit.js
  const LIQ = { ext: 0.168, om: [0.999999, 0.999999, 0.999995, 0.9968, 0.904, 0.5], g: 0.866, lw: 0.095 };
  const ICE = { ext: 0.077, om: [0.999999, 0.999999, 0.999995, 0.9968, 0.808, 0.5], g: 0.760, lw: 0.062 };
  const SWLAM = [0.29, 0.41, 0.6, 0.9, 1.6, 3.0];
  const AEROSOLS = { // optical properties at 550 nm: single-scattering albedo, asymmetry, Angstrom exponent, where the layer sits (sigma range),
    // and lw: absorption optical depth for heat radiation as a share of the 550 nm optical depth (grey across the longwave bands)
    none: { name: 'None' },
    sulfate: { name: 'Sulfate haze (low, bright)', om: 0.99, g: 0.68, ang: 1.6, lw: 0.05, top: 0.75, bot: 1 },
    dust: { name: 'Mineral dust', om: 0.92, g: 0.74, ang: 0.3, lw: 0.35, top: 0.6, bot: 1 },
    soot: { name: 'Soot / smoke (absorbing)', om: 0.70, g: 0.60, ang: 1.3, lw: 0.05, top: 0.7, bot: 1 },
    volcanic: { name: 'Volcanic stratospheric sulfate', om: 0.999, g: 0.72, ang: 1.0, lw: 0.12, top: 0, bot: 0.2 },
    tholin: { name: 'Organic haze (Titan-like, high)', om: 0.85, g: 0.65, ang: 2.0, lw: 0.1, top: 0, bot: 0.35 }
  };
  // Planck band fractions, tabulated every kelvin from 60 K to 460 K
  const T0 = 60, NT = 401;
  function planckTable(C) {
    const NLW = C.lw.length, PT = new Float64Array(NT * NLW);
    for (let i = 0; i < NT; i++) { let s = 0; for (let b = 0; b < NLW; b++) { const v = fracAbove(1.4387769 * C.lwEdges[b] / (T0 + i)) - fracAbove(1.4387769 * C.lwEdges[b + 1] / (T0 + i)); PT[i * NLW + b] = v; s += v; } for (let b = 0; b < NLW; b++) PT[i * NLW + b] /= s; }
    return PT;
  }
  function create(C, NL) {
    const NLW = C.lw.length, NSW = C.sw.length, A = () => new Float64Array(NL), A1 = () => new Float64Array(NL + 1), PT = planckTable(C);
    const U = [A(), A(), A(), A(), A()], pr = A(), cont = A(), tcl = A(), Ti = A1(), base = A(), maj = A();
    const pfl = new Float64Array(NL * NLW), pfi = new Float64Array((NL + 1) * NLW), pfs = new Float64Array(NLW);
    const tt = A(), src = A(), srd = A();
    const sTau = A(), sOm = A(), sG = A(), Rdir = A(), Ttot = A(), Rdif = A(), Tdif = A(), Tb = A(), Rb = A1(), Rbd = A1();
    const out = { lwUp: A1(), lwDn: A1(), swUp: A1(), swDn: A1(), olr: 0, lwDnSfc: 0, swSfc: 0, swUpTop: 0, heat: A() };
    function planck(T, arr, off) { const x = Math.min(NT - 1.001, Math.max(0, T - T0)), i = x | 0, f = x - i, e = SIG * T * T * T * T; for (let b = 0; b < NLW; b++) arr[off + b] = e * (PT[i * NLW + b] * (1 - f) + PT[(i + 1) * NLW + b] * f); }
    /* c: { p, dp, T, q (per layer, top first), Ts, Tair, mu, S, albVis, albNir, co2, ch4 (volume mixing ratios), o3 (per layer),
            g, cf, lwp, iwp (per layer, g/m2 in-cloud), sfrac (per SW band), aer: { tau (per layer at 550 nm), om, g, ang } or null } */
    function column(c) {
      const g = c.g || GE, { p, dp, T, q } = c, ray = c.ray != null ? c.ray : 1, mw = c.mw || 1; // mw: air's molar mass over the background gas's (ppm are by volume)
      for (let l = 0; l < NL; l++) {
        const dm = dp[l] / g; pr[l] = p[l] / P0;
        U[0][l] = q[l] * dm; U[1][l] = c.co2 * MW[1] * mw * dm; U[2][l] = c.ch4 * MW[2] * mw * dm; U[3][l] = c.o3[l] * MW[3] * mw * dm; U[4][l] = dm * MW[4];
        cont[l] = U[0][l] * (q[l] * p[l] / 622) * Math.exp(1800 * (1 / T[l] - 1 / 296));
        const cf = c.cf ? c.cf[l] : 0; tcl[l] = cf > 0 ? -Math.log(1 - cf + cf * Math.exp(-(LIQ.lw * c.lwp[l] + ICE.lw * c.iwp[l]))) : 0;
        if (c.aer && c.aer.lw) tcl[l] += DIFF * c.aer.lw * c.aer.tau[l];
        Ti[l] = l ? 0.5 * (T[l] + T[l - 1]) : T[0]; planck(T[l], pfl, l * NLW);
      }
      Ti[NL] = c.Tair; // air at the foot of the lowest layer
      for (let l = 0; l <= NL; l++) planck(Ti[l], pfi, l * NLW);
      planck(c.Ts, pfs, 0);
      const { lwUp, lwDn, swUp, swDn } = out; lwUp.fill(0); lwDn.fill(0); swUp.fill(0); swDn.fill(0);
      // ---- longwave ----
      for (let b = 0; b < NLW; b++) {
        const B = C.lw[b], um = U[B.gas];
        for (let l = 0; l < NL; l++) { maj[l] = um[l] * Math.pow(pr[l], B.n); let s = B.c * cont[l]; const pg = Math.pow(pr[l], C.ngray); for (const gr of B.gray) s += gr[1] * U[gr[0]][l] * pg; base[l] = s; }
        for (let i = 0; i < B.k.length; i++) {
          const w = B.w[i], k = B.k[i];
          for (let l = 0; l < NL; l++) {
            const tau = DIFF * (k * maj[l] + base[l]) + tcl[l], t = Math.exp(-tau), fl = tau / (tau + 0.278), bl = pfl[l * NLW + b];
            tt[l] = t; src[l] = (bl + fl * (pfi[l * NLW + b] - bl)) * (1 - t); srd[l] = (bl + fl * (pfi[(l + 1) * NLW + b] - bl)) * (1 - t);
          }
          let f = pfs[b]; lwUp[NL] += w * f;
          for (let l = NL - 1; l >= 0; l--) { f = f * tt[l] + src[l]; lwUp[l] += w * f; }
          f = 0;
          for (let l = 0; l < NL; l++) { f = f * tt[l] + srd[l]; lwDn[l + 1] += w * f; }
        }
      }
      // ---- shortwave ----
      if (c.S > 0 && c.mu > 0) {
        const mu = c.mu, aer = c.aer;
        // partial cloud: an overcast column and a clear column, weighted by the total cloud cover (random overlap);
        // each cloudy layer is thinned by its share of that cover
        let ctot = 0; if (c.cf) { let t = 1; for (let l = 0; l < NL; l++) t *= 1 - c.cf[l]; ctot = 1 - t; }
        for (let pass = 0; pass < 2; pass++) {
        const wp = pass ? 1 - ctot : ctot; if (wp < 1e-4) continue;
        for (let b = 0; b < NSW; b++) {
          const B = C.sw[b], um = U[B.gas], alb = b < 3 ? c.albVis : c.albNir, sf = wp * c.S * c.sfrac[b];
          const af = aer ? Math.pow(SWLAM[b] / 0.55, -aer.ang) : 0;
          for (let l = 0; l < NL; l++) {
            maj[l] = um[l] * Math.pow(pr[l], B.n); let s = 0; for (const gr of B.gray) s += gr[1] * U[gr[0]][l];
            let ext = B.ray * ray * mw * dp[l] / P0 * (GE / g), sc = ext, sg = 0; // Rayleigh
            const cf = c.cf && !pass ? c.cf[l] : 0;
            if (cf > 0) { const e = Math.pow(cf / ctot, Rad.cfPow), tl = LIQ.ext * c.lwp[l] * e, ti = ICE.ext * c.iwp[l] * e; ext += tl + ti; sc += LIQ.om[b] * tl + ICE.om[b] * ti; sg += LIQ.g * LIQ.om[b] * tl + ICE.g * ICE.om[b] * ti; }
            if (aer && aer.tau[l] > 0) { const ta = aer.tau[l] * af; ext += ta; sc += aer.om * ta; sg += aer.g * aer.om * ta; }
            base[l] = s + ext; sTau[l] = sc; sG[l] = sg / sc;
          }
          for (let i = 0; i < B.k.length; i++) {
            const S = sf * B.w[i], k = B.k[i];
            for (let l = 0; l < NL; l++) { // delta-Eddington layer
              let tau = k * maj[l] + base[l], om = sTau[l] / tau, gg = sG[l];
              const f = gg * gg; tau *= 1 - om * f; om = Math.min((1 - f) * om / (1 - om * f), 0.999999); gg = (gg - f) / (1 - f);
              const lam = Math.sqrt(3 * (1 - om) * (1 - om * gg)), u = 1.5 * (1 - om * gg) / lam;
              let d = 1 - lam * lam * mu * mu; if (Math.abs(d) < 1e-4) d = 1e-4;
              const al = 0.75 * om * mu * (1 + gg * (1 - om)) / d, ga = 0.5 * om * (1 + 3 * gg * (1 - om) * mu * mu) / d;
              const ep = Math.exp(Math.min(lam * tau, 40)), em = 1 / ep, N = (u + 1) * (u + 1) * ep - (u - 1) * (u - 1) * em;
              const rd = (u + 1) * (u - 1) * (ep - em) / N, td = 4 * u / N, tb = Math.exp(-Math.min(tau / mu, 60));
              Rdif[l] = rd; Tdif[l] = td; Tb[l] = tb;
              Rdir[l] = Math.min(1, Math.max(0, (al - ga) * td * tb + (al + ga) * rd - (al - ga)));
              Ttot[l] = Math.min(1, Math.max(tb, (al + ga) * td + (al - ga) * rd * tb - (al + ga - 1) * tb));
            }
            Rb[NL] = alb; Rbd[NL] = alb;
            for (let l = NL - 1; l >= 0; l--) {
              const den = 1 - Rdif[l] * Rbd[l + 1];
              Rb[l] = Rdir[l] + Tdif[l] * ((Ttot[l] - Tb[l]) * Rbd[l + 1] + Tb[l] * Rb[l + 1]) / den;
              Rbd[l] = Rdif[l] + Tdif[l] * Tdif[l] * Rbd[l + 1] / den;
            }
            let Td = 1, Tt = 1, Ra = 0;
            for (let l = 0; l <= NL; l++) {
              const den = 1 - Ra * Rbd[l];
              swUp[l] += S * (Td * Rb[l] + (Tt - Td) * Rbd[l]) / den;
              swDn[l] += S * (Td + ((Tt - Td) + Td * Rb[l] * Ra) / den);
              if (l < NL) { const d2 = 1 - Ra * Rdif[l]; Tt = Td * Ttot[l] + ((Tt - Td) + Td * Rdir[l] * Ra) * Tdif[l] / d2; Ra = Rdif[l] + Tdif[l] * Tdif[l] * Ra / d2; Td *= Tb[l]; }
            }
          }
        }
        }
      }
      out.olr = lwUp[0]; out.lwDnSfc = lwDn[NL]; out.swSfc = swDn[NL] - swUp[NL]; out.swUpTop = swUp[0];
      for (let l = 0; l < NL; l++) out.heat[l] = (swDn[l] - swUp[l] + lwDn[l] - lwUp[l]) - (swDn[l + 1] - swUp[l + 1] + lwDn[l + 1] - lwUp[l + 1]); // W/m2 absorbed by the layer
      return out;
    }
    return { column, out };
  }
  const Rad = { create, planckTable, T0, NT, SWLAM, MW, starBands, o3Layer, AEROSOLS, LIQ, ICE, cfPow: 1 };
  if (typeof module !== 'undefined' && module.exports) module.exports = Rad; else root.Rad = Rad;
})(typeof self !== 'undefined' ? self : this);
