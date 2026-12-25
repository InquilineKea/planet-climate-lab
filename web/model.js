/*
 * Coupled atmosphere / ocean mixed layer / sea-ice energy balance model on a lat-lon grid.
 * Ocean heat transport depends on basin geometry and is calibrated to the MITgcm
 * aquaplanet experiments of Enderton & Marshall (2009, J. Atmos. Sci. 66, 1593-1611).
 * Works as a browser script, a Web Worker import, and a Node module.
 */
(function (root) {
  'use strict';

  const R_EARTH = 6.371e6;
  const DEG = Math.PI / 180;
  const OCEAN = 0, LAND = 1, RIDGE = 2; // RIDGE: submerged barrier (blocks ocean flow, ocean surface)

  const DEFAULTS = {
    nlat: 36, nlon: 72, stepsPerYear: 144,
    S0: 1366,            // solar constant, W m-2
    obliquity: 23.45,    // degrees
    co2: 1,              // multiple of the reference CO2 level
    // OLR = A + B*Th + Blocal*(Ta - Th), Th = hemispheric-mean surface air temperature (degC).
    // Blocal < B flattens OLR with latitude, as in the E&M runs (their i2 is ~0; Table 1).
    A: 191.718, B: 2.0, Blocal: 0.05,
    lambda: 80,          // surface-atmosphere exchange, W m-2 K-1
    Ca: 1.0e7,           // atmosphere heat capacity, J m-2 K-1
    mixedLayer: 60,      // ocean mixed layer depth, m
    Cl: 1.2e7,           // land heat capacity
    Da: 0.585,            // dry atmospheric diffusivity, W m-2 K-1
    moist: 0.167,         // latent enhancement at 15 degC
    moistRate: 0.06,     // per K (Clausius-Clapeyron-like growth)
    tauZonal: 6,         // days; zonal mixing time of the atmosphere
    // ocean heat transport (W m-2 K-1), fitted to Enderton & Marshall (2009)
    Dek: 2.841,            // wind-driven subtropical cells, unblocked tropics
    blockedTropics: 0.344, // reduction of the cells when a meridional barrier exists
    ekWidth: 20.096,         // degrees
    Dgyre: 0.117,         // gyres + deep overturning where a meridional barrier exists
    gyreStart: 31.611,       // degrees
    Deddy: 0.019,         // eddies only (zonally unblocked channel)
    gyrePolar: 4.388,      // poleward strengthening of the blocked-basin transport
    eqBoost: 0.651,        // deep overturning boost when the equatorial ocean is zonally open (E&M EqPas)
    // planetary (top-of-atmosphere) albedo
    albOcean0: 0.314, albOcean2: 0.031, // ice-free: a0 + a2*P2(sin lat), from E&M Ridge
    albLand: 0.05,       // added over snow-free land
    albIce: 0.595,        // sea ice / snow-covered land
    iceRamp: 0.5,        // m of ice for full ice albedo
    kIce: 2.0,           // W m-1 K-1
    Tf: -1.8,
    init: 'warm'
  };

  const LF = 3.0e8;   // J m-3, latent heat of fusion of ice
  const CW = 4.1e6;   // J m-3 K-1, sea water

  function insolation(S0, oblDeg, latRad, frac) {
    // daily-mean insolation, circular orbit; frac = fraction of year since NH spring equinox
    const dec = Math.asin(Math.sin(oblDeg * DEG) * Math.sin(2 * Math.PI * frac));
    const t = -Math.tan(latRad) * Math.tan(dec);
    const h0 = t >= 1 ? 0 : t <= -1 ? Math.PI : Math.acos(t);
    return S0 / Math.PI * (h0 * Math.sin(latRad) * Math.sin(dec) +
      Math.cos(latRad) * Math.cos(dec) * Math.sin(h0));
  }

  function createModel(userParams, geoIn) {
    const p = Object.assign({}, DEFAULTS, userParams || {});
    const nlat = p.nlat, nlon = p.nlon, n = nlat * nlon;
    const dphi = Math.PI / nlat;
    const lat = new Float64Array(nlat), cosl = new Float64Array(nlat), sinl = new Float64Array(nlat);
    const latE = new Float64Array(nlat - 1), cosE = new Float64Array(nlat - 1);
    for (let j = 0; j < nlat; j++) {
      lat[j] = -Math.PI / 2 + (j + 0.5) * dphi;
      cosl[j] = Math.cos(lat[j]); sinl[j] = Math.sin(lat[j]);
    }
    for (let j = 0; j < nlat - 1; j++) { latE[j] = -Math.PI / 2 + (j + 1) * dphi; cosE[j] = Math.cos(latE[j]); }

    const geo = new Uint8Array(n);
    if (geoIn) geo.set(geoIn);

    const Co = p.mixedLayer * CW;
    const dt = 365 * 86400 / p.stepsPerYear;
    const Abase = p.A - 5.35 * Math.log(Math.max(p.co2, 1e-6));

    // --- geometry-dependent ocean diffusivity at latitude interfaces ---------------
    const blockedRow = new Uint8Array(nlat);
    for (let j = 0; j < nlat; j++) {
      for (let i = 0; i < nlon; i++) if (geo[j * nlon + i] !== OCEAN) { blockedRow[j] = 1; break; }
    }
    const Do = new Float64Array(nlat - 1), blockedE = new Uint8Array(nlat - 1);
    let eqOpen = true; // is the interface nearest the equator zonally unblocked?
    { const je = Math.floor((nlat - 1) / 2); eqOpen = !(blockedRow[je] && blockedRow[je + 1]); }
    for (let j = 0; j < nlat - 1; j++) {
      const b = blockedRow[j] && blockedRow[j + 1];
      blockedE[j] = b ? 1 : 0;
      const ld = Math.abs(latE[j]) / DEG;
      const gTrop = Math.exp(-Math.pow(ld / p.ekWidth, 2));
      const gMid = 1 - Math.exp(-Math.pow(ld / p.gyreStart, 2));
      Do[j] = p.Deddy + p.Dek * gTrop * (b ? p.blockedTropics : 1) + (b ? p.Dgyre * gMid * (1 + p.gyrePolar * Math.pow(ld / 90, 2)) * (eqOpen ? 1 + p.eqBoost : 1) : 0);
    }

    // --- albedo and insolation tables ------------------------------------------------
    const albO = new Float64Array(nlat);
    for (let j = 0; j < nlat; j++) albO[j] = p.albOcean0 + p.albOcean2 * 0.5 * (3 * sinl[j] * sinl[j] - 1);
    const hemiW = new Float64Array(nlat); // blends the two hemispheric means across the equator
    for (let j = 0; j < nlat; j++) hemiW[j] = 0.5 * (1 + Math.tanh(lat[j] / (15 * DEG)));
    const sol = new Float64Array(p.stepsPerYear * nlat);
    for (let s = 0; s < p.stepsPerYear; s++)
      for (let j = 0; j < nlat; j++) sol[s * nlat + j] = insolation(p.S0, p.obliquity, lat[j], (s + 0.5) / p.stepsPerYear);

    // --- state -------------------------------------------------------------------------
    const Ta = new Float64Array(n);   // surface air temperature, degC
    const Tl = new Float64Array(n);   // land surface temperature
    const E = new Float64Array(n);    // ocean enthalpy rel. to freezing, J m-2 (<0: ice)
    const Tsfc = new Float64Array(n); // diagnosed surface temperature
    for (let j = 0; j < nlat; j++) {
      const s2 = sinl[j] * sinl[j];
      const T0 = p.init === 'cold' ? 5 - 55 * s2 : p.init === 'snowball' ? -40 : 30 - 22 * s2;
      for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i;
        Ta[k] = T0; Tl[k] = T0; Tsfc[k] = T0;
        E[k] = T0 > p.Tf ? Co * (T0 - p.Tf) : -LF * 2.0;
      }
    }

    // work arrays
    const To = new Float64Array(nlat), cp = new Float64Array(nlat), dp = new Float64Array(nlat);
    const col = new Float64Array(nlat), zm = new Float64Array(nlat), DaE = new Float64Array(nlat - 1);
    const cE = new Float64Array(nlat - 1);

    function tridiag(T, c, Cj) {
      // implicit step of C dT/dt = (1/(cos dphi)) d/dphi(c dT) with zero flux at the ends
      // c[j]: interface coefficient between j and j+1, Cj[j]: heat capacity (0 => inactive cell)
      let prevC = 0;
      for (let j = 0; j < nlat; j++) {
        const cu = j < nlat - 1 ? c[j] : 0;
        const w = dt / (Cj[j] * cosl[j] * dphi);
        const a = -w * prevC, b = 1 + w * (prevC + cu), cc = -w * cu;
        if (j === 0) { cp[0] = cc / b; dp[0] = T[0] / b; }
        else { const m = b - a * cp[j - 1]; cp[j] = cc / m; dp[j] = (T[j] - a * dp[j - 1]) / m; }
        prevC = cu;
      }
      for (let j = nlat - 2; j >= 0; j--) dp[j] -= cp[j] * dp[j + 1];
      for (let j = 0; j < nlat; j++) T[j] = dp[j];
    }
    const CaCol = new Float64Array(nlat).fill(p.Ca), CoCol = new Float64Array(nlat);

    let year = 0;
    const relax = 1 - Math.exp(-dt / (p.tauZonal * 86400));
    const Hscale = 2 * Math.PI * R_EARTH * R_EARTH / nlon; // W per (W m-2 K-1 * K) per longitude strip

    function stepYear() {
      const d = {
        year: ++year, lat: Array.from(lat, v => +(v / DEG).toFixed(6)), latE: Array.from(latE, v => +(v / DEG).toFixed(6)),
        Ta: new Float32Array(n), Ts: new Float32Array(n), ice: new Float32Array(n),
        TsMin: new Float32Array(n).fill(1e9), TsMax: new Float32Array(n).fill(-1e9),
        zTa: new Float64Array(nlat), zTs: new Float64Array(nlat), zIce: new Float64Array(nlat),
        zASR: new Float64Array(nlat), zOLR: new Float64Array(nlat), zSol: new Float64Array(nlat),
        HA: new Float64Array(nlat - 1), HO: new Float64Array(nlat - 1),
        blocked: Array.from(blockedE)
      };
      const ns = p.stepsPerYear, lam = p.lambda, B = p.Blocal, b = dt / p.Ca;
      for (let s = 0; s < ns; s++) {
        // 1. local surface / atmosphere column physics (implicit)
        let tn = 0, tsh = 0, tw = 0;
        for (let j = 0; j < nlat; j++) {
          let m = 0; for (let i = 0; i < nlon; i++) m += Ta[j * nlon + i];
          if (j < nlat / 2) tsh += m * cosl[j]; else tn += m * cosl[j];
          if (j < nlat / 2) tw += nlon * cosl[j];
        }
        tn /= tw; tsh /= tw;
        for (let j = 0; j < nlat; j++) {
          const S = sol[s * nlat + j];
          const Aeff = Abase + (p.B - p.Blocal) * (hemiW[j] * tn + (1 - hemiW[j]) * tsh);
          for (let i = 0; i < nlon; i++) {
            const k = j * nlon + i;
            let alb, ts, tan;
            if (geo[k] === LAND) {
              const fs = Math.min(1, Math.max(0, -Tl[k] / 10));
              const a0 = Math.min(albO[j] + p.albLand, p.albIce);
              alb = a0 + (p.albIce - a0) * fs;
              const Sabs = S * (1 - alb), a = dt / p.Cl;
              const r1 = Tl[k] + a * Sabs, r2 = Ta[k] - b * Aeff;
              const a11 = 1 + a * lam, a12 = -a * lam, a21 = -b * lam, a22 = 1 + b * lam + b * B;
              const det = a11 * a22 - a12 * a21;
              ts = (r1 * a22 - a12 * r2) / det; tan = (a11 * r2 - a21 * r1) / det;
              Tl[k] = ts;
              d.zASR[j] += Sabs;
            } else if (E[k] >= 0) {
              alb = albO[j];
              const Sabs = S * (1 - alb), a = dt / Co;
              const r1 = p.Tf + E[k] / Co + a * Sabs, r2 = Ta[k] - b * Aeff;
              const a11 = 1 + a * lam, a12 = -a * lam, a21 = -b * lam, a22 = 1 + b * lam + b * B;
              const det = a11 * a22 - a12 * a21;
              ts = (r1 * a22 - a12 * r2) / det; tan = (a11 * r2 - a21 * r1) / det;
              E[k] = Co * (ts - p.Tf);
              d.zASR[j] += Sabs;
            } else {
              const h = -E[k] / LF, f = Math.min(1, h / p.iceRamp);
              alb = albO[j] + (Math.max(p.albIce, albO[j]) - albO[j]) * f;
              const Sabs = S * (1 - alb), kap = p.kIce / Math.max(h, 0.05), g = lam / (lam + kap);
              tan = (Ta[k] - b * Aeff + b * g * (Sabs + kap * p.Tf)) / (1 + b * B + b * g * kap);
              ts = (Sabs + lam * tan + kap * p.Tf) / (lam + kap);
              if (ts > 0) { ts = 0; tan = (Ta[k] - b * Aeff) / (1 + b * B + b * lam); }
              E[k] += dt * (Sabs - lam * (ts - tan));
              d.zASR[j] += Sabs;
              d.ice[k] += 1; d.zIce[j] += 1;
            }
            Ta[k] = tan; Tsfc[k] = ts;
            d.zOLR[j] += Aeff + B * tan; d.zSol[j] += S;
          }
        }
        // 2. atmospheric transport: moist-enhanced meridional diffusion + zonal mixing
        for (let j = 0; j < nlat; j++) {
          let m = 0; for (let i = 0; i < nlon; i++) m += Ta[j * nlon + i];
          zm[j] = m / nlon;
        }
        for (let j = 0; j < nlat - 1; j++) {
          const Tm = 0.5 * (zm[j] + zm[j + 1]);
          DaE[j] = p.Da * (1 + p.moist * Math.exp(p.moistRate * (Math.min(Tm, 35) - 15)));
          cE[j] = DaE[j] * cosE[j] / dphi;
        }
        for (let i = 0; i < nlon; i++) {
          for (let j = 0; j < nlat; j++) col[j] = Ta[j * nlon + i];
          tridiag(col, cE, CaCol);
          for (let j = 0; j < nlat; j++) Ta[j * nlon + i] = col[j];
          for (let j = 0; j < nlat - 1; j++) d.HA[j] -= Hscale * cE[j] * (col[j + 1] - col[j]);
        }
        for (let j = 0; j < nlat; j++) {
          let m = 0; for (let i = 0; i < nlon; i++) m += Ta[j * nlon + i];
          m /= nlon;
          for (let i = 0; i < nlon; i++) { const k = j * nlon + i; Ta[k] += relax * (m - Ta[k]); }
        }
        // 3. ocean heat transport, per longitude, geometry-dependent diffusivity
        for (let i = 0; i < nlon; i++) {
          let any = false;
          for (let j = 0; j < nlat; j++) {
            const k = j * nlon + i;
            if (geo[k] === LAND) { To[j] = 0; CoCol[j] = 1e30; }
            else { To[j] = p.Tf + Math.max(E[k], 0) / Co; CoCol[j] = Co; any = true; }
            col[j] = To[j];
          }
          if (!any) continue;
          for (let j = 0; j < nlat - 1; j++) {
            const wet = geo[j * nlon + i] !== LAND && geo[(j + 1) * nlon + i] !== LAND;
            cE[j] = wet ? Do[j] * cosE[j] / dphi : 0;
          }
          tridiag(col, cE, CoCol);
          for (let j = 0; j < nlat; j++) if (CoCol[j] < 1e29) E[j * nlon + i] += Co * (col[j] - To[j]);
          for (let j = 0; j < nlat - 1; j++) d.HO[j] -= Hscale * cE[j] * (col[j + 1] - col[j]);
        }
        // 4. accumulate
        for (let k = 0; k < n; k++) {
          const ts = geo[k] === LAND ? Tl[k] : (E[k] >= 0 ? p.Tf + E[k] / Co : Tsfc[k]);
          d.Ta[k] += Ta[k]; d.Ts[k] += ts;
          if (ts < d.TsMin[k]) d.TsMin[k] = ts;
          if (ts > d.TsMax[k]) d.TsMax[k] = ts;
        }
      }
      for (let k = 0; k < n; k++) { d.Ta[k] /= ns; d.Ts[k] /= ns; d.ice[k] /= ns; }
      let gT = 0, gW = 0, gA = 0, gO = 0, gS = 0, gI = 0;
      for (let j = 0; j < nlat; j++) {
        let a = 0, t = 0;
        for (let i = 0; i < nlon; i++) { a += d.Ta[j * nlon + i]; t += d.Ts[j * nlon + i]; }
        d.zTa[j] = a / nlon; d.zTs[j] = t / nlon;
        d.zIce[j] /= ns * nlon; d.zASR[j] /= ns * nlon; d.zOLR[j] /= ns * nlon; d.zSol[j] /= ns * nlon;
        gT += d.zTa[j] * cosl[j]; gW += cosl[j]; gA += d.zASR[j] * cosl[j];
        gO += d.zOLR[j] * cosl[j]; gS += d.zSol[j] * cosl[j]; gI += d.zIce[j] * cosl[j];
      }
      for (let j = 0; j < nlat - 1; j++) { d.HA[j] /= ns * 1e15; d.HO[j] /= ns * 1e15; }
      d.HT = Array.from(d.HA, (v, j) => v + d.HO[j]);
      d.global = { Ta: gT / gW, ASR: gA / gW, OLR: gO / gW, albedo: 1 - gA / gS, imbalance: (gA - gO) / gW, ice: gI / gW };
      d.stone = { NH: stone(d, 1), SH: stone(d, -1) };
      d.iceEdge = { NH: iceEdge(d, 1), SH: iceEdge(d, -1) };
      return d;
    }

    // Stone (1978) / Enderton & Marshall (2009) Eq. 13: Legendre decomposition of total transport
    function stone(d, hemi) {
      let a0 = 0, a2 = 0, i0 = 0, i2 = 0, s0 = 0, s2 = 0, w = 0;
      const Sm = p.S0 / 4;
      for (let j = 0; j < nlat; j++) {
        if (sinl[j] * hemi <= 0) continue;
        const x = sinl[j], P2 = 0.5 * (3 * x * x - 1), dx = cosl[j] * dphi;
        const a = d.zASR[j] / d.zSol[j], ii = d.zOLR[j] / Sm, ss = d.zSol[j] / Sm;
        a0 += a * dx; a2 += 5 * a * P2 * dx; i0 += ii * dx; i2 += 5 * ii * P2 * dx;
        s0 += ss * dx; s2 += 5 * ss * P2 * dx; w += dx;
      }
      a0 /= w; a2 /= w; i0 /= w; i2 /= w; s0 /= w; s2 /= w;
      const t1 = -s2 * a0, t2 = -s0 * a2, t3 = -2 / 7 * s2 * a2, t4 = i2;
      const k = Math.PI * R_EARTH * R_EARTH * p.S0 / 2 * 0.19245 / 1e15;
      return { a0, a2, i0, i2, s2, t1, t2, t3, t4, sum: t1 + t2 + t3 + t4, oneTerm: t1 * k, fourTerm: (t1 + t2 + t3 + t4) * k };
    }
    function iceEdge(d, hemi) {
      // lowest latitude with annual-mean ice fraction >= 0.5 (linear interpolation)
      const idx = [];
      for (let j = 0; j < nlat; j++) if (sinl[j] * hemi > 0) idx.push(j);
      if (hemi < 0) idx.reverse();
      for (let q = 0; q < idx.length; q++) {
        const j = idx[q];
        if (d.zIce[j] >= 0.5) {
          if (q === 0) return Math.abs(lat[j]) / DEG;
          const jp = idx[q - 1], f = (0.5 - d.zIce[jp]) / (d.zIce[j] - d.zIce[jp]);
          return (Math.abs(lat[jp]) + f * (Math.abs(lat[j]) - Math.abs(lat[jp]))) / DEG;
        }
      }
      return null;
    }

    return { params: p, geo, stepYear, state: () => ({ Ta, Tl, E, Tsfc }), stone, iceEdge, Do, blockedE, albO, hemiW, Abase, lat: Array.from(lat, v => v / DEG) };
  }

  // ---- star colour ---------------------------------------------------------------------------
  // Fraction of a blackbody's light at wavelengths shorter than 0.7 micron (visible and ultraviolet).
  function visibleFraction(teff) {
    const x = 14387.77 / (0.7 * teff); let s = 0;
    for (let n = 1; n < 60; n++) s += Math.exp(-n * x) * (x * x * x / n + 3 * x * x / (n * n) + 6 * x / (n * n * n) + 6 / (n * n * n * n));
    return 15 / Math.pow(Math.PI, 4) * s;
  }
  const SUN_TEFF = 5772, band = (fv, vis, nir) => fv * vis + (1 - fv) * nir;
  // Model parameters for a planet lit by a star of effective temperature teff, as two broad bands. Ice and snow are
  // bright in the visible and dark in the near-infrared, clouds and air scatter a little less in the near-infrared,
  // and water vapour absorbs there. Everything is scaled so that the Sun returns the default parameters.
  function starParams(teff) {
    const fv = visibleFraction(teff), f0 = visibleFraction(SUN_TEFF);
    const ice = band(fv, 0.85, 0.35) / band(f0, 0.85, 0.35), sky = band(fv, 0.36, 0.27) / band(f0, 0.36, 0.27);
    return { starTeff: teff, starFvis: fv, albIce: DEFAULTS.albIce * ice, albOcean0: DEFAULTS.albOcean0 * sky, albOcean2: DEFAULTS.albOcean2 * sky,
      swAtm: Math.min(0.6, 0.3 * (1 - fv) / (1 - f0)) };
  }
  const api = { createModel, DEFAULTS, OCEAN, LAND, RIDGE, insolation, visibleFraction, starParams, SUN_TEFF };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ClimateModel = api;
})(typeof self !== 'undefined' ? self : this);
