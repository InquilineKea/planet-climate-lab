// WebGPU port of the dynamical core in gcm.js (tendencies + polar filter + Adams-Bashforth step),
// plus the column physics (radiation, surface fluxes, rain, convection, land, sea-ice surface budget) and the
// surface drag, in 32-bit floats. The ocean, the orbit and the diagnostics stay in gcm.js: the GPU runs a chunk
// of steps, hands the state back, and gcm.js does its part once per chunk.
(function (root) {
  const WS = 64, STRIDE = 32768 * WS;
  const fl = (x) => { const s = Number(x).toExponential(9); return s.indexOf('e') < 0 ? s + 'e0' : s; };

  async function createGPUDyn(gcm, device, opts) {
    const PHYS_ON = !!(opts && opts.physics);
    const CHUNK0 = 16 * Math.max(1, Math.round(gcm.dyn.nlat / 60)), CHUNK = gcm.diurnal && gcm.solarDay < 2 ? Math.max(4, Math.min(CHUNK0, Math.round(gcm.stepsPerDay / 24))) : CHUNK0; // hourly when a fast day-night cycle is resolved
    // // steps between hand-backs to the CPU: longer on fine grids, where the read-back costs more
    const d = gcm.dyn, { NL, NQ, nlat, nlon } = d, NB = NL - 1, n = nlat * nlon, nv = (nlat + 1) * nlon;
    const oU = 0, oV = NL * n, oT = oV + NL * nv, oE = oT + NL * n, oQ = oE + n, NS = oQ + NQ * n;
    const gP = 0, gK = NL * n, gW = 2 * NL * n, gZ = 3 * NL * n, NG = gZ + NL * nv;
    // constants: per-row geometry, per-level Exner weights, filter flags
    const cC = 0, cE = cC + nlat, cF = cE + nlat + 1, cDx = cF + nlat + 1, cDxE = cDx + nlat, cPI = cDxE + nlat + 1, cPIh = cPI + NL, cLo = cPIh + NL, cHi = cLo + NL,
      cFC = cHi + NL, cFE = cFC + nlat, cSig = cFE + nlat + 1, cAlb = cSig + NL, cHW = cAlb + nlat, cOm = cHW + nlat, NC = cOm + 1;
    const C = new Float32Array(NC);
    C.set(d.cosc, cC); C.set(d.cose, cE); C.set(d.fe, cF); C.set(d.dxe, cDx); C.set(d.dxeE, cDxE); C.set(d.PI, cPI); C.set(d.PIh, cPIh); C.set(d.wLo, cLo); C.set(d.wHi, cHi); C.set(gcm.gpu.sig, cSig); C.set(gcm.gpu.albO, cAlb); C.set(gcm.gpu.hemiW, cHW); C[cOm] = gcm.gpu.rot().om2;
    // the Fourier filter as a circulant real-space kernel per row: identical response, no FFT needed on the GPU
    const kC = 0, kE = nlat * nlon, KERN = new Float32Array((2 * nlat + 1) * nlon);
    const cs = new Float64Array(nlon); for (let t = 0; t < nlon; t++) cs[t] = Math.cos(2 * Math.PI * t / nlon);
    function kernels(W, rows, flagOff, kOff) {
      for (let j = 0; j < rows; j++) {
        const w = W[j]; C[flagOff + j] = w ? 1 : 0; if (!w) continue;
        const j2 = rows - 1 - j;
        if (j2 < j && W[j2]) { KERN.copyWithin(kOff + j * nlon, kOff + j2 * nlon, kOff + (j2 + 1) * nlon); continue; }
        for (let dd = 0; dd < nlon; dd++) { let s = 0; for (let m = 0; m < nlon; m++) s += w[m] * cs[(m * dd) % nlon]; KERN[kOff + j * nlon + dd] = s / nlon; }
      }
    }
    kernels(d.wC, nlat, cFC, kC); kernels(d.wE, nlat + 1, cFE, kE);

    const HEAD = `
const NLAT: u32 = ${nlat}u; const NLON: u32 = ${nlon}u; const NL: u32 = ${NL}u; const NB: u32 = ${NB}u; const NQ: u32 = ${NQ}u;
const N: u32 = ${n}u; const NV: u32 = ${nv}u; const NS: u32 = ${NS}u; const STRIDE: u32 = ${STRIDE}u;
const oU: u32 = ${oU}u; const oV: u32 = ${oV}u; const oT: u32 = ${oT}u; const oE: u32 = ${oE}u; const oQ: u32 = ${oQ}u;
const gP: u32 = ${gP}u; const gK: u32 = ${gK}u; const gW: u32 = ${gW}u; const gZ: u32 = ${gZ}u;
const cC: u32 = ${cC}u; const cE: u32 = ${cE}u; const cF: u32 = ${cF}u; const cDx: u32 = ${cDx}u; const cDxE: u32 = ${cDxE}u;
const cPI: u32 = ${cPI}u; const cPIh: u32 = ${cPIh}u; const cLo: u32 = ${cLo}u; const cHi: u32 = ${cHi}u; const cFC: u32 = ${cFC}u; const cFE: u32 = ${cFE}u; const cSig: u32 = ${cSig}u; const cAlb: u32 = ${cAlb}u; const cHW: u32 = ${cHW}u; const cOm: u32 = ${cOm}u;
const kC: u32 = ${kC}u; const kE: u32 = ${kE}u;
const hC: u32 = 0u; const hU: u32 = ${NL * n}u; const hV: u32 = ${2 * NL * n}u; // open fraction of cells and faces (terrain)
const CLASSIC: bool = ${d.CLASSIC ? 'true' : 'false'};
const RE: f32 = ${fl(d.RE)}; const DLAM: f32 = ${fl(d.dlam)}; const DPHI: f32 = ${fl(d.dphi)}; const DY: f32 = ${fl(d.dy)};
const C2: f32 = ${fl(d.c2)}; const CP: f32 = ${fl(d.CP)}; const PI1: f32 = ${fl(d.PI1)}; const NU: f32 = ${fl(d.NU)};
const OMEGA2: f32 = ${fl(2 * d.OMEGA)}; const CAPF: f32 = ${fl(d.RE * d.cosc[0] * d.dlam / d.capArea)}; const CAPFN: f32 = ${fl(d.RE * d.cosc[nlat - 1] * d.dlam / d.capArea)};
fn gidx(g: vec3<u32>) -> u32 { return g.x + g.y * STRIDE; }
`;
    const DIAG = HEAD + `
@group(0) @binding(0) var<storage, read> S: array<f32>;
@group(0) @binding(1) var<storage, read_write> G: array<f32>;
@group(0) @binding(2) var<storage, read> C: array<f32>;
@group(0) @binding(3) var<storage, read> H: array<f32>;
@compute @workgroup_size(${WS}) fn diag(@builtin(global_invocation_id) g: vec3<u32>) {
  let k = gidx(g); if (k >= N) { return; }
  let j = k / NLON; let i = k % NLON; let o = j * NLON; let ip = o + select(i + 1u, 0u, i + 1u == NLON);
  let ce = C[cE + j]; let cn = C[cE + j + 1u]; let cc = C[cC + j]; let ic = 0.25 / cc; let rd = 1.0 / (RE * cc);
  var w = 0.0;
  for (var l = 0u; l < NL; l++) {
    let a = S[oU + l * N + k]; let b = S[oU + l * N + ip]; let c = S[oV + l * NV + k]; let d = S[oV + l * NV + k + NLON];
    G[gK + l * N + k] = 0.25 * (a * a + b * b) + ic * (c * c * ce + d * d * cn);
    w += ((b * H[hU + l * N + ip] - a * H[hU + l * N + k]) / DLAM + (d * cn * H[hV + l * NV + k + NLON] - c * ce * H[hV + l * NV + k]) / DPHI) * rd;
    G[gW + l * N + k] = w;
  }
  var p = C2 * S[oE + k] + CP * S[oT + NB * N + k] * (1.0 - PI1);
  G[gP + NB * N + k] = p;
  for (var l = NB; l > 0u; l--) {
    let m = l - 1u;
    p += CP * ((C[cPI + l] - C[cPIh + m]) * S[oT + l * N + k] + (C[cPIh + m] - C[cPI + m]) * S[oT + m * N + k]);
    G[gP + m * N + k] = p;
  }
}
@compute @workgroup_size(${WS}) fn vort(@builtin(global_invocation_id) g: vec3<u32>) {
  let x = gidx(g); if (x >= NL * NV) { return; }
  let l = x / NV; let e = x % NV; let j = e / NLON; let i = e % NLON; let bu = oU + l * N; let bv = oV + l * NV;
  if (j == 0u || j == NLAT) {
    let o = bu + select(0u, (NLAT - 1u) * NLON, j == NLAT); var s = 0.0;
    for (var m = 0u; m < NLON; m++) { s += S[o + m]; }
    G[gZ + x] = select(-C[cOm] - s * CAPF, C[cOm] + s * CAPFN, j == NLAT);
    return;
  }
  let o = j * NLON; let im = o + select(i - 1u, NLON - 1u, i == 0u); let k = o + i;
  let r = 1.0 / (RE * C[cE + j]);
  G[gZ + x] = C[cF + j] + r * ((S[bv + k] - S[bv + im]) / DLAM - (S[bu + k] * C[cC + j] - S[bu + k - NLON] * C[cC + j - 1u]) / DPHI);
}`;
    const TEND = HEAD + `
@group(0) @binding(0) var<storage, read> S: array<f32>;
@group(0) @binding(1) var<storage, read> G: array<f32>;
@group(0) @binding(2) var<storage, read> C: array<f32>;
@group(0) @binding(3) var<storage, read_write> R: array<f32>;
@group(0) @binding(4) var<storage, read> H: array<f32>;
fn lapC(b: u32, j: u32, k: u32, ip: u32, im: u32) -> f32 {
  let dx = C[cDx + j]; let ry = NU / (C[cC + j] * DY * DY); let c = S[b + k];
  var s = NU / (dx * dx) * (S[b + ip] - 2.0 * c + S[b + im]);
  if (j < NLAT - 1u) { s += ry * C[cE + j + 1u] * (S[b + k + NLON] - c); }
  if (j > 0u) { s -= ry * C[cE + j] * (c - S[b + k - NLON]); }
  return s;
}
@compute @workgroup_size(${WS}) fn tend(@builtin(global_invocation_id) g: vec3<u32>) {
  let x = gidx(g); if (x >= NL * N) { return; }
  let l = x / N; let k = x % N; let j = k / NLON; let i = k % NLON; let o = j * NLON;
  let ip = o + select(i + 1u, 0u, i + 1u == NLON); let im = o + select(i - 1u, NLON - 1u, i == 0u);
  let kn = k + NLON; let ks = k - NLON; // ks only used when j > 0
  let bu = oU + l * N; let bv = oV + l * NV; let bt = oT + l * N; let bp = gP + l * N; let bk = gK + l * N; let bz = gZ + l * NV; let bw = gW + l * N;
  let ce = C[cE + j]; let cn = C[cE + j + 1u]; let cc = C[cC + j]; let icj = 1.0 / cc;
  let rx = 1.0 / (RE * cc * DLAM); let ry = 1.0 / (RE * DPHI); let rd = 1.0 / (RE * cc);
  let uw = S[bu + k]; let ue = S[bu + ip]; let vk = S[bv + k]; let vnn = S[bv + kn];
  let bhu = hU + l * N; let bhv = hV + l * NV; let hc = H[hC + x];
  let vb = 0.25 * ((S[bv + im] * H[bhv + im] + vk * H[bhv + k]) * ce + (S[bv + im + NLON] * H[bhv + im + NLON] + vnn * H[bhv + kn]) * cn) * icj; // the flow through the open faces is what turns
  var du = 0.5 * (G[bz + k] + G[bz + kn]) * vb - (G[bp + k] - G[bp + im] + G[bk + k] - G[bk + im]) * rx;
  var dv = 0.0;
  if (j > 0u) {
    let ub = 0.25 * (uw * H[bhu + k] + ue * H[bhu + ip] + S[bu + ks] * H[bhu + ks] + S[bu + ip - NLON] * H[bhu + ip - NLON]);
    dv = -0.5 * (G[bz + k] + G[bz + ip]) * ub - (G[bp + k] - G[bp + ks] + G[bk + k] - G[bk + ks]) * ry;
  }
  let ueh = ue * H[bhu + ip]; let uwh = uw * H[bhu + k]; // mass fluxes through the open part of each face
  let vs = vk * ce * H[bhv + k]; let vn = vnn * cn * H[bhv + kn]; let t = S[bt + k];
  let fx = ueh * 0.5 * (t + S[bt + ip]) - uwh * 0.5 * (t + S[bt + im]);
  var fy = 0.0;
  if (j < NLAT - 1u) { fy += vn * 0.5 * (t + S[bt + kn]); }
  if (j > 0u) { fy -= vs * 0.5 * (t + S[bt + ks]); }
  var dth = -(fx / DLAM + fy / DPHI) * rd;
  // vertical advection: potential temperature in flux form, momentum upwind
  let wl = G[bw + k];
  if (l == NB) { dth += wl * t; }
  else {
    dth += wl * (C[cLo + l] * S[bt + N + k] + C[cHi + l] * t);
    let dd = 0.5 * (wl + G[bw + im]);
    if (dd > 0.0) { du += dd * (S[bu + N + k] - uw); }
    if (j > 0u) { let de = 0.5 * (wl + G[bw + ks]); if (de > 0.0) { dv += de * (S[bv + NV + k] - vk); } }
  }
  if (l > 0u) {
    let wa = G[bw - N + k];
    dth -= wa * (C[cLo + l - 1u] * t + C[cHi + l - 1u] * S[bt - N + k]);
    let dd = 0.5 * (wa + G[bw - N + im]);
    if (!(dd > 0.0)) { du += dd * (uw - S[bu - N + k]); }
    if (j > 0u) { let de = 0.5 * (wa + G[bw - N + ks]); if (!(de > 0.0)) { dv += de * (vk - S[bv - NV + k]); } }
  }
  du += lapC(bu, j, k, ip, im);
  dth = dth / hc + lapC(bt, j, k, ip, im);
  if (j > 0u) {
    let dx = C[cDxE + j]; let c = vk;
    dv += NU / (dx * dx) * (S[bv + ip] - 2.0 * c + S[bv + im]) + NU / (ce * DY * DY) * (cc * (vnn - c) - C[cC + j - 1u] * (c - S[bv + ks]));
  }
  R[oU + x] = du; R[oV + l * NV + k] = dv; R[oT + x] = dth;
  if (l == NB) { R[oE + k] = -wl / f32(NL); }
  // moisture, upwind
  if (!CLASSIC || l == NB) {
    let m = select(l, 0u, CLASSIC); let bq = oQ + m * N; let qc = S[bq + k];
    let qx = ueh * select(S[bq + ip], qc, ue > 0.0) - uwh * select(qc, S[bq + im], uw > 0.0);
    var qy = 0.0;
    if (j < NLAT - 1u) { qy += vn * select(S[bq + kn], qc, vn > 0.0); }
    if (j > 0u) { qy -= vs * select(qc, S[bq + ks], vs > 0.0); }
    var s = -(qx / DLAM + qy / DPHI) * rd;
    if (CLASSIC) { let d0 = G[bw - N + k]; s += wl * qc - max(d0, 0.0) * qc; }
    else {
      if (l < NB && wl > 0.0) { s += wl * S[bq + N + k]; } else { s += wl * qc; }
      if (l > 0u) { let wa = G[bw - N + k]; s -= wa * select(S[bq - N + k], qc, wa > 0.0); }
    }
    R[bq + k] = s / hc + lapC(bq, j, k, ip, im);
  }
}`;
    const FILT = HEAD + `
@group(0) @binding(0) var<storage, read> X: array<f32>;
@group(0) @binding(1) var<storage, read_write> Y: array<f32>;
@group(0) @binding(2) var<storage, read> C: array<f32>;
@group(0) @binding(3) var<storage, read> KN: array<f32>;
struct Range { off: u32, cnt: u32, p0: u32, p1: u32 };
@group(0) @binding(4) var<uniform> RG: Range;
@compute @workgroup_size(${WS}) fn filt(@builtin(global_invocation_id) g: vec3<u32>) {
  let x0 = gidx(g); if (x0 >= RG.cnt) { return; }
  let x = x0 + RG.off;
  var e = x; var kb = kC; var fb = cFC;
  if (x >= oV && x < oT) { e = (x - oV) % NV; kb = kE; fb = cFE; }
  else if (x >= oT) { e = (x - oT) % N; } else { e = x % N; }
  let j = e / NLON; let i = e % NLON;
  if (C[fb + j] == 0.0) { Y[x] = X[x]; return; }
  let row = x - i; let kr = kb + j * NLON; var s = 0.0;
  for (var m = 0u; m < NLON; m++) { s += KN[kr + select(i - m, m - i, m > i)] * X[row + m]; }
  Y[x] = s;
}`;
    const UPD = HEAD + `
struct Coef { a: f32, b: f32, c: f32, pad: f32 };
@group(0) @binding(0) var<storage, read_write> S: array<f32>;
@group(0) @binding(1) var<storage, read> TA: array<f32>;
@group(0) @binding(2) var<storage, read> TB: array<f32>;
@group(0) @binding(3) var<storage, read> TC: array<f32>;
@group(0) @binding(4) var<uniform> K: Coef;
@compute @workgroup_size(${WS}) fn upd(@builtin(global_invocation_id) g: vec3<u32>) {
  let x = gidx(g); if (x >= NS) { return; }
  var s = S[x] + K.a * TA[x] + K.b * TB[x] + K.c * TC[x];
  if (x >= oV && x < oT) { let j = ((x - oV) % NV) / NLON; if (j == 0u || j == NLAT) { s = 0.0; } }
  if (x >= oQ) { s = max(s, 0.0); }
  S[x] = s;
}`;

    // ---- column physics and drag: a line-by-line port of physics() in gcm.js ---------------------
    const BAND = PHYS_ON && !!(gcm.gpu.rad && gcm.gpu.rad.on), RDN = 2 * NL + 4;
    const SFN = ['Tl', 'Wsoil', 'Ts', 'precip', 'evap', 'cloud', 'taux', 'tauy', 'netSfc', 'asrF', 'olrF', 'TaC', 'Td', 'snow'], NSF = SFN.length + 1; // + dE
    const FXN = ['geo', 'elev', 'dzdx', 'dzdy', 'sol2', 'E', 'albL', 'rAv', 'rAn', 'rMu'];
    const PN = Object.keys(gcm.gpu.physParams());
    const PRE = PN.map((k, i) => `let ${k} = PP[${i}];`).join(' ');
    const QB = d.CLASSIC ? 0 : NB;
    const PHYS = HEAD + `
const fTl: u32 = 0u; const fW: u32 = ${n}u; const fTs: u32 = ${2 * n}u; const fP: u32 = ${3 * n}u; const fEv: u32 = ${4 * n}u; const fCl: u32 = ${5 * n}u;
const fTx: u32 = ${6 * n}u; const fTy: u32 = ${7 * n}u; const fNet: u32 = ${8 * n}u; const fAsr: u32 = ${9 * n}u; const fOlr: u32 = ${10 * n}u; const fTa: u32 = ${11 * n}u; const fTd: u32 = ${12 * n}u; const fSn: u32 = ${13 * n}u; const fdE: u32 = ${14 * n}u;
const sGeo: u32 = 0u; const sElev: u32 = ${n}u; const sDzdx: u32 = ${2 * n}u; const sDzdy: u32 = ${3 * n}u; const sSol: u32 = ${4 * n}u; const sE: u32 = ${5 * n}u; const sAlb: u32 = ${6 * n}u;
const oQB: u32 = ${oQ + QB * n}u;
@group(0) @binding(0) var<storage, read_write> S: array<f32>;
@group(0) @binding(1) var<storage, read> G: array<f32>;
@group(0) @binding(2) var<storage, read> C: array<f32>;
@group(0) @binding(3) var<storage, read_write> SF: array<f32>;
@group(0) @binding(4) var<storage, read> ST: array<f32>;
@group(0) @binding(5) var<storage, read> PP: array<f32>;
${BAND ? `@group(0) @binding(6) var<storage, read> RD: array<f32>;
const rSw: u32 = ${2 * NL * n}u; const rL0: u32 = ${(2 * NL + 1) * n}u; const rKl: u32 = ${(2 * NL + 2) * n}u; const rTs: u32 = ${(2 * NL + 3) * n}u;` : ''}
fn satTop(sg: f32) -> f32 { let s0 = PP[${PN.indexOf("stratRH")}]; return s0 + (1.0 - s0) * clamp((sg - 0.1) / 0.2, 0.0, 1.0); }
fn satIce(T: f32) -> f32 { if (T >= 273.16 || PP[${PN.indexOf("iceSat")}] <= 0.0) { return 1.0; } return 1.0 - min(1.0, (273.16 - T) / 20.0) * (1.0 - exp(-0.0098 * (273.16 - T))); }
fn qsat(T: f32, p: f32) -> f32 {
  if (T <= 50.0) { return 0.0; }
  let es = 610.78 * exp(min(17.27 * (T - 273.15) / (T - 35.85), 80.0));
  return min(0.3, ${fl(d.EPS)} * es / max(p - ${fl(1 - d.EPS)} * es, 1.0));
}
@compute @workgroup_size(${WS}) fn phys(@builtin(global_invocation_id) g: vec3<u32>) {
  let k = gidx(g); if (k >= N) { return; }
  ${PRE}
  let j = k / NLON; let i = k % NLON; let o = j * NLON; let ip = o + select(i + 1u, 0u, i + 1u == NLON);
  let hw = C[cHW + j]; let Aeff = Abase + (B - Blocal) * (hw * tN + (1.0 - hw) * tS);
  let bT1 = oT + NB * N;
  var t1 = S[bT1 + k]; var t0 = S[oT + k]; var qq = S[oQB + k]; var pr = 0.0;
  let Ssol = ST[sSol + k]; let zs = ST[sElev + k];
  let Tk1 = t1 * PI1; let ta = Tk1 + sfcLapse * t1 * (1.0 - PI1) - 273.15 - lapse * zs;
  let bU = oU + NB * N; let bV = oV + NB * NV;
  let uc = 0.5 * (S[bU + k] + S[bU + ip]) * wF; let vc = 0.5 * (S[bV + k] + S[bV + k + NLON]) * wF;
  let ws = sqrt(uc * uc + vc * vc + gust * gust);
  let ch = chFac * ws; let land = ST[sGeo + k] == 1.0; let sf = 1.0 - swAtm;
  let tr = max(ta + 273.15, 1.0) / 193.15;
  let olr = max(Aeff + Blocal * ta, olrCold * tr * tr * tr * tr);
  ${BAND ? 'let kl = RD[rKl + k]; let lw = RD[rL0 + k] + kl * ta; let swS = RD[rSw + k] * Ssol;' : 'let kl = lwK; let lw = lw0 * min(1.0, olr / 100.0);'} let gf = geoFlux;
  var ts = 0.0; var alb = 0.0; var ev = 0.0; var fl = 0.0; var iceF = 0.0; var swN = 0.0; var fsn = 0.0;
  let lwc = kl + ch * CP; let ao = C[cAlb + j];
  let Ek = ST[sE + k] + SF[fdE + k]; // mixed-layer heat: the chunk's starting value plus what this chunk has added so far
  if (land) {
    ts = SF[fTl + k];
    let fs = SF[fSn + k] / (SF[fSn + k] + snowRamp); fsn = fs; let a0 = min(ao + ST[sAlb + k], albIce);
    let fd = min(1.0, SF[fSn + k] / snowDeep); alb = a0 + (albIce + (albSheet - albIce) * fd - a0) * fs * (snowAlb + (1.0 - snowAlb) * fd);
    let beta = min(1.0, SF[fW + k] / (0.75 * soilMax)) * (1.0 - fs) + fs; let gd = landK * (ts - SF[fTd + k]);
    let qs0 = qsat(ts + 273.15, PS); ev = ch * beta * max(0.0, qs0 - max(qq / qSR, 0.5 * blRH * qs0));
    fl = lw + lwc * (ts - ta);
    ${BAND ? '' : 'let swS = sf * Ssol * (1.0 - alb);'}
    SF[fTl + k] = ts + dt / CT * (swS - fl - LV * ev - gd + gf); SF[fTd + k] += dt / CD * gd; swN = swS;
  } else if (Ek >= 0.0) {
    ts = Tf + Ek / Co; alb = ao;
    let qs0 = qsat(ts + 273.15, PS); ev = ch * max(0.0, qs0 - max(qq / qSR, blRH * qs0));
    fl = lw + lwc * (ts - ta);
    ${BAND ? '' : 'let swS = sf * Ssol * (1.0 - alb);'}
    SF[fdE + k] += dt * (swS - fl - LV * ev + gf); swN = swS;
  } else {
    let h = -Ek / LF; let f = min(1.0, h / iceRamp);
    iceF = f;
    alb = ao + (max(albIce, ao) - ao) * f;
    let kap = kIce / max(h, 0.05);
    ${BAND ? '' : 'let swS = sf * Ssol * (1.0 - alb);'}
    ts = min(0.0, (swS - lw + lwc * ta + kap * Tf) / (lwc + kap));
    fl = lw + lwc * (ts - ta);
    SF[fdE + k] += dt * (swS - fl + gf); swN = swS;
  }
  SF[fTs + k] = ts; SF[fTa + k] = ta;
  SF[fNet + k] = swN - fl - LV * ev;
  ${BAND ? '' : 'SF[fAsr + k] = Ssol * (1.0 - alb); SF[fOlr + k] = olr;'}
  let rad = 0.5 * (olr - swAtm * Ssol * (1.0 - alb));
  var qs = 1.0;
  if (CLASSIC) {
    var Tl1 = Tk1 + hc * (fl - 2.0 * radLow * rad); var Tu = t0 * PI0 - hc * 2.0 * (1.0 - radLow) * rad;
    qq += ev * dt / MASS;
    if (zs > 0.0) {
      let w = uc * ST[sDzdx + k] + vc * ST[sDzdy + k];
      if (w > 0.0) { let dq = qq * min(0.5, w * dt / Hq); qq -= dq; pr += dq; Tl1 += LV * dq / CP; }
    }
    let d0 = G[gW + k]; // divergence of the upper level
    if (d0 > 0.0) {
      let dq = d0 * qq * dt;
      pr += dq;
      Tu += ascentEff * LV * dq / CP; Tl1 += (1.0 - ascentEff) * LV * dq / CP;
    }
    t0 = Tu / PI0; t1 = Tl1 / PI1;
    let I = LV * qq / (CP * PIM) - (t0 - t1);
    if (I > 0.0) {
      let dq = min(0.5 * qq, rc * I * CP * PIM / (2.0 * LV));
      qq -= dq; pr += dq; t0 += LV * dq / (CP * PI0);
    }
    if (t0 < t1 + dthMin) { let dd = t1 + dthMin - t0; t0 += dd * PI1 / (PI0 + PI1); t1 -= dd * PI0 / (PI0 + PI1); }
    let T1k = t1 * PI1; let qs_ = qsat(T1k, 0.75 * PS);
    if (qq > qs_) {
      let dq = (qq - qs_) / (1.0 + LV * LV * qs_ / (CP * RV * T1k * T1k));
      qq -= dq; pr += dq; t1 += LV * dq / (CP * PI1);
    }
    S[oT + k] = t0 + efix / PI0; S[bT1 + k] = t1 + efix / PI1; S[oQB + k] = qq; qs = qs_;
  } else {
    var cT: array<f32, ${NL}>; var cQ: array<f32, ${NL}>; var cZ: array<f32, ${NL}>; var cD: array<f32, ${NL}>;
    for (var l = 0u; l < NL; l++) { cT[l] = S[oT + l * N + k] * C[cPI + l]; cQ[l] = S[oQ + l * N + k]; }
${BAND ? `    for (var l = 0u; l < NL; l++) { cT[l] += RD[l * N + k] * dt; }
    cT[NB] += hc * (ch * CP * (ts - ta) + kl * (ts - RD[rTs + k]));
` : `    let R = 2.0 * rad; let tst = tStrat * sqrt(sqrt(max(olr, 0.0) / 240.0));
    var H = 0.0;
    for (var l = 0u; l < NL; l++) { if (cT[l] < tst) { let h = (tst - cT[l]) * rst; cT[l] += h; H += h; } }
    for (var l = 0u; l < NL; l++) { cT[l] -= (hc * R + H) * (ra + rb * C[cSig + l]) / f32(NL); }
    cT[NB] += hc * fl;
`}    cQ[NB] += ev * dt / MASS;
    if (zs > 0.0) {
      let w = uc * ST[sDzdx + k] + vc * ST[sDzdy + k];
      if (w > 0.0) { let dq = cQ[NB] * min(0.5, w * dt / Hq); cQ[NB] -= dq; pr += dq; cT[NB] += LC * dq; }
    }
    let nb = i32(NB); let nsrc = i32(NSrc);
    for (var l = nb - 1; l >= 0; l--) { // boundary-layer mixing of moisture
      if (C[cSig + u32(l)] <= 0.7) { break; }
      let dd = kmix * (cQ[l + 1] - cQ[l]); cQ[l] += dd; cQ[l + 1] -= dd;
    }
    { // moist convection
      var hs = 0.0; var qsum = 0.0; var z = 0.0;
      cZ[NB] = 0.0;
      for (var l = nb - 1; l >= 0; l--) {
        let a = u32(l); let b = a + 1u;
        z += cT[b] / C[cPI + b] * (C[cPI + b] - C[cPIh + a]) + cT[a] / C[cPI + a] * (C[cPIh + a] - C[cPI + a]); cZ[a] = z;
      }
      for (var l = nb; l > nb - nsrc; l--) { hs += cT[l] + cZ[l] + LC * cQ[l]; qsum += cQ[l]; }
      hs /= f32(nsrc);
      var need = 0.0; var top = nb - nsrc + 1;
      for (var l = nb - nsrc; l >= 0; l--) {
        let T = cT[l]; let qsl = qsat(T, C[cSig + u32(l)] * PS); let Bu = hs - (T + cZ[l] + LC * qsl);
        if (Bu <= 0.0) { break; }
        let dT = 0.5 * rc * Bu / (1.0 + LC * LV * qsl / (RV * T * T));
        cD[l] = dT; need += dT; top = l;
      }
      if (need > 0.0 && qsum > 0.0) {
        let f = min(1.0, 0.5 * qsum * LC / need); let dq = f * need / LC;
        for (var l = nb - nsrc; l >= top; l--) { cT[l] += f * cD[l]; }
        for (var l = nb; l > nb - nsrc; l--) { cQ[l] -= dq * cQ[l] / qsum; }
        pr += dq;
        if (convDry > 0.0 && top < nb - nsrc + 1) { // sinking between the clouds dries each layer up to the cloud top
          let M = min(0.5, convDry * f32(nsrc) * dq / qsum); let det = min(M * rhCrit * satIce(cT[top]) * satTop(C[cSig + u32(top)]) * qsat(cT[top], C[cSig + u32(top)] * PS), 0.5 * dq);
          for (var l = nb - nsrc + 1; l > top; l--) { let fl = M * cQ[l - 1]; cQ[l] += fl; cQ[l - 1] -= fl; }
          cQ[top] += det; pr -= det; cT[top] -= LC * det;
        }
      }
    }
    for (var it = 0; it < 2; it++) { // minimum stratification, conserving enthalpy
      for (var l = nb - 1; l >= 0; l--) {
        let pa = C[cPI + u32(l)]; let pb = C[cPI + u32(l) + 1u];
        let dd = cT[l + 1] / pb + dmin * (pb - pa) - cT[l] / pa;
        if (dd > 0.0) { let w = dd / (pa + pb); cT[l] += w * pb * pa; cT[l + 1] -= w * pa * pb; }
      }
    }
    for (var l = nb - 1; l >= 0; l--) { // limit lower-tropospheric inversions
      if (C[cSig + u32(l)] <= 0.4) { break; }
      let pa = C[cPI + u32(l)]; let pb = C[cPI + u32(l) + 1u];
      let dd = cT[l] / pa - cT[l + 1] / pb - dmax * (pb - pa);
      if (dd > 0.0) { let w = rinv * dd / (pa + pb); cT[l] -= w * pb * pa; cT[l + 1] += w * pa * pb; }
    }
    let lq = u32(LQ);
    for (var l = 0u; l < NL; l++) { // large-scale condensation
      let T = cT[l]; let qsl = qsat(T, C[cSig + l] * PS);
      let qc = rhCrit * satIce(T) * satTop(C[cSig + l]) * qsl;
      if (cQ[l] > qc) { let dq = (cQ[l] - qc) / (1.0 + rhCrit * LC * LV * qsl / (RV * T * T)); cQ[l] -= dq; pr += dq; cT[l] += LC * dq; }
      if (l == lq) { qs = qsl; }
      S[oT + l * N + k] = (cT[l] + efix) / C[cPI + l]; S[oQ + l * N + k] = cQ[l];
    }
    qq = cQ[lq];
  }
  let Pk = pr * MASS / dt;
  if (land) {
    var sn = SF[fSn + k]; var tl = SF[fTl + k]; let evS = min(ev * fsn, sn / dt); let fall = select(0.0, dt * Pk, ta < 0.0);
    sn += fall - dt * evS; tl += LFW * (fall - dt * evS) / CT;
    let m = select(0.0, min(sn, CT * tl / LFW), tl > 0.0); sn -= m; tl -= m * LFW / CT;
    SF[fSn + k] = min(sn, snowMax); SF[fTl + k] = tl;
    SF[fW + k] = clamp(SF[fW + k] + dt * (Pk - ev + evS) - fall + m, 0.0, soilMax);
  }
  SF[fP + k] += pe * (Pk - SF[fP + k]); SF[fEv + k] += pe * (ev - SF[fEv + k]);
  let rh = select(0.0, min(1.0, qq / max(qs, 1.0e-30)), qs > 1.0e-30);
  ${BAND ? '//' : ''} SF[fCl + k] += 0.02 * (min(1.0, max(0.0, (rh - 0.6) / 0.4) * 0.6 + min(1.0, Pk * 86400.0 / 12.0) * 0.7) - SF[fCl + k]);
  let st = chFac * ws * (1.0 - iceF);
  SF[fTx + k] = st * uc; SF[fTy + k] = st * vc;
}`;
    const DRAG = HEAD + `
const sGeo: u32 = 0u; const sElev: u32 = ${n}u;
@group(0) @binding(0) var<storage, read_write> S: array<f32>;
@group(0) @binding(1) var<storage, read> C: array<f32>;
@group(0) @binding(2) var<storage, read> ST: array<f32>;
@group(0) @binding(3) var<storage, read> PP: array<f32>;
@group(0) @binding(4) var<storage, read> H: array<f32>;
@compute @workgroup_size(${WS}) fn drag(@builtin(global_invocation_id) g: vec3<u32>) {
  let x = gidx(g); if (x >= NL * N) { return; }
  ${PRE}
  let l = x / N; let k = x % N; let j = k / NLON; let iu = oU + x; let iv = oV + l * NV + k;
  var shape = 0.0;
  if (CLASSIC) { shape = select(0.0, 1.0, l == NB); } else { shape = max(0.0, (C[cSig + l] - dragTop) / (C[cSig + NB] - dragTop)) / dragFac; }
  var uu = S[iu]; var vv = S[iv];
  if (shape > 0.0) {
    var kd = 1.0 / (1.0 + dt * shape / tauDragOcean);
    if (ST[sGeo + k] == 1.0) { kd = 1.0 / (1.0 + dt * shape * (1.0 + ST[sElev + k] / 1500.0) / tauDragLand); }
    let ke = H[hU + x] * uu * uu + select(0.0, H[hV + l * NV + k] * vv * vv, j > 0u); // only the air moving through the open part of each face is slowed and heats
    S[oT + x] += 0.5 * ke * (1.0 - kd * kd) / (CP * C[cPI + l]);
    uu *= kd; if (j > 0u) { vv *= kd; }
  } else if (l == 0u && sponge < 1.0) { uu *= sponge; vv *= sponge; }
  S[iu] = clamp(uu, -windMax, windMax); S[iv] = clamp(vv, -windMax, windMax);
}`;
    // ---- banded radiation: a port of column() in rad.js and of the cloud diagnosis in radStep() in gcm.js ----
    let RADSH = '', bandPT = null;
    if (BAND) {
      const Rad = root.Rad, RC = root.RadCoef, rd = gcm.gpu.rad, NR = rd.nr, RS = NR / NL, NLW = RC.lw.length, NSW = RC.sw.length, L1 = NR + 1, aer = rd.aer;
      bandPT = Float32Array.from(Rad.planckTable(RC));
      const arr = (a) => `array<f32, ${a.length}> = array<f32, ${a.length}>(${Array.from(a, fl).join(', ')})`;
      const gray = (B) => B.gray.length ? B.gray.map((g) => `${fl(g[1])} * U[${g[0] * NR}u + l]`).join(' + ') : '0.0';
      const lwCode = RC.lw.map((B, b) => `  for (var l = 0u; l < NR; l++) { maj[l] = U[${B.gas * NR}u + l] * pow(prs[l], ${fl(B.n)}); base[l] = ${fl(B.c)} * cont[l] + pg[l] * (${gray(B)}); }\n` +
        B.k.map((k, i) => `  lwTerm(${b}u, ${fl(k)}, ${fl(B.w[i])});`).join('\n')).join('\n');
      const swCode = RC.sw.map((B, b) => `      for (var l = 0u; l < NR; l++) { maj[l] = U[${B.gas * NR}u + l] * pow(prs[l], ${fl(B.n)}); swLayer(l, ${b}u, ${gray(B)}, ${fl(B.ray)}, ps == 0u, ctot); }\n` +
        B.k.map((k, i) => `      swTerm(wp * Ssol * ${fl(rd.sfrac[b] * B.w[i])}, ${fl(k)}, ${b < 3 ? 'av' : 'an'}, mu);`).join('\n')).join('\n');
      const A = (nm, len) => `var<private> ${nm}: array<f32, ${len}>;`;
      RADSH = HEAD + `
const fTs: u32 = ${2 * n}u; const fP: u32 = ${3 * n}u; const fCl: u32 = ${5 * n}u; const fAsr: u32 = ${9 * n}u; const fOlr: u32 = ${10 * n}u; const fTa: u32 = ${11 * n}u;
const sSol: u32 = ${FXN.indexOf('sol2') * n}u; const sAv: u32 = ${FXN.indexOf('rAv') * n}u; const sAn: u32 = ${FXN.indexOf('rAn') * n}u; const sMu: u32 = ${FXN.indexOf('rMu') * n}u;
const rW: u32 = ${NL * n}u; const rSw: u32 = ${2 * NL * n}u; const rL0: u32 = ${(2 * NL + 1) * n}u; const rKl: u32 = ${(2 * NL + 2) * n}u; const rTs: u32 = ${(2 * NL + 3) * n}u;
const NR: u32 = ${NR}u; const RS: u32 = ${RS}u; const NLW: u32 = ${NLW}u; const L1: u32 = ${L1}u; const NT: f32 = ${fl(Rad.NT)}; const TT0: f32 = ${fl(Rad.T0)};
const SIG: f32 = 5.670374e-8; const DIFF: f32 = 1.66; const GRAV: f32 = ${fl(rd.G)}; const NGRAY: f32 = ${fl(RC.ngray)};
const O3: ${arr(rd.o3)}; const AERT: ${arr(aer ? aer.tau : new Float64Array(NR))};
const AERF: ${arr(Rad.SWLAM.map((w) => aer ? Math.pow(w / 0.55, -aer.ang) : 0))}; const AOM: f32 = ${fl(aer ? aer.om : 0)}; const AG: f32 = ${fl(aer ? aer.g : 0)}; const AERL: f32 = ${fl(aer && aer.lw ? aer.lw : 0)};
const LOM: ${arr(Rad.LIQ.om)}; const IOM: ${arr(Rad.ICE.om)};
const LEXT: f32 = ${fl(Rad.LIQ.ext)}; const IEXT: f32 = ${fl(Rad.ICE.ext)}; const LG: f32 = ${fl(Rad.LIQ.g)}; const IG: f32 = ${fl(Rad.ICE.g)}; const LLW: f32 = ${fl(Rad.LIQ.lw)}; const ILW: f32 = ${fl(Rad.ICE.lw)};
const CFPOW: f32 = ${fl(Rad.cfPow)};
@group(0) @binding(0) var<storage, read> S: array<f32>;
@group(0) @binding(1) var<storage, read> G: array<f32>;
@group(0) @binding(2) var<storage, read> C: array<f32>;
@group(0) @binding(3) var<storage, read_write> SF: array<f32>;
@group(0) @binding(4) var<storage, read> ST: array<f32>;
@group(0) @binding(5) var<storage, read> PP: array<f32>;
@group(0) @binding(6) var<storage, read_write> RD: array<f32>;
@group(0) @binding(7) var<storage, read> PT: array<f32>;
${A('U', 5 * NR)} ${A('prs', NR)} ${A('pg', NR)} ${A('cont', NR)} ${A('tcl', NR)} ${A('cf', NR)} ${A('lwp', NR)} ${A('iwp', NR)} ${A('maj', NR)} ${A('base', NR)}
${A('PF', (2 * NR + 2) * NLW)} ${A('tt', NR)} ${A('src', NR)} ${A('srd', NR)} ${A('lwUp', L1)} ${A('lwDn', L1)} ${A('swUp', L1)} ${A('swDn', L1)}
${A('sTau', NR)} ${A('sG', NR)} ${A('Rdir', NR)} ${A('Ttot', NR)} ${A('Rdif', NR)} ${A('Tdif', NR)} ${A('Tb', NR)} ${A('Rb', L1)} ${A('Rbd', L1)}
fn satTop(sg: f32) -> f32 { let s0 = PP[${PN.indexOf("stratRH")}]; return s0 + (1.0 - s0) * clamp((sg - 0.1) / 0.2, 0.0, 1.0); }
fn satIce(T: f32) -> f32 { if (T >= 273.16 || PP[${PN.indexOf("iceSat")}] <= 0.0) { return 1.0; } return 1.0 - min(1.0, (273.16 - T) / 20.0) * (1.0 - exp(-0.0098 * (273.16 - T))); }
fn qsat(T: f32, p: f32) -> f32 {
  if (T <= 50.0) { return 0.0; }
  let es = 610.78 * exp(min(17.27 * (T - 273.15) / (T - 35.85), 80.0));
  return min(0.3, ${fl(d.EPS)} * es / max(p - ${fl(1 - d.EPS)} * es, 1.0));
}
fn planck(T: f32, row: u32) { // band emission at temperature T into row of PF
  let x = clamp(T - TT0, 0.0, NT - 1.001); let i = u32(x); let f = x - f32(i); let e = SIG * T * T * T * T;
  for (var b = 0u; b < NLW; b++) { PF[row * NLW + b] = e * mix(PT[i * NLW + b], PT[(i + 1u) * NLW + b], f); }
}
fn lwTerm(b: u32, k: f32, w: f32) { // one k-term of a longwave band: rows 0..NR-1 of PF are layers, NR..2NL interfaces, 2NL+1 the surface
  for (var l = 0u; l < NR; l++) {
    let tau = DIFF * (k * maj[l] + base[l]) + tcl[l]; let t = exp(-tau); let f = tau / (tau + 0.278); let bl = PF[l * NLW + b];
    tt[l] = t; src[l] = (bl + f * (PF[(NR + l) * NLW + b] - bl)) * (1.0 - t); srd[l] = (bl + f * (PF[(NR + l + 1u) * NLW + b] - bl)) * (1.0 - t);
  }
  var f = PF[(2u * NR + 1u) * NLW + b]; lwUp[NR] += w * f;
  for (var l = i32(NR) - 1; l >= 0; l--) { f = f * tt[l] + src[l]; lwUp[l] += w * f; }
  f = 0.0;
  for (var l = 0u; l < NR; l++) { f = f * tt[l] + srd[l]; lwDn[l + 1u] += w * f; }
}
fn swLayer(l: u32, b: u32, s: f32, ray: f32, cloudy: bool, ctot: f32) { // grey absorption and the scatterers of one layer in one band
  var ext = ray * ${fl(rd.ray * rd.mw)} * PP_PS / f32(NR) / 1.0e5 * (9.81 / GRAV); var sc = ext; var sg = 0.0;
  if (cloudy && cf[l] > 0.0) {
    let e = pow(cf[l] / ctot, CFPOW); let tl = LEXT * lwp[l] * e; let ti = IEXT * iwp[l] * e;
    ext += tl + ti; sc += LOM[b] * tl + IOM[b] * ti; sg += LG * LOM[b] * tl + IG * IOM[b] * ti;
  }
  if (AERT[l] > 0.0) { let ta = AERT[l] * AERF[b]; ext += ta; sc += AOM * ta; sg += AG * AOM * ta; }
  base[l] = s + ext; sTau[l] = sc; sG[l] = sg / max(sc, 1.0e-30);
}
fn swTerm(Sk: f32, k: f32, alb: f32, mu: f32) { // one k-term of a shortwave band: delta-Eddington layers joined by the adding method
  for (var l = 0u; l < NR; l++) {
    var tau = k * maj[l] + base[l]; var om = sTau[l] / tau; var gg = sG[l];
    let f = gg * gg; tau *= 1.0 - om * f; om = min((1.0 - f) * om / (1.0 - om * f), 0.999999); gg = (gg - f) / (1.0 - f);
    let lam = sqrt(3.0 * (1.0 - om) * (1.0 - om * gg)); let u = 1.5 * (1.0 - om * gg) / lam;
    var d = 1.0 - lam * lam * mu * mu; if (abs(d) < 1.0e-4) { d = 1.0e-4; }
    let al = 0.75 * om * mu * (1.0 + gg * (1.0 - om)) / d; let ga = 0.5 * om * (1.0 + 3.0 * gg * (1.0 - om) * mu * mu) / d;
    let ep = exp(min(lam * tau, 40.0)); let em = 1.0 / ep; let Nn = (u + 1.0) * (u + 1.0) * ep - (u - 1.0) * (u - 1.0) * em;
    let rd = (u + 1.0) * (u - 1.0) * (ep - em) / Nn; let td = 4.0 * u / Nn; let tb = exp(-min(tau / mu, 60.0));
    Rdif[l] = rd; Tdif[l] = td; Tb[l] = tb;
    Rdir[l] = clamp((al - ga) * td * tb + (al + ga) * rd - (al - ga), 0.0, 1.0);
    Ttot[l] = min(1.0, max(tb, (al + ga) * td + (al - ga) * rd * tb - (al + ga - 1.0) * tb));
  }
  Rb[NR] = alb; Rbd[NR] = alb;
  for (var l = i32(NR) - 1; l >= 0; l--) {
    let den = 1.0 - Rdif[l] * Rbd[l + 1];
    Rb[l] = Rdir[l] + Tdif[l] * ((Ttot[l] - Tb[l]) * Rbd[l + 1] + Tb[l] * Rb[l + 1]) / den;
    Rbd[l] = Rdif[l] + Tdif[l] * Tdif[l] * Rbd[l + 1] / den;
  }
  var Td = 1.0; var Tt = 1.0; var Ra = 0.0;
  for (var l = 0u; l <= NR; l++) {
    let den = 1.0 - Ra * Rbd[l];
    swUp[l] += Sk * (Td * Rb[l] + (Tt - Td) * Rbd[l]) / den;
    swDn[l] += Sk * (Td + ((Tt - Td) + Td * Rb[l] * Ra) / den);
    if (l < NR) { let d2 = 1.0 - Ra * Rdif[l]; Tt = Td * Ttot[l] + ((Tt - Td) + Td * Rdir[l] * Ra) * Tdif[l] / d2; Ra = Rdif[l] + Tdif[l] * Tdif[l] * Ra / d2; Td *= Tb[l]; }
  }
}
var<private> PP_PS: f32;
@compute @workgroup_size(${WS}) fn rad(@builtin(global_invocation_id) g: vec3<u32>) {
  let k = gidx(g); if (k >= N) { return; }
  ${PRE}
  PP_PS = PS;
  let Ssol = ST[sSol + k]; let tsC = SF[fTs + k]; let ts = tsC + 273.15; let mu = ST[sMu + k]; let av = ST[sAv + k]; let an = ST[sAn + k];
  let conv = cldConv * min(1.0, SF[fP + k] * 86400.0 / 10.0);
  let dm = PS / f32(NR) / GRAV;
  for (var l = 0u; l < NL; l++) { RD[rW + l * N + k] += wRel * (G[gW + l * N + k] - RD[rW + l * N + k]); }
  var tot = 1.0; var Tprev = 0.0;
  let cLow = clamp(cldLow + cldStab * (S[oT + u32(cldLev) * N + k] - ts - cldLts), 0.05, cldMax);
  for (var l = 0u; l < NL; l++) {
    let sg = C[cSig + l]; let T0 = S[oT + l * N + k] * C[cPI + l]; let qs = qsat(T0, sg * PS); let qv = S[oQ + l * N + k]; let rh = select(0.0, qv / max(qs * satIce(T0) * satTop(sg), 1.0e-30), qs > 1.0e-30);
    var c = 0.0;
    if (sg > 0.12) {
      let x = 1.0 - sqrt(1.0 - clamp((rh - cldRH) / (1.0 - cldRH), 0.0, 1.0)); let la = select(l - 1u, 0u, l == 0u);
      let up = clamp(0.5 * (RD[rW + l * N + k] + RD[rW + la * N + k]) * wSc, 0.0, 1.0); let c0 = select(cldBack, cLow, sg > 0.75);
      c = x * (c0 + (cldMax - c0) * up); if (sg > 0.3 && sg < 0.92) { c = max(c, conv); }
    }
    var thin = 1.0;
    ${NR !== 8 ? `if (c > 0.0) { let c8 = c; c = 1.0 - pow(1.0 - c8, ${fl(8 / NR)}); thin = c8 / max(c, 1.0e-6); }` : ''}
    let w = select(0.0, min(cldCap, thin * cldWater * qs * dm * 1000.0), c > 0.0);
    // sublayers: temperature linear and humidity log-linear between level centres, keeping the level's mean humidity
    let lu = select(l - 1u, 0u, l == 0u); let ld = min(l + 1u, NL - 1u);
    let Tu = S[oT + lu * N + k] * C[cPI + lu]; let Td = S[oT + ld * N + k] * C[cPI + ld];
    let q0 = log(max(qv, 1.0e-7) * h2oScale); let qu = log(max(S[oQ + lu * N + k], 1.0e-7) * h2oScale); let qd = log(max(S[oQ + ld * N + k], 1.0e-7) * h2oScale);
    var qn = 0.0;
    for (var i = 0u; i < RS; i++) { let x = (f32(i) + 0.5) / f32(RS) - 0.5; qn += exp(q0 + (select(qd, qu, x < 0.0) - q0) * abs(x)); }
    qn = exp(q0) * f32(RS) / qn;
    for (var i = 0u; i < RS; i++) {
      let r = l * RS + i; let x = (f32(i) + 0.5) / f32(RS) - 0.5; let a = abs(x);
      let T = T0 + (select(Td, Tu, x < 0.0) - T0) * a; let q = exp(q0 + (select(qd, qu, x < 0.0) - q0) * a) * qn;
      let p = (f32(r) + 0.5) / f32(NR) * PS; let fi = clamp((263.0 - T) / 25.0, 0.0, 1.0);
      cf[r] = c; lwp[r] = w * (1.0 - fi); iwp[r] = w * fi * 0.5; tot *= 1.0 - c;
      prs[r] = p / 1.0e5; pg[r] = pow(prs[r], NGRAY);
      U[r] = q * dm; U[${NR}u + r] = co2v * ${fl(Rad.MW[1] * rd.mw)} * dm; U[${2 * NR}u + r] = ch4v * ${fl(Rad.MW[2] * rd.mw)} * dm; U[${3 * NR}u + r] = O3[r] * ${fl(Rad.MW[3] * rd.mw)} * dm; U[${4 * NR}u + r] = dm * ${fl(Rad.MW[4])};
      cont[r] = U[r] * (q * p / 622.0) * exp(1800.0 * (1.0 / T - 1.0 / 296.0));
      tcl[r] = select(0.0, -log(1.0 - c + c * exp(-(LLW * lwp[r] + ILW * iwp[r]))), c > 0.0) + DIFF * AERL * AERT[r];
      planck(T, r); planck(select(0.5 * (T + Tprev), T, r == 0u), NR + r); Tprev = T;
      lwUp[r] = 0.0; lwDn[r] = 0.0; swUp[r] = 0.0; swDn[r] = 0.0;
    }
  }
  lwUp[NR] = 0.0; lwDn[NR] = 0.0; swUp[NR] = 0.0; swDn[NR] = 0.0;
  let ctot = 1.0 - tot;
  planck(SF[fTa + k] + 273.15, 2u * NR); planck(ts, 2u * NR + 1u);
${lwCode}
  if (Ssol > 0.0 && mu > 0.0) {
    for (var ps = 0u; ps < 2u; ps++) {
      let wp = select(ctot, 1.0 - ctot, ps == 1u); if (wp < 1.0e-4) { continue; }
${swCode}
    }
  }
  for (var l = 0u; l < NL; l++) { let a = l * RS; let b = a + RS; RD[l * N + k] = ((swDn[a] - swUp[a] + lwDn[a] - lwUp[a]) - (swDn[b] - swUp[b] + lwDn[b] - lwUp[b])) * hk; }
  let kl = 4.0 * SIG * ts * ts * ts;
  RD[rSw + k] = select(0.0, (swDn[NR] - swUp[NR]) / Ssol, Ssol > 0.0);
  RD[rKl + k] = kl; RD[rTs + k] = tsC; RD[rL0 + k] = SIG * ts * ts * ts * ts - lwDn[NR] - kl * tsC;
  SF[fOlr + k] = lwUp[0]; SF[fAsr + k] = Ssol - swUp[0]; SF[fCl + k] = ctot;
}`;
    }
    const SU = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
    const buf = (len, usage) => device.createBuffer({ size: Math.ceil(len / 4) * 16, usage: usage || SU });
    const bH = buf(2 * NL * n + NL * nv), hA = new Float32Array(2 * NL * n + NL * nv);
    function uploadThick() { const t = gcm.gpu.thick; for (let l = 0; l < NL; l++) { hA.set(t.hC[l], l * n); hA.set(t.hU[l], NL * n + l * n); hA.set(t.hV[l], 2 * NL * n + l * nv); } device.queue.writeBuffer(bH, 0, hA); }
    uploadThick();
    const bS = buf(NS), bG = buf(NG), bR = buf(NS), bT = [buf(NS), buf(NS), buf(NS)], bC = buf(NC), bK = buf(KERN.length);
    const bRead = device.createBuffer({ size: Math.ceil(NS / 4) * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(bC, 0, C); device.queue.writeBuffer(bK, 0, KERN);
    const coefs = [[1, 0, 0], [1.5, -0.5, 0], [23 / 12, -16 / 12, 5 / 12]].map((c) => {
      const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(b, 0, new Float32Array([c[0] * gcm.dt, c[1] * gcm.dt, c[2] * gcm.dt, 0])); return b;
    });
    async function pipe(code, entry) {
      const module = device.createShaderModule({ code });
      const info = await module.getCompilationInfo();
      for (const m of info.messages) if (m.type === 'error') throw new Error(entry + ': ' + m.message + ' @' + m.lineNum + ':' + m.linePos);
      return device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: entry } });
    }
    const [pDiag, pVort, pTend, pFilt, pUpd, pPhys, pDrag] = await Promise.all([pipe(DIAG, 'diag'), pipe(DIAG, 'vort'), pipe(TEND, 'tend'), pipe(FILT, 'filt'), pipe(UPD, 'upd'),
      PHYS_ON ? pipe(PHYS, 'phys') : null, PHYS_ON ? pipe(DRAG, 'drag') : null]);
    const pRad = BAND ? await pipe(RADSH, 'rad') : null;
    const range = (off, cnt) => { const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, new Uint32Array([off, cnt, 0, 0])); return b; };
    const rAll = range(0, NS), rState = range(0, oQ), rTh = range(oT, NL * n);
    const bSF = buf(NSF * n), bST = buf(FXN.length * n), bPP = buf(PN.length);
    const bReadSF = device.createBuffer({ size: Math.ceil(NSF * n / 4) * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const bg = (p, bufs) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: bufs.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
    const gDiag = bg(pDiag, [bS, bG, bC, bH]), gVort = bg(pVort, [bS, bG, bC]), gTend = bg(pTend, [bS, bG, bC, bR, bH]);
    const gFiltT = bT.map((t) => bg(pFilt, [bR, t, bC, bK, rAll])), gFiltS = bg(pFilt, [bS, bR, bC, bK, rState]), gFiltTh = bg(pFilt, [bS, bR, bC, bK, rTh]);
    const bRD = BAND ? buf(RDN * n) : null, bPT = BAND ? buf(bandPT.length) : null; if (BAND) device.queue.writeBuffer(bPT, 0, bandPT);
    const gRad = BAND ? bg(pRad, [bS, bG, bC, bSF, bST, bPP, bRD, bPT]) : null; let radWait = 1e9; // steps since the last radiation call
    const gPhys = PHYS_ON ? bg(pPhys, BAND ? [bS, bG, bC, bSF, bST, bPP, bRD] : [bS, bG, bC, bSF, bST, bPP]) : null, gDrag = PHYS_ON ? bg(pDrag, [bS, bC, bST, bPP, bH]) : null;
    const gUpd = []; // [ring position][coefficient set]
    for (let r = 0; r < 3; r++) gUpd.push(coefs.map((cb) => bg(pUpd, [bS, bT[r], bT[(r + 2) % 3], bT[(r + 1) % 3], cb])));
    let nstep = 0;
    function run(enc, p, g, count) {
      const ps = enc.beginComputePass(); ps.setPipeline(p); ps.setBindGroup(0, g);
      const groups = Math.ceil(count / WS); ps.dispatchWorkgroups(Math.min(groups, 32768), Math.ceil(count / STRIDE)); ps.end();
    }
    function encodeStep(enc) {
      const r = nstep % 3;
      run(enc, pDiag, gDiag, n); run(enc, pVort, gVort, NL * nv); run(enc, pTend, gTend, NL * n);
      run(enc, pFilt, gFiltT[r], NS);
      run(enc, pUpd, gUpd[r][Math.min(nstep, 2)], NS);
      if (PHYS_ON) { run(enc, pPhys, gPhys, n); run(enc, pDrag, gDrag, NL * n); }
      if (nstep % 16 === 0) { run(enc, pFilt, gFiltS, oQ); enc.copyBufferToBuffer(bR, 0, bS, 0, oQ * 4); } // u, v, th, eta: the state itself is filtered every 16 steps
      else if (PHYS_ON) { run(enc, pFilt, gFiltTh, NL * n); enc.copyBufferToBuffer(bR, oT * 4, bS, oT * 4, NL * n * 4); } // the heating is filtered on the other steps
      nstep++;
    }
    function step(count) {
      while (count > 0) {
        const enc = device.createCommandEncoder(), m = Math.min(count, 16);
        for (let s = 0; s < m; s++) encodeStep(enc);
        device.queue.submit([enc.finish()]); count -= m;
      }
    }
    function upload() {
      const a = new Float32Array(NS), st = gcm.state;
      for (let l = 0; l < NL; l++) { a.set(st.u[l], oU + l * n); a.set(st.v[l], oV + l * nv); a.set(st.th[l], oT + l * n); }
      a.set(st.eta, oE);
      if (d.CLASSIC) a.set(st.q, oQ); else for (let l = 0; l < NL; l++) a.set(st.qL[l], oQ + l * n);
      device.queue.writeBuffer(bS, 0, a);
    }
    async function download() {
      const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(bS, 0, bRead, 0, NS * 4); device.queue.submit([enc.finish()]);
      await bRead.mapAsync(GPUMapMode.READ);
      const a = new Float32Array(bRead.getMappedRange().slice(0)); bRead.unmap(); return a;
    }
    // ---- full model: chunks of steps on the GPU, ocean / orbit / diagnostics in gcm.js in between ----
    const gp = gcm.gpu, sfA = new Float32Array(NSF * n), stA = new Float32Array(FXN.length * n), ppA = new Float32Array(PN.length);
    let rev = -1, rotRev = gcm.gpu.rot().rev;
    function uploadAll() {
      upload(); uploadThick();
      SFN.forEach((k, i) => sfA.set(gp.sfc[k], i * n)); sfA.fill(0, SFN.length * n);
      device.queue.writeBuffer(bSF, 0, sfA);
      FXN.forEach((k, i) => stA.set(gp.fixed[k], i * n));
      device.queue.writeBuffer(bST, 0, stA);
    }
    async function advance(nsteps) {
      const st = gcm.state;
      for (let done = 0; done < nsteps; done += CHUNK) {
        gp.pre(CHUNK);
        { const r = gp.rot(); if (r.rev !== rotRev) { rotRev = r.rev; C.set(d.fe, cF); C[cOm] = r.om2; device.queue.writeBuffer(bC, 0, C); } } // the spin changed: new Coriolis parameter
        const doRad = BAND && radWait >= gp.rad.every; if (doRad) { gp.rad.pre(); radWait = 0; } radWait += CHUNK;
        if (gp.rev() !== rev) { uploadAll(); rev = gp.rev(); }
        else { for (let i = 4; i < FXN.length; i++) stA.set(gp.fixed[FXN[i]], i * n); device.queue.writeBuffer(bST, 4 * n * 4, stA, 4 * n, (FXN.length - 4) * n); }
        const pp = gp.physParams(); PN.forEach((k, i) => { ppA[i] = pp[k]; });
        device.queue.writeBuffer(bPP, 0, ppA);
        const enc = device.createCommandEncoder();
        enc.clearBuffer(bSF, SFN.length * n * 4, n * 4);
        if (doRad) run(enc, pRad, gRad, n);
        for (let s = 0; s < CHUNK; s++) encodeStep(enc);
        enc.copyBufferToBuffer(bS, 0, bRead, 0, NS * 4); enc.copyBufferToBuffer(bSF, 0, bReadSF, 0, NSF * n * 4);
        device.queue.submit([enc.finish()]);
        await Promise.all([bRead.mapAsync(GPUMapMode.READ), bReadSF.mapAsync(GPUMapMode.READ)]);
        const a = new Float32Array(bRead.getMappedRange()), b = new Float32Array(bReadSF.getMappedRange());
        for (let l = 0; l < NL; l++) {
          st.u[l].set(a.subarray(oU + l * n, oU + (l + 1) * n)); st.v[l].set(a.subarray(oV + l * nv, oV + (l + 1) * nv)); st.th[l].set(a.subarray(oT + l * n, oT + (l + 1) * n));
          if (!d.CLASSIC) st.qL[l].set(a.subarray(oQ + l * n, oQ + (l + 1) * n));
        }
        st.eta.set(a.subarray(oE, oE + n)); if (d.CLASSIC) st.q.set(a.subarray(oQ, oQ + n));
        SFN.forEach((k, i) => gp.sfc[k].set(b.subarray(i * n, (i + 1) * n)));
        const dE = b.slice(SFN.length * n, NSF * n);
        bRead.unmap(); bReadSF.unmap();
        gp.post(CHUNK, dE);
      }
    }
    // test hook: one radiation call on the CPU model's present state (with its smoothed vertical motion), read back
    async function radDiag() {
      gp.rad.pre(); uploadAll(); rev = gp.rev();
      const pp = gp.physParams(); PN.forEach((k, i) => { ppA[i] = pp[k]; }); device.queue.writeBuffer(bPP, 0, ppA);
      const w = new Float32Array(NL * n); gp.rad.cpu.wBar.forEach((a, l) => w.set(a, l * n));
      device.queue.writeBuffer(bRD, NL * n * 4, w); device.queue.writeBuffer(bG, gW * 4, w);
      const rb = device.createBuffer({ size: RDN * n * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const enc = device.createCommandEncoder(); run(enc, pRad, gRad, n);
      enc.copyBufferToBuffer(bRD, 0, rb, 0, RDN * n * 4); enc.copyBufferToBuffer(bSF, 0, bReadSF, 0, NSF * n * 4); device.queue.submit([enc.finish()]);
      await Promise.all([rb.mapAsync(GPUMapMode.READ), bReadSF.mapAsync(GPUMapMode.READ)]);
      const out = { rd: new Float32Array(rb.getMappedRange().slice(0)), sf: new Float32Array(bReadSF.getMappedRange().slice(0)) };
      rb.unmap(); bReadSF.unmap(); rb.destroy(); radWait = 1e9; return out;
    }
    if (!PHYS_ON) upload();
    const destroy = () => { for (const b of [bH, bS, bG, bR, ...bT, bC, bK, bRead, bSF, bST, bPP, bReadSF, ...(BAND ? [bRD, bPT] : []), rAll, rState, rTh, ...coefs]) b.destroy(); };
    return { step, upload, download, advance, destroy, radDiag: BAND ? radDiag : null, band: BAND, chunk: CHUNK, done: () => device.queue.onSubmittedWorkDone(), layout: { oU, oV, oT, oE, oQ, NS, n, nv, NL, NQ } };
  }
  root.GPUDyn = { createGPUDyn };
})(typeof self !== 'undefined' ? self : this);
