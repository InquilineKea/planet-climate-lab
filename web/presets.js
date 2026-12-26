/* Idealized continental configurations. Geometry codes: 0 ocean, 1 land, 2 submerged ridge. */
(function (root) {
  'use strict';
  function grid(nlat, nlon, fn) {
    const g = new Uint8Array(nlat * nlon);
    for (let j = 0; j < nlat; j++) {
      const lat = -90 + (j + 0.5) * 180 / nlat;
      for (let i = 0; i < nlon; i++) {
        const lon = -180 + (i + 0.5) * 360 / nlon;
        g[j * nlon + i] = fn(lat, lon, j, i) | 0;
      }
    }
    return g;
  }
  // E&M barriers are one grid cell wide and do not protrude into the atmosphere -> code 2
  const ridgeAt = (i, nlon) => i === Math.floor(nlon / 2);
  const IDEALIZED = {
    aqua: { name: 'Aqua (E&M 2009)', desc: 'No land. Zonal ocean flow everywhere.', make: (a, o) => grid(a, o, () => 0) },
    ridge: { name: 'Ridge (E&M 2009)', desc: 'Pole-to-pole submerged barrier: gyres and deep overturning.', make: (a, o) => grid(a, o, (lat, lon, j, i) => ridgeAt(i, o) ? 2 : 0) },
    eqpas: { name: 'EqPas (E&M 2009)', desc: 'Ridge with a gap between 20S and 20N.', make: (a, o) => grid(a, o, (lat, lon, j, i) => ridgeAt(i, o) && Math.abs(lat) > 20 ? 2 : 0) },
    drake: { name: 'Drake (E&M 2009)', desc: 'Ridge with a gap south of 40S.', make: (a, o) => grid(a, o, (lat, lon, j, i) => ridgeAt(i, o) && lat > -40 ? 2 : 0) },
    ddrake: { name: 'Double Drake', desc: 'Two ridges 90 degrees apart, both open south of 35S (Ferreira et al. 2010).', make: (a, o) => grid(a, o, (lat, lon, j, i) => (i === Math.floor(o / 2) || i === Math.floor(o / 4)) && lat > -35 ? 2 : 0) },
    equatorial: { name: 'Equatorial supercontinent', desc: 'Land belt between 25S and 25N across 180 degrees of longitude.', make: (a, o) => grid(a, o, (lat, lon) => Math.abs(lat) < 25 && Math.abs(lon) < 90 ? 1 : 0) },
    polar: { name: 'Polar continents', desc: 'Land caps poleward of 60 degrees.', make: (a, o) => grid(a, o, (lat) => Math.abs(lat) > 60 ? 1 : 0) },
    pangaea: { name: 'Idealized Pangaea', desc: 'One pole-to-pole continent 80 degrees wide.', make: (a, o) => grid(a, o, (lat, lon) => Math.abs(lon) < 40 && Math.abs(lat) < 80 ? 1 : 0) },
    southcap: { name: 'South polar continent', desc: 'Antarctica-like cap, open circumpolar channel.', make: (a, o) => grid(a, o, (lat) => lat < -65 ? 1 : 0) }
  };
  const api = { IDEALIZED, grid };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ClimatePresets = api;
})(typeof self !== 'undefined' ? self : this);
