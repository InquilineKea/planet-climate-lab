/*
 * Reference values transcribed from Enderton & Marshall (2009), "Explorations of
 * Atmosphere-Ocean-Ice Climates on an Aquaplanet and Their Meridional Energy Transports",
 * J. Atmos. Sci. 66, 1593-1611, doi:10.1175/2008JAS2680.1 (section 2b text and Table 1).
 * Transports in PW, temperatures in degC (surface air), latitudes in degrees.
 * t1..t4 are the nondimensional Stone (1978) terms of Table 1: -s2a0, -s0a2, -(2/7)s2a2, +i2.
 * Values not stated in the paper are left undefined.
 */
(function (root) {
  'use strict';
  const aquaH = { Teq: 28, Tpole: -15, iceEdge: 61, HTmax: 6.5, HTlat: 36, HOmax: 2.4, HOlat: 15, HOhigh: { lat: 50, max: 0.35 },
    t1: 0.315, t2: 0.158, t3: -0.021, t4: -0.040, sum: 0.412, one: 5.28, four: 6.90, realized: 6.51 };
  const ridgeH = { Teq: 32, Tpole: 3, iceEdge: null, HTmax: 6.0, HTlat: 36, HOmax: 1.5, HOlat: 18, HOhigh: { lat: 70, min: 0.5 },
    t1: 0.327, t2: 0.031, t3: -0.004, t4: 0.004, sum: 0.357, one: 5.47, four: 5.98, realized: 6.07 };
  const eqpasH = { Teq: 31, Tpole: 8, iceEdge: null, HTmax: 6.0, HTlat: 36, HOmax: 2.2, HOlat: 18 };
  const runs = {
    aqua: { NH: aquaH, SH: aquaH },
    ridge: { NH: ridgeH, SH: ridgeH },
    eqpas: { NH: eqpasH, SH: eqpasH },
    drake: {
      NH: { Teq: 31, Tpole: 3, iceEdge: null, HTmax: 6.1, HTlat: 36, HOmax: 1.8, HOlat: 18, HOhigh: { lat: 60, min: 0.75 },
        t1: 0.328, t2: 0.031, t3: -0.004, t4: 0.009, sum: 0.364, one: 5.49, four: 6.09, realized: 6.14 },
      SH: { Teq: 31, Tpole: -16, iceEdge: 62, HTmax: 6.4, HTlat: 36, HOmax: 1.6, HOlat: 15,
        t1: 0.314, t2: 0.157, t3: -0.021, t4: -0.045, sum: 0.405, one: 5.26, four: 6.79, realized: 6.36 }
    }
  };
  const api = { runs, citation: 'Enderton & Marshall (2009), J. Atmos. Sci. 66, 1593-1611' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EM2009 = api;
})(typeof self !== 'undefined' ? self : this);
