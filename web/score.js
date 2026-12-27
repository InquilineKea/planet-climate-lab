/* Scores a Modern Earth run against the observed climatologies in obs.js: bias, root-mean-square error and pattern
   correlation (all area-weighted) of annual-mean surface air temperature and precipitation, sea-ice extent by hemisphere,
   and the jet-level zonal-mean wind. Returns the difference maps (model minus observed) as well. */
(function (root) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports, Obs = NODE ? require('./obs.js') : root.ClimateObs;
  const RE = 6.371e6;
  function stats(m, o, nlat, nlon, zonal) {
    const nx = zonal ? 1 : nlon; let w = 0, sm = 0, so = 0;
    for (let j = 0; j < nlat; j++) { const c = Math.cos((-90 + (j + 0.5) * 180 / nlat) * Math.PI / 180); for (let i = 0; i < nx; i++) { const k = j * nx + i; if (o[k] === o[k] && m[k] === m[k]) { w += c; sm += c * m[k]; so += c * o[k]; } } }
    sm /= w; so /= w; let e2 = 0, vm = 0, vo = 0, cov = 0;
    for (let j = 0; j < nlat; j++) { const c = Math.cos((-90 + (j + 0.5) * 180 / nlat) * Math.PI / 180); for (let i = 0; i < nx; i++) { const k = j * nx + i; if (o[k] === o[k] && m[k] === m[k]) { const a = m[k] - sm, b = o[k] - so; e2 += c * (m[k] - o[k]) ** 2; vm += c * a * a; vo += c * b * b; cov += c * a * b; } } }
    return { model: sm, obs: so, bias: sm - so, rmse: Math.sqrt(e2 / w), corr: cov / Math.sqrt(vm * vo || 1) };
  }
  function extent(f, nlat, nlon, sgn, geo) { // million km2 of the model's ocean cells where the ice fraction exceeds 15%
    let a = 0; const da = RE * RE * (Math.PI / nlat) * (2 * Math.PI / nlon);
    for (let j = 0; j < nlat; j++) { const la = -90 + (j + 0.5) * 180 / nlat; if (la * sgn <= 0) continue; const c = Math.cos(la * Math.PI / 180); for (let i = 0; i < nlon; i++) if (f[j * nlon + i] > 0.15 && !(geo && geo[j * nlon + i] === 1)) a += c * da; }
    return a / 1e12;
  }
  // m: { Ta, P, ice: annual-mean maps (°C, mm/day, fraction of the time ice-covered), u250: zonal-mean jet-level wind per latitude }
  function score(m, nlat, nlon, geo) {
    const oT = Obs.sample('t2m_ann', nlat, nlon), oP = Obs.sample('precip_ann', nlat, nlon), oI = Obs.sample('ice_ann', nlat, nlon), oU = Obs.sample('u250z_ann', nlat, nlon), n = nlat * nlon;
    const dT = new Float32Array(n), dP = new Float32Array(n), dI = new Float32Array(n);
    for (let k = 0; k < n; k++) { dT[k] = m.Ta[k] - oT[k]; dP[k] = m.P[k] - oP[k]; dI[k] = oI[k] === oI[k] ? m.ice[k] - oI[k] : m.ice[k]; }
    for (let k = 0; k < n; k++) if (oI[k] !== oI[k]) oI[k] = 0; // land in the ice data
    const jet = (u, sgn) => { let b = -1e9, bl = 0; for (let j = 0; j < nlat; j++) { const la = -90 + (j + 0.5) * 180 / nlat; if (la * sgn > 10 && u[j] > b) { b = u[j]; bl = la; } } return { speed: b, lat: bl }; };
    return { dT, dP, dI, T: stats(m.Ta, oT, nlat, nlon), P: stats(m.P, oP, nlat, nlon), U: m.u250 ? stats(m.u250, oU, nlat, nlon, true) : null,
      ice: { nh: extent(m.ice, nlat, nlon, 1, geo), sh: extent(m.ice, nlat, nlon, -1, geo), nhObs: extent(oI, nlat, nlon, 1, geo), shObs: extent(oI, nlat, nlon, -1, geo) },
      jet: m.u250 ? { nh: jet(m.u250, 1), sh: jet(m.u250, -1), nhObs: jet(oU, 1), shObs: jet(oU, -1) } : null };
  }
  const api = { score };
  if (NODE) module.exports = api; else root.ClimateScore = api;
})(typeof self !== 'undefined' ? self : this);
