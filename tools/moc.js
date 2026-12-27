// node tools/moc.js <world> <years> [key=value ...]: density-driven ocean overturning. Prints the conservation of ocean heat
// by the daily ocean step, then every quarter the overturning streamfunction (Sv), deep current speed and ocean temperatures.
const EBM = require('../web/model.js'), GCM = require('../web/gcm.js'), PRE = require('../web/presets.js');
const name = process.argv[2] || 'aqua', years = +(process.argv[3] || 2);
const params = { nlev: 2, ocLayers: 10 }; for (const a of process.argv.slice(4)) { const [k, v] = a.split('='); params[k] = v === 'true' ? true : isNaN(+v) ? v : +v; }
const nlat = 36, nlon = 72; let geo, elev, bathy;
if (name === 'modern') {
  global.atob = (x) => Buffer.from(x, 'base64').toString('binary');
  const ED = require('../web/earthdata.js').EarthData, n = nlat * nlon, e1 = ED.elevation(), cnt = new Float32Array(n); elev = new Float32Array(n); bathy = new Float32Array(n);
  for (let jf = 0; jf < 180; jf++) for (let i = 0; i < 360; i++) { const k = Math.floor(jf / 5) * nlon + Math.floor(i / 5); elev[k] += e1[jf * 360 + i]; cnt[k]++; }
  for (let k = 0; k < n; k++) { const m = elev[k] / cnt[k]; elev[k] = Math.max(0, m); bathy[k] = Math.max(0, -m); }
  const bits = ED.decodeMask(ED.masks.modern), MF = ED.META, lnd = new Float32Array(n), ct = new Float32Array(n); geo = new Uint8Array(n);
  for (let jf = 0; jf < MF.maskNlat; jf++) for (let i = 0; i < MF.maskNlon; i++) { const k = Math.min(nlat - 1, Math.floor((jf + 0.5) / MF.maskNlat * nlat)) * nlon + Math.min(nlon - 1, Math.floor((i + 0.5) / MF.maskNlon * nlon)); ct[k]++; lnd[k] += bits[jf * MF.maskNlon + i]; }
  for (let k = 0; k < n; k++) geo[k] = lnd[k] * 2 >= ct[k] ? 1 : 0;
} else geo = PRE.IDEALIZED[name].make(nlat, nlon);
const e = EBM.createModel({}, geo); for (let y = 0; y < 40; y++) e.stepYear();
const g = GCM.createGCM(params, geo, e.state(), elev, bathy);
{ const h0 = g.oceanMeans().heat; for (let i = 0; i < 30; i++) g.oceanDeep(86400); const h1 = g.oceanMeans().heat; console.log(`conservation: 30 ocean steps change ocean heat by ${((h1 - h0) / h0).toExponential(2)} of its total`); }
for (let y = 0; y < years * 4; y++) {
  g.step(91 * g.stepsPerDay); const s = g.snapshot(), oz = s.ocZ, o = s.ocean;
  let mx = 0, mn = 0, at = '', an = ''; if (oz.psi) for (let l = 0; l < oz.layers - 1; l++) for (let j = 0; j < nlat - 1; j++) { const v = oz.psi[l * (nlat - 1) + j], w = `${(-90 + (j + 1) * 180 / nlat).toFixed(0)}/${oz.z[l + 1].toFixed(0)}m`; if (v > mx) { mx = v; at = w; } if (v < mn) { mn = v; an = w; } }
  let sp = 0; if (s.ud) for (let k = 0; k < s.ud.length; k++) sp = Math.max(sp, Math.hypot(s.ud[k], s.vd[k]));
  let bad = 0; for (const v of s.to3) if (!isFinite(v) || v < -5 || v > 40) bad++;
  { // salinity: surface range, surface zonal mean every 30 degrees, volume mean
    const S = oz.S, st = g.state, z = []; let lo = 99, hi = 0, sS = 0, sV = 0;
    for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) { const k = j * nlon + i; if (!st.nz[k]) continue; const w = Math.cos((-90 + (j + 0.5) * 180 / nlat) * Math.PI / 180); lo = Math.min(lo, st.Ss[k]); hi = Math.max(hi, st.Ss[k]); sS += w * 50 * st.Ss[k]; sV += w * 50; for (let l = 0; l < st.nz[k]; l++) { sS += w * st.hL[l][k] * st.So[l][k]; sV += w * st.hL[l][k]; } }
    for (let j = 0; j < nlat; j += Math.round(nlat / 9)) z.push(isFinite(S[j]) ? S[j].toFixed(1) : '-');
    console.log(`   salinity: surface ${lo.toFixed(2)} to ${hi.toFixed(2)}, by latitude S to N ${z.join(' ')}, bottom ${z.length ? Array.from({ length: 5 }, (_, q) => { const v = S[(oz.layers - 1) * nlat + Math.round((q + 0.5) * nlat / 5)]; return isFinite(v) ? v.toFixed(2) : '-'; }).join(' ') : ''}, volume mean ${(sS / sV).toFixed(4)}`);
  }
  const m = g.means(); let ho = 0; for (const v of m.HO || []) ho = Math.max(ho, Math.abs(v)); g.resetAcc();
  console.log(`day ${(y + 1) * 91}: Ta ${s.global.Ta.toFixed(2)} ice ${(100 * s.global.ice).toFixed(1)}% | ocean T ${o.t1.toFixed(2)} / ${o.t2.toFixed(2)} / ${o.t3.toFixed(2)} | psi max ${mx.toFixed(1)} Sv (${at}) min ${mn.toFixed(1)} (${an}) | deep speed max ${(100 * sp).toFixed(1)} cm/s | peak ocean heat transport ${ho.toFixed(2)} PW | bad ${bad} unstable ${s.bad}`);
}
