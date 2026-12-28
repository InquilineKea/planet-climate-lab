/* Tile view: one grid cell and its eight neighbours as a small blocky landscape. The climate is still one value per
   cell: the relief inside a cell is the 1-degree Earth data where that exists plus generated detail, and the ground
   cover is scattered in the proportions the model holds for the cell. A picture of the cell, not a finer simulation. */
(function (root) {
  const S = 20, HS = 0.8 / 9000; // columns per cell side; view height per metre (a cell is 1 wide, so heights are stretched)
  const BIO = [[0, 0], [0, 0], [0, 0.3], [0.7, 0.2], [0.65, 0.3], [0.05, 0.8], [0, 0.05], [0.2, 0.65], [0.9, 0.1]]; // tree and grass share by vegetation zone, used when plant cover is not being grown
  const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
  const fbm = (x, y) => { let s = 0, a = 0.5, f = 1; for (let o = 0; o < 4; o++) { s += a * (1 - Math.abs(2 * vnoise(x * f, y * f) - 1)); a *= 0.5; f *= 2.1; } return s / 0.9375; }; // ridged: 0..1
  function create(view, api) {
    const box = document.createElement('div'); box.className = 'tile'; box.hidden = true;
    box.innerHTML = '<canvas></canvas><div class="tileHud"><b class="tileT"></b><span class="tileS"></span></div><div class="tileNote"></div><button class="tileW" title="Stand on the ground and walk: W A S D or the arrow keys move and turn, drag looks around, Shift runs">Walk</button><button class="tileX" title="Back to the planet (Esc)">Close</button>';
    view.appendChild(box);
    const cv = box.querySelector('canvas'), gl = cv.getContext('webgl', { antialias: true });
    const tT = box.querySelector('.tileT'), tS = box.querySelector('.tileS'), tN = box.querySelector('.tileNote');
    let K = -1, yaw = 0.6, pitch = 0.55, dist = 3.4, sig = '', nStat = 0, t0 = performance.now(), raf = 0, hm = new Float32Array(9 * S * S), walk = false, wx = 0, wz = 0, wyaw = 0, wpit = -0.12, wy = 0, tPrev = 0; const keys = {};
    if (!gl) return { open() { }, close() { }, update() { }, get isOpen() { return false; } };
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec3 p; attribute vec3 c; uniform mat4 m; varying vec3 vc; varying float vd; void main(){ gl_Position = m * vec4(p, 1.0); vc = c; vd = gl_Position.w; }'));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, 'precision mediump float; varying vec3 vc; varying float vd; uniform vec3 sky; uniform float lit; uniform vec2 fog; void main(){ float f = clamp((vd - fog.x) / fog.y, 0.0, 0.7); gl_FragColor = vec4(mix(vc * lit, sky, f), 1.0); }'));
    gl.linkProgram(pr);
    const aP = gl.getAttribLocation(pr, 'p'), aC = gl.getAttribLocation(pr, 'c'), uM = gl.getUniformLocation(pr, 'm'), uSky = gl.getUniformLocation(pr, 'sky'), uLit = gl.getUniformLocation(pr, 'lit'), uFog = gl.getUniformLocation(pr, 'fog');
    const bS = gl.createBuffer(), bD = gl.createBuffer();
    // a box: top and four sides, shaded by face
    function cube(v, x0, x1, y0, y1, z0, z1, r, g, b, under) {
      const q = (a, s) => { for (let i = 0; i < 6; i++) { const t = a[[0, 1, 2, 0, 2, 3][i]]; v.push(t[0], t[1], t[2], r * s, g * s, b * s); } };
      q([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], 1); if (under) q([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], 0.5);
      q([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0.8); q([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], 0.62);
      q([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], 0.72); q([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], 0.68);
    }
    const NLAT = () => api.nlat, NLON = () => api.nlon;
    const kAt = (j, i) => j < 0 || j >= NLAT() ? -1 : j * NLON() + ((i % NLON()) + NLON()) % NLON();
    // model fields between cell centres (bilinear), at fractional cell coordinates
    function bil(f, y, x) {
      const y0 = Math.floor(y - 0.5), x0 = Math.floor(x - 0.5), fy = y - 0.5 - y0, fx = x - 0.5 - x0;
      const g = (j, i) => f(kAt(Math.max(0, Math.min(NLAT() - 1, j)), i));
      return (g(y0, x0) * (1 - fx) + g(y0, x0 + 1) * fx) * (1 - fy) + (g(y0 + 1, x0) * (1 - fx) + g(y0 + 1, x0 + 1) * fx) * fy;
    }
    let relief = null, ED = null, MD = false, edE = null, edM = null, earthE = null, marsE = null;
    function prep() {
      const n = NLAT() * NLON(), e = api.elev(); relief = new Float32Array(n);
      for (let j = 0; j < NLAT(); j++) for (let i = 0; i < NLON(); i++) { let lo = 1e9, hi = -1e9; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const k = kAt(j + dj, i + di); if (k < 0) continue; lo = Math.min(lo, e[k]); hi = Math.max(hi, e[k]); } relief[j * NLON() + i] = hi - lo; }
      ED = api.earth() && root.EarthData ? root.EarthData : null;
      if (ED) { edE = earthE || (earthE = ED.elevation()); edM = edM || ED.decodeMask(ED.masks.modern); }
      const mb = api.mars ? api.mars() : 0; MD = !!mb; // Mars: measured elevation, all land
      if (MD) edE = marsE || (marsE = Float32Array.from(root.MarsData.elevation(), v => v + mb));
    }
    // height (m) and land or sea at fractional cell coordinates (y from the south, x from the west)
    function ground(y, x) {
      const e = api.elev(), g = api.geo(), R = bil(k => relief[k], y, x);
      let h, land;
      if (ED || MD) {
        const la = y / NLAT() * 180, lo = (((x / NLON()) % 1) + 1) % 1 * 360, j0 = Math.max(0, Math.min(178, Math.floor(la - 0.5))), i0 = Math.floor(lo - 0.5), fy = Math.max(0, Math.min(1, la - 0.5 - j0)), fx = lo - 0.5 - i0;
        const E = (j, i) => Math.max(0, edE[j * 360 + ((i % 360) + 360) % 360]);
        h = (E(j0, i0) * (1 - fx) + E(j0, i0 + 1) * fx) * (1 - fy) + (E(j0 + 1, i0) * (1 - fx) + E(j0 + 1, i0 + 1) * fx) * fy;
        if (MD) land = true; else {
          const M = ED.META, mj = Math.min(M.maskNlat - 1, Math.floor(la / 180 * M.maskNlat)), mi = Math.min(M.maskNlon - 1, Math.floor(lo / 360 * M.maskNlon));
          land = edM[mj * M.maskNlon + mi] === 1;
        }
      } else {
        h = bil(k => e[k], y, x);
        land = bil(k => g[k] === 1 ? 1 : 0, y, x) + 0.5 * (vnoise(x * 5 + 11, y * 5 + 7) - 0.5) > 0.5;
      }
      if (!land) return [0, false];
      const n = fbm(x * 3.1, y * 3.1), amp = 0.3 * R + 0.12 * h + 40;
      return [Math.max(3, h + amp * (n - 0.45) * (ED || MD ? 0.6 : 1)), true];
    }
    // one column of ground at res columns per cell: the cell's cover scattered by a per-column random number
    function column(v, d, k, y, x, res, X0, Z0, w, dim, trees) {
      const gx = Math.round(x * res), gy = Math.round(y * res) + (res === S ? 0 : 7919), r1 = hash(gx, gy), r2 = hash(gx + 977, gy + 131);
      const fsn = d.snow / (d.snow + 15), shares = d.tree != null ? [d.tree, d.grass] : BIO[d.biome] || [0, 0.3], cold = d.Ts < 4, fine = res !== S;
      let [h, land] = ground(y, x); if (land && fine) h = Math.max(3, h + (0.02 * relief[k] + 0.01 * h + 12) * (fbm(x * 9, y * 9) - 0.45));
      const hs = walk ? HS / WF : HS; let c, top = h * hs, tree = 0;
      if (!land) {
        if (d.land) c = [0.16, 0.36, 0.55]; // lake or bay inside a land cell
        else if (d.ice > 0 && r1 < Math.min(1, d.ice / 0.5)) { c = [0.9, 0.94, 0.97]; top = 0.004; }
        else { const tw = Math.max(0, Math.min(1, (d.Ts + 2) / 30)); c = [0.05 + 0.08 * tw, 0.2 + 0.25 * tw, 0.42 + 0.2 * tw]; }
      } else {
        const tc = d.Ts - 6.5e-3 * (h - d.elev); // colder up the slope
        if (MD) { const q = 0.75 + 0.5 * r2, rk = h > d.elev + 0.4 * relief[k] + 150; c = rk ? [0.42 * q, 0.25 * q, 0.19 * q] : [0.66 * q, 0.36 * q, 0.2 * q]; } // Mars: rust dust and darker rock (the model's leftover water snow is not drawn)
        else if (d.sheet > 1) { c = [0.86, 0.93, 0.98]; top += Math.min(0.08, d.sheet * hs * 0.3); }
        else if (r1 < fsn || (tc < -4 && h > d.elev + 250)) c = [0.95, 0.96, 0.98];
        else if (r2 < shares[0] * Math.max(0, Math.min(1, tc / 6))) { c = cold ? [0.1, 0.27, 0.16] : [0.12, 0.36, 0.13]; tree = 1; }
        else if (r2 < shares[0] + shares[1]) { const wv = Math.min(1, d.soil * 1.5); c = d.biome === 2 && d.tree == null ? [0.5, 0.47, 0.3] : [0.5 - 0.22 * wv, 0.55 - 0.02 * wv, 0.22]; } // tundra: dull steppe
        else if (h > d.elev + 0.5 * relief[k] + 200 || tc < 0) c = [0.45, 0.43, 0.41]; // bare rock
        else { const wv = Math.min(1, d.soil * 1.5); c = [0.76 - 0.3 * wv, 0.66 - 0.28 * wv, 0.44 - 0.2 * wv]; } // sand to dark soil
      }
      const sh = fine ? 0.9 + 0.2 * hash(gx + 31, gy + 57) : 1; // a little variation so fine ground is not flat colour
      cube(v, X0, X0 + w, -0.02, top, Z0, Z0 + w, c[0] * dim * sh, c[1] * dim * sh, c[2] * dim * sh);
      if (tree && (trees || hash(gx + 5, gy + 9) < 0.6)) {
        if (fine) { // tall enough to walk under
          const th = w * (cold ? 1.5 : 1.1) * (0.8 + 0.5 * r1), m = w * (cold ? 0.22 : 0.08), tr = w * 0.85;
          cube(v, X0 + w * 0.44, X0 + w * 0.56, top, top + tr, Z0 + w * 0.44, Z0 + w * 0.56, 0.3, 0.2, 0.1);
          cube(v, X0 + m, X0 + w - m, top + tr, top + tr + th, Z0 + m, Z0 + w - m, cold ? 0.07 : 0.1, cold ? 0.3 : 0.45, 0.12, true);
        } else {
          const th = (cold ? 0.03 : 0.022) * (0.7 + 0.6 * r1), m = w * (cold ? 0.3 : 0.18);
          cube(v, X0 + w * 0.42, X0 + w * 0.58, top, top + th * 0.4, Z0 + w * 0.42, Z0 + w * 0.58, 0.3 * dim, 0.2 * dim, 0.1 * dim);
          cube(v, X0 + m, X0 + w - m, top + th * 0.4, top + th, Z0 + m, Z0 + w - m, (cold ? 0.07 : 0.1) * dim, (cold ? 0.3 : 0.45) * dim, 0.12 * dim);
        }
      }
      return top;
    }
    // When walking, the PR columns around the walker on each side are redrawn FN times finer
    const WF = 6, FN = 8, PR = 5, PN = (2 * PR + 1) * FN, fh = new Float32Array(PN * PN); let pcx = 0, pcz = 0, patch = false;
    const colOf = (x, z) => [Math.max(0, Math.min(3 * S - 1, Math.floor((x + 1.5) * S))), Math.max(0, Math.min(3 * S - 1, Math.floor((1.5 - z) * S - 1e-9)))]; // column east, column north in the 3 x 3 block
    function build() {
      const j0 = Math.floor(K / NLON()), i0 = K % NLON(), v = []; hm.fill(0); patch = walk;
      if (walk) [pcx, pcz] = colOf(wx, wz);
      const cells = {}; const cellD = (tj, ti) => { const key = tj * 3 + ti; if (!(key in cells)) { const k = kAt(j0 + tj, i0 + ti), d = k < 0 ? null : api.cell(k); cells[key] = d ? [d, k] : null; } return cells[key]; };
      for (let cz = 0; cz < 3 * S; cz++) for (let cx = 0; cx < 3 * S; cx++) {
        const tj = Math.floor(cz / S) - 1, ti = Math.floor(cx / S) - 1, c = cellD(tj, ti); if (!c) continue;
        const X0 = cx / S - 1.5, Z0 = 1.5 - (cz + 1) / S, y = j0 - 1 + (cz + 0.5) / S, x = i0 - 1 + (cx + 0.5) / S;
        if (walk && Math.abs(cx - pcx) <= PR && Math.abs(cz - pcz) <= PR) {
          const w = 1 / S / FN;
          for (let fz = 0; fz < FN; fz++) for (let fx = 0; fx < FN; fx++)
            fh[((cz - pcz + PR) * FN + fz) * PN + (cx - pcx + PR) * FN + fx] = column(v, c[0], c[1], j0 - 1 + (cz + (fz + 0.5) / FN) / S, i0 - 1 + (cx + (fx + 0.5) / FN) / S, S * FN, X0 + fx * w, Z0 + (FN - 1 - fz) * w, w, 1, true);
          hm[cz * 3 * S + cx] = fh[((cz - pcz + PR) * FN + FN / 2) * PN + (cx - pcx + PR) * FN + FN / 2];
        } else hm[cz * 3 * S + cx] = column(v, c[0], c[1], y, x, S, X0, Z0, 1 / S, walk || !(tj || ti) ? 1 : 0.82, !(tj || ti));
      }
      nStat = v.length / 6; gl.bindBuffer(gl.ARRAY_BUFFER, bS); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    }
    // clouds, rain or snow and wind streaks: rebuilt every frame from the cells' current values
    function weather(t) {
      const j0 = Math.floor(K / NLON()), i0 = K % NLON(), v = [];
      for (let tj = -1; tj <= 1; tj++) for (let ti = -1; ti <= 1; ti++) {
        const k = kAt(j0 + tj, i0 + ti); if (k < 0) continue; const d = api.cell(k); if (!d) continue;
        const sp = Math.hypot(d.u, d.v), ux = d.u / (sp || 1), uz = -d.v / (sp || 1), wet = d.precip > 1, base = Math.max(0.42, d.elev * HS + 0.2);
        const nc = Math.round(d.cloud * 16);
        for (let c = 0; c < nc; c++) {
          const px = ((hash(k * 31 + c, 1) + t * 0.004 * sp * ux) % 1 + 1) % 1, pz = ((hash(k * 31 + c, 2) + t * 0.004 * sp * uz) % 1 + 1) % 1, s = 0.07 + 0.09 * hash(k + c, 3), y = base + 0.1 * hash(k + c, 4), g = wet ? 0.62 : 0.95;
          cube(v, ti - 0.5 + px - s, ti - 0.5 + px + s, y, y + 0.035, -(tj - 0.5) - pz - s * 0.7, -(tj - 0.5) - pz + s * 0.7, g, g, g + 0.03);
        }
        const snowing = d.Ta < 0, nr = Math.min(140, Math.round(d.precip * 9)), fall = snowing ? 0.12 : 0.9;
        for (let c = 0; c < nr; c++) {
          const px = ti - 0.5 + hash(k * 17 + c, 5), pz = -(tj - 0.5) - hash(k * 17 + c, 6), y = base - ((t * fall + hash(k + c, 7)) % 1) * base, l = snowing ? 0.006 : 0.03, w = snowing ? 0.006 : 0.0025;
          if (snowing) cube(v, px, px + w, y, y + l, pz, pz + w, 1, 1, 1); else cube(v, px, px + w, y, y + l, pz, pz + w, 0.55, 0.7, 0.95);
        }
        const nw = Math.min(14, Math.round(sp * 1.5));
        for (let c = 0; c < nw; c++) {
          const ph = (t * 0.03 * sp + hash(k * 13 + c, 8)) % 1, bx = ti - 0.5 + ((hash(k * 13 + c, 9) + ph * ux) % 1 + 1) % 1, bz = -(tj - 0.5) - ((hash(k * 13 + c, 10) + ph * uz) % 1 + 1) % 1, y = d.elev * HS + 0.06 + 0.08 * hash(k + c, 11), l = 0.05;
          const ax = Math.abs(ux) > Math.abs(uz);
          cube(v, bx, bx + (ax ? l : 0.004), y, y + 0.003, bz, bz + (ax ? 0.004 : l), 0.9, 0.95, 1);
        }
      }
      const d0 = walk && api.cell(K);
      if (d0 && d0.precip > 0.3) { // rain or snow close to the walker
        const sn = d0.Ta < 0, nr = Math.min(400, Math.round(d0.precip * 40)), R = 0.05, Hh = 0.03, fall = sn ? 0.5 : 4, l = sn ? 0.0003 : 0.0012, w = sn ? 0.0003 : 0.00012;
        for (let c = 0; c < nr; c++) {
          const px = wx + ((hash(c, 21) * 2 * R - wx) % (2 * R) + 2 * R) % (2 * R) - R, pz = wz + ((hash(c, 22) * 2 * R - wz) % (2 * R) + 2 * R) % (2 * R) - R, y = wy - 0.004 + Hh - ((t * fall + hash(c, 23)) % 1) * Hh;
          cube(v, px, px + w, y, y + l, pz, pz + w, sn ? 1 : 0.6, sn ? 1 : 0.74, 1);
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, bD); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); return v.length / 6;
    }
    function matrix() {
      const ya = walk ? -wyaw : yaw, pi = walk ? -wpit : pitch;
      const a = cv.width / cv.height, f = 1 / Math.tan(walk ? 0.55 : 0.4), n = walk ? 0.0006 : 0.05, fr = walk ? 9 : 30, cy = Math.cos(ya), sy = Math.sin(ya), cp = Math.cos(pi), sp = Math.sin(pi);
      const ex = walk ? wx : dist * sy * cp, ey = walk ? wy : dist * sp + 0.1, ez = walk ? wz : dist * cy * cp, zx = sy * cp, zy = sp, zz = cy * cp; // camera looks at (0, 0.1, 0)
      const xx = cy, xz = -sy, yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx; // x = up × z, y = z × x
      const V = [xx, yx, zx, 0, 0, yy, zy, 0, xz, yz, zz, 0, -(xx * ex + xz * ez), -(yx * ex + yy * ey + yz * ez), -(zx * ex + zy * ey + zz * ez), 1];
      const P = [f / a, 0, 0, 0, 0, f, 0, 0, 0, 0, (fr + n) / (n - fr), -1, 0, 0, 2 * fr * n / (n - fr), 0], M = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let q = 0; q < 4; q++) s += P[q * 4 + r] * V[c * 4 + q]; M[c * 4 + r] = s; }
      return M;
    }
    function topAt(x, z) {
      const [cx, cz] = colOf(x, z);
      if (patch && Math.abs(cx - pcx) <= PR && Math.abs(cz - pcz) <= PR) {
        const fx = Math.max(0, Math.min(PN - 1, Math.floor(((x + 1.5) * S - (pcx - PR)) * FN))), fz = Math.max(0, Math.min(PN - 1, Math.floor(((1.5 - z) * S - (pcz - PR)) * FN)));
        return fh[fz * PN + fx];
      }
      return hm[cz * 3 * S + cx];
    }
    const EYE = 0.003; // eye height above the ground: under the fine trees' crowns
    function step(dt) {
      const run = keys.shift ? 5 : 1, sp = 0.022 * run * dt, fw = (keys.w || keys.arrowup ? 1 : 0) - (keys.s || keys.arrowdown ? 1 : 0), st = (keys.d ? 1 : 0) - (keys.a ? 1 : 0);
      wyaw += ((keys.arrowright ? 1 : 0) - (keys.arrowleft ? 1 : 0)) * 1.6 * dt;
      wx += (Math.sin(wyaw) * fw + Math.cos(wyaw) * st) * sp; wz += (-Math.cos(wyaw) * fw + Math.sin(wyaw) * st) * sp;
      // crossing the edge of the middle cell: the next cell becomes the middle one
      const cross = (dj, di) => { const k = kAt(Math.floor(K / NLON()) + dj, K % NLON() + di); if (k < 0) return false; K = k; sig = ''; api.select(k); update(); return true; };
      if (wx > 0.5) { wx -= 1; cross(0, 1); } else if (wx < -0.5) { wx += 1; cross(0, -1); }
      if (wz < -0.5) { wz += 1; if (!cross(1, 0)) wz = -0.5; } else if (wz > 0.5) { wz -= 1; if (!cross(-1, 0)) wz = 0.5; }
      const [ccx, ccz] = colOf(wx, wz); if (Math.abs(ccx - pcx) > 2 || Math.abs(ccz - pcz) > 2) build(); // keep the fine ground under the walker
      const g = topAt(wx, wz) + EYE; wy += (g - wy) * Math.min(1, dt * 10);
    }
    function frame() {
      if (box.hidden) return; raf = requestAnimationFrame(frame);
      const now = performance.now(), dt = Math.min(0.1, (now - tPrev) / 1000); tPrev = now; if (walk) step(dt);
      const w = box.clientWidth, h = box.clientHeight; if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const d = api.cell(K); if (!d) return;
      const lit = d.light == null ? 1 : 0.3 + 0.7 * d.light, grey = Math.min(1, d.cloud * 1.2), sky = MD ? [0.8 * lit, 0.62 * lit, 0.45 * lit] : [(0.45 + 0.25 * grey) * lit, (0.66 + 0.06 * grey) * lit, (0.92 - 0.14 * grey) * lit];
      gl.viewport(0, 0, w, h); gl.clearColor(sky[0], sky[1], sky[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      gl.useProgram(pr); gl.uniformMatrix4fv(uM, false, matrix()); gl.uniform3fv(uSky, sky); gl.uniform1f(uLit, lit); gl.uniform2f(uFog, walk ? 0.15 : 3, walk ? 1.6 : 5);
      gl.enableVertexAttribArray(aP); gl.enableVertexAttribArray(aC);
      const draw = (b, n) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(aC, 3, gl.FLOAT, false, 24, 12); gl.drawArrays(gl.TRIANGLES, 0, n); };
      draw(bS, nStat); draw(bD, weather((performance.now() - t0) / 1000));
    }
    function update() {
      if (box.hidden) return; const d = api.cell(K); if (!d) return;
      // the ground is rebuilt only when what it shows has changed noticeably
      const s = [K, api.rev(), Math.round(d.snow / 5), Math.round((d.tree == null ? d.biome : d.tree * 20)), Math.round((d.grass || 0) * 20), Math.round(d.Ts / 2), Math.round(d.soil * 8), Math.round(d.ice * 4), Math.round((d.sheet || 0) / 100)].join();
      if (s !== sig) { sig = s; build(); }
      tT.textContent = d.name;
      tS.textContent = ` · ${d.land ? `land, ${Math.round(d.elev).toLocaleString()} m` : 'sea'} · ${d.Ta.toFixed(1)} °C · ${d.precip.toFixed(1)} mm/day ${d.Ta < 0 ? 'snow' : 'rain'} · cloud ${(100 * d.cloud).toFixed(0)}% · wind ${Math.hypot(d.u, d.v).toFixed(1)} m/s` + (d.land ? ` · ${d.cover}` : '');
      tN.textContent = `${d.areaTxt} tile with its eight neighbours, heights stretched about ${Math.round(HS * d.widthM / (walk ? WF : 1))}×. ` + (ED ? 'Relief: Earth data at 1° (coast at 0.5°) with generated detail on top. ' : 'Relief inside the cells is generated, not data. ') + 'Ground cover, cloud, rain and wind are this cell\'s single model values, scattered. ' + (walk ? 'Walking: W A S D or the arrow keys move and turn, drag looks around, Shift runs, Esc stops. The fine blocks near you are about ' + (d.widthM / S / FN / 1000).toFixed(1) + ' km across.' : 'Drag to turn, scroll to zoom, click a neighbour or use the arrow keys to move to it, Walk to stand on the ground.');
    }
    function open(k) { if (!(k >= 0)) return; K = k; prep(); sig = ''; box.hidden = false; update(); cancelAnimationFrame(raf); frame(); }
    function close() { box.hidden = true; cancelAnimationFrame(raf); setWalk(false); }
    const bW = box.querySelector('.tileW');
    function setWalk(on) { walk = on; bW.textContent = on ? 'Stop walking' : 'Walk'; for (const k in keys) keys[k] = false; if (on) { wx = wz = 0; wyaw = 0; wpit = -0.05; } if (!box.hidden) { build(); update(); } if (on) wy = topAt(0, 0) + EYE; }
    bW.onclick = () => { setWalk(!walk); bW.blur(); };
    function move(dj, di) { const k = kAt(Math.floor(K / NLON()) + dj, K % NLON() + di); if (k < 0) return; K = k; sig = ''; api.select(k); update(); }
    box.querySelector('.tileX').onclick = close;
    let drag = null;
    cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, m: 0 }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.m += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; if (walk) { wyaw -= dx * 0.005; wpit = Math.max(-1.3, Math.min(1.3, wpit + dy * 0.005)); return; } yaw -= dx * 0.008; pitch = Math.max(0.08, Math.min(1.5, pitch + dy * 0.006)); });
    cv.addEventListener('pointerup', (e) => {
      const d = drag; drag = null; if (!d || d.m > 5 || walk) return;
      // a click: where the line of sight meets the ground plane decides which neighbour to walk to
      const r = cv.getBoundingClientRect(), nx = (e.clientX - r.left) / r.width * 2 - 1, ny = 1 - (e.clientY - r.top) / r.height * 2, a = r.width / r.height, f = 1 / Math.tan(0.4);
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), zx = sy * cp, zy = sp, zz = cy * cp, xx = cy, xz = -sy, yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;
      const dx = nx * a / f * xx + ny / f * yx - zx, dy = ny / f * yy - zy, dz = nx * a / f * xz + ny / f * yz - zz, ey = dist * sp + 0.1;
      if (dy >= 0) return; const s = -(ey - 0.03) / dy, px = dist * sy * cp + s * dx, pz = dist * cy * cp + s * dz, ti = Math.round(px), tj = Math.round(-pz);
      if ((ti || tj) && Math.abs(ti) <= 1 && Math.abs(tj) <= 1) move(tj, ti);
    });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); if (walk) return; dist = Math.max(0.5, Math.min(6, dist * Math.exp(e.deltaY * 0.0012))); }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (box.hidden || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
      if (walk) { if (e.key === 'Escape') setWalk(false); else { const k = e.key.toLowerCase(); if (/^(w|a|s|d|shift|arrow\w+)$/.test(k)) { keys[k] = true; e.preventDefault(); } } return; }
      const m = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
      if (m) { e.preventDefault(); move(m[0], m[1]); } else if (e.key === 'Escape') close();
    });
    window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
    window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
    return { open, close, update, get isOpen() { return !box.hidden; }, get cell() { return K; }, get walking() { return walk; }, get pos() { return [wx, wz, wy, wyaw]; } };
  }
  root.TileView = { create };
})(typeof window !== 'undefined' ? window : globalThis);
