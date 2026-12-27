// modern Earth land mask and elevation sampled to the model grid (shared by tools/modern.js and tools/energy.js)
module.exports = function (nlat, nlon) {
  const N = nlat * nlon;
  const ED = require('../web/earthdata.js').EarthData;
  function sampleMask(key) {
    const bits = ED.decodeMask(ED.masks[key]), MF = ED.META, g = new Uint8Array(N), cnt = new Uint16Array(N), lnd = new Uint16Array(N);
    for (let jf = 0; jf < MF.maskNlat; jf++) {
      const j = Math.min(nlat - 1, Math.floor((jf + 0.5) / MF.maskNlat * nlat)), row = jf * MF.maskNlon;
      for (let i = 0; i < MF.maskNlon; i++) {
        const ii = Math.min(nlon - 1, Math.floor((i + 0.5) / MF.maskNlon * nlon)), k = j * nlon + ii;
        cnt[k]++; lnd[k] += bits[row + i];
      }
    }
    for (let k = 0; k < N; k++) g[k] = cnt[k] && lnd[k] * 2 >= cnt[k] ? 1 : 0;
    return g;
  }
  function sampleElev() {
    const e = ED.elevation(), out = new Float32Array(N), cnt = new Uint16Array(N);
    for (let jf = 0; jf < 180; jf++) {
      const j = Math.min(nlat - 1, Math.floor((jf + 0.5) / 180 * nlat)), row = jf * 360;
      for (let i = 0; i < 360; i++) {
        const ii = Math.min(nlon - 1, Math.floor((i + 0.5) / 360 * nlon)), k = j * nlon + ii;
        out[k] += e[row + i]; cnt[k]++;
      }
    }
    for (let k = 0; k < N; k++) out[k] = cnt[k] ? Math.max(0, out[k] / cnt[k]) : 0;
    return out;
  }
  
  return { geo: sampleMask('modern'), elev: sampleElev() };
};
