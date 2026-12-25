// WebGPU port of the dynamical core in gcm.js (tendencies + polar filter + Adams-Bashforth step),
// in 32-bit floats. Experimental: physics, ocean and ice still live in gcm.js on the CPU.
(function (root) {
  const WS = 64, STRIDE = 32768 * WS;
  const fl = (x) => { const s = Number(x).toExponential(9); return s.indexOf('e') < 0 ? s + 'e0' : s; };

  async function createGPUDyn(gcm, device) {
    const d = gcm.dyn, { NL, NQ, nlat, nlon } = d, NB = NL - 1, n = nlat * nlon, nv = (nlat + 1) * nlon;
    const oU = 0, oV = NL * n, oT = oV + NL * nv, oE = oT + NL * n, oQ = oE + n, NS = oQ + NQ * n;
    const gP = 0, gK = NL * n, gW = 2 * NL * n, gZ = 3 * NL * n, NG = gZ + NL * nv;
    // constants: per-row geometry, per-level Exner weights, filter flags
    const cC = 0, cE = cC + nlat, cF = cE + nlat + 1, cDx = cF + nlat + 1, cDxE = cDx + nlat, cPI = cDxE + nlat + 1, cPIh = cPI + NL, cLo = cPIh + NL, cHi = cLo + NL,
      cFC = cHi + NL, cFE = cFC + nlat, NC = cFE + nlat + 1;
    const C = new Float32Array(NC);
    C.set(d.cosc, cC); C.set(d.cose, cE); C.set(d.fe, cF); C.set(d.dxe, cDx); C.set(d.dxeE, cDxE); C.set(d.PI, cPI); C.set(d.PIh, cPIh); C.set(d.wLo, cLo); C.set(d.wHi, cHi);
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
const cPI: u32 = ${cPI}u; const cPIh: u32 = ${cPIh}u; const cLo: u32 = ${cLo}u; const cHi: u32 = ${cHi}u; const cFC: u32 = ${cFC}u; const cFE: u32 = ${cFE}u;
const kC: u32 = ${kC}u; const kE: u32 = ${kE}u;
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
@compute @workgroup_size(${WS}) fn diag(@builtin(global_invocation_id) g: vec3<u32>) {
  let k = gidx(g); if (k >= N) { return; }
  let j = k / NLON; let i = k % NLON; let o = j * NLON; let ip = o + select(i + 1u, 0u, i + 1u == NLON);
  let ce = C[cE + j]; let cn = C[cE + j + 1u]; let cc = C[cC + j]; let ic = 0.25 / cc; let rd = 1.0 / (RE * cc);
  var w = 0.0;
  for (var l = 0u; l < NL; l++) {
    let a = S[oU + l * N + k]; let b = S[oU + l * N + ip]; let c = S[oV + l * NV + k]; let d = S[oV + l * NV + k + NLON];
    G[gK + l * N + k] = 0.25 * (a * a + b * b) + ic * (c * c * ce + d * d * cn);
    w += ((b - a) / DLAM + (d * cn - c * ce) / DPHI) * rd;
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
    G[gZ + x] = select(-OMEGA2 - s * CAPF, OMEGA2 + s * CAPFN, j == NLAT);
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
  let vb = 0.25 * ((S[bv + im] + vk) * ce + (S[bv + im + NLON] + vnn) * cn) * icj;
  var du = 0.5 * (G[bz + k] + G[bz + kn]) * vb - (G[bp + k] - G[bp + im] + G[bk + k] - G[bk + im]) * rx;
  var dv = 0.0;
  if (j > 0u) {
    let ub = 0.25 * (uw + ue + S[bu + ks] + S[bu + ip - NLON]);
    dv = -0.5 * (G[bz + k] + G[bz + ip]) * ub - (G[bp + k] - G[bp + ks] + G[bk + k] - G[bk + ks]) * ry;
  }
  let vs = vk * ce; let vn = vnn * cn; let t = S[bt + k];
  let fx = ue * 0.5 * (t + S[bt + ip]) - uw * 0.5 * (t + S[bt + im]);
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
  dth += lapC(bt, j, k, ip, im);
  if (j > 0u) {
    let dx = C[cDxE + j]; let c = vk;
    dv += NU / (dx * dx) * (S[bv + ip] - 2.0 * c + S[bv + im]) + NU / (ce * DY * DY) * (cc * (vnn - c) - C[cC + j - 1u] * (c - S[bv + ks]));
  }
  R[oU + x] = du; R[oV + l * NV + k] = dv; R[oT + x] = dth;
  if (l == NB) { R[oE + k] = -wl / f32(NL); }
  // moisture, upwind
  if (!CLASSIC || l == NB) {
    let m = select(l, 0u, CLASSIC); let bq = oQ + m * N; let qc = S[bq + k];
    let qx = ue * select(S[bq + ip], qc, ue > 0.0) - uw * select(qc, S[bq + im], uw > 0.0);
    var qy = 0.0;
    if (j < NLAT - 1u) { qy += vn * select(S[bq + kn], qc, vn > 0.0); }
    if (j > 0u) { qy -= vs * select(qc, S[bq + ks], vs > 0.0); }
    var s = -(qx / DLAM + qy / DPHI) * rd;
    if (CLASSIC) { let d0 = G[bw - N + k]; s += wl * qc - max(d0, 0.0) * qc; }
    else {
      if (l < NB && wl > 0.0) { s += wl * S[bq + N + k]; } else { s += wl * qc; }
      if (l > 0u) { let wa = G[bw - N + k]; s -= wa * select(S[bq - N + k], qc, wa > 0.0); }
    }
    R[bq + k] = s + lapC(bq, j, k, ip, im);
  }
}`;
    const FILT = HEAD + `
@group(0) @binding(0) var<storage, read> X: array<f32>;
@group(0) @binding(1) var<storage, read_write> Y: array<f32>;
@group(0) @binding(2) var<storage, read> C: array<f32>;
@group(0) @binding(3) var<storage, read> KN: array<f32>;
@compute @workgroup_size(${WS}) fn filt(@builtin(global_invocation_id) g: vec3<u32>) {
  let x = gidx(g); if (x >= NS) { return; }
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
    const SU = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
    const buf = (len, usage) => device.createBuffer({ size: Math.ceil(len / 4) * 16, usage: usage || SU });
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
    const [pDiag, pVort, pTend, pFilt, pUpd] = await Promise.all([pipe(DIAG, 'diag'), pipe(DIAG, 'vort'), pipe(TEND, 'tend'), pipe(FILT, 'filt'), pipe(UPD, 'upd')]);
    const bg = (p, bufs) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: bufs.map((b, i) => ({ binding: i, resource: { buffer: b } })) });
    const gDiag = bg(pDiag, [bS, bG, bC]), gVort = bg(pVort, [bS, bG, bC]), gTend = bg(pTend, [bS, bG, bC, bR]);
    const gFiltT = bT.map((t) => bg(pFilt, [bR, t, bC, bK])), gFiltS = bg(pFilt, [bS, bR, bC, bK]);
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
      if (nstep % 16 === 0) { run(enc, pFilt, gFiltS, NS); enc.copyBufferToBuffer(bR, 0, bS, 0, oQ * 4); } // u, v, th, eta: the state itself is filtered every 16 steps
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
    upload();
    return { step, upload, download, done: () => device.queue.onSubmittedWorkDone(), layout: { oU, oV, oT, oE, oQ, NS, n, nv, NL, NQ } };
  }
  root.GPUDyn = { createGPUDyn };
})(typeof self !== 'undefined' ? self : this);
