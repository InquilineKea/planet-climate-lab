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
    box.innerHTML = '<canvas></canvas><div class="tileHud"><b class="tileT"></b><span class="tileS"></span></div><div class="tileNote"></div><button class="tileX" title="Back to the planet (Esc)">Close</button>';
    view.appendChild(box);
    const cv = box.querySelector('canvas'), gl = cv.getContext('webgl', { antialias: true });
    const tT = box.querySelector('.tileT'), tS = box.querySelector('.tileS'), tN = box.querySelector('.tileNote');
    let K = -1, yaw = 0.6, pitch = 0.55, dist = 3.4, sig = '', nStat = 0, t0 = performance.now(), raf = 0, cols = null;
    if (!gl) return { open() { }, close() { }, update() { }, get isOpen() { return false; } };
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec3 p; attribute vec3 c; uniform mat4 m; varying vec3 vc; varying float vd; void main(){ gl_Position = m * vec4(p, 1.0); vc = c; vd = gl_Position.w; }'));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, 'precision mediump float; varying vec3 vc; varying float vd; uniform vec3 sky; uniform float lit; void main(){ float f = clamp((vd - 3.0) / 5.0, 0.0, 0.6); gl_FragColor = vec4(mix(vc * lit, sky, f), 1.0); }'));
    gl.linkProgram(pr);
    const aP = gl.getAttribLocation(pr, 'p'), aC = gl.getAttribLocation(pr, 'c'), uM = gl.getUniformLocation(pr, 'm'), uSky = gl.getUniformLocation(pr, 'sky'), uLit = gl.getUniformLocation(pr, 'lit');
    const bS = gl.createBuffer(), bD = gl.createBuffer();
    // a box: top and four sides, shaded by face
    function cube(v, x0, x1, y0, y1, z0, z1, r, g, b) {
      const q = (a, s) => { for (let i = 0; i < 6; i++) { const t = a[[0, 1, 2, 0, 2, 3][i]]; v.push(t[0], t[1], t[2], r * s, g * s, b * s); } };
      q([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], 1);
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
    let relief = null, ED = null, edE = null, edM = null;
    function prep() {
      const n = NLAT() * NLON(), e = api.elev(); relief = new Float32Array(n);
      for (let j = 0; j < NLAT(); j++) for (let i = 0; i < NLON(); i++) { let lo = 1e9, hi = -1e9; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const k = kAt(j + dj, i + di); if (k < 0) continue; lo = Math.min(lo, e[k]); hi = Math.max(hi, e[k]); } relief[j * NLON() + i] = hi - lo; }
      ED = api.earth() && root.EarthData ? root.EarthData : null;
      if (ED) { edE = edE || ED.elevation(); edM = edM || ED.decodeMask(ED.masks.modern); }
    }
    // height (m) and land or sea at fractional cell coordinates (y from the south, x from the west)
    function ground(y, x) {
      const e = api.elev(), g = api.geo(), R = bil(k => relief[k], y, x);
      let h, land;
      if (ED) {
        const la = y / NLAT() * 180, lo = (((x / NLON()) % 1) + 1) % 1 * 360, j0 = Math.max(0, Math.min(178, Math.floor(la - 0.5))), i0 = Math.floor(lo - 0.5), fy = Math.max(0, Math.min(1, la - 0.5 - j0)), fx = lo - 0.5 - i0;
        const E = (j, i) => Math.max(0, edE[j * 360 + ((i % 360) + 360) % 360]);
        h = (E(j0, i0) * (1 - fx) + E(j0, i0 + 1) * fx) * (1 - fy) + (E(j0 + 1, i0) * (1 - fx) + E(j0 + 1, i0 + 1) * fx) * fy;
        const M = ED.META, mj = Math.min(M.maskNlat - 1, Math.floor(la / 180 * M.maskNlat)), mi = Math.min(M.maskNlon - 1, Math.floor(lo / 360 * M.maskNlon));
        land = edM[mj * M.maskNlon + mi] === 1;
      } else {
        h = bil(k => e[k], y, x);
        land = bil(k => g[k] === 1 ? 1 : 0, y, x) + 0.5 * (vnoise(x * 5 + 11, y * 5 + 7) - 0.5) > 0.5;
      }
      if (!land) return [0, false];
      const n = fbm(x * 3.1, y * 3.1), amp = 0.3 * R + 0.12 * h + 40;
      return [Math.max(3, h + amp * (n - 0.45) * (ED ? 0.6 : 1)), true];
    }
    function build() {
      const j0 = Math.floor(K / NLON()), i0 = K % NLON(), v = []; cols = [];
      for (let tj = -1; tj <= 1; tj++) for (let ti = -1; ti <= 1; ti++) {
        const k = kAt(j0 + tj, i0 + ti); if (k < 0) continue;
        const d = api.cell(k); if (!d) continue;
        const fsn = d.snow / (d.snow + 15), shares = d.tree != null ? [d.tree, d.grass] : BIO[d.biome] || [0, 0.3], cold = d.Ts < 4;
        for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
          const y = j0 + tj + (sy + 0.5) / S, x = i0 + ti + (sx + 0.5) / S, gx = Math.round(x * S), gy = Math.round(y * S);
          const [h, land] = ground(y, x), r1 = hash(gx, gy), r2 = hash(gx + 977, gy + 131);
          const X0 = ti - 0.5 + sx / S, Z0 = -(tj - 0.5 + sy / S) - 1 / S, w = 1 / S, dim = tj || ti ? 0.82 : 1; // north is away from the viewer
          let c, top = h * HS, tree = 0;
          if (!land) {
            if (d.land) c = [0.16, 0.36, 0.55]; // lake or bay inside a land cell
            else if (d.ice > 0 && r1 < Math.min(1, d.ice / 0.5)) { c = [0.9, 0.94, 0.97]; top = 0.004; }
            else { const tw = Math.max(0, Math.min(1, (d.Ts + 2) / 30)); c = [0.05 + 0.08 * tw, 0.2 + 0.25 * tw, 0.42 + 0.2 * tw]; }
          } else {
            const tc = d.Ts - 6.5e-3 * (h - d.elev); // colder up the slope
            if (d.sheet > 1) { c = [0.86, 0.93, 0.98]; top += Math.min(0.08, d.sheet * HS * 0.3); }
            else if (r1 < fsn || (tc < -4 && h > d.elev + 250)) c = [0.95, 0.96, 0.98];
            else if (r2 < shares[0] * Math.max(0, Math.min(1, tc / 6))) { c = cold ? [0.1, 0.27, 0.16] : [0.12, 0.36, 0.13]; tree = 1; }
            else if (r2 < shares[0] + shares[1]) { const wv = Math.min(1, d.soil * 1.5); c = d.biome === 2 && d.tree == null ? [0.5, 0.47, 0.3] : [0.5 - 0.22 * wv, 0.55 - 0.02 * wv, 0.22]; } // tundra: dull steppe
            else if (h > d.elev + 0.5 * relief[k] + 200 || tc < 0) c = [0.45, 0.43, 0.41]; // bare rock
            else { const wv = Math.min(1, d.soil * 1.5); c = [0.76 - 0.3 * wv, 0.66 - 0.28 * wv, 0.44 - 0.2 * wv]; } // sand to dark soil
          }
          cube(v, X0, X0 + w, -0.02, top, Z0, Z0 + w, c[0] * dim, c[1] * dim, c[2] * dim);
          if (tree && (!(tj || ti) || hash(gx + 5, gy + 9) < 0.6)) {
            const th = (cold ? 0.03 : 0.022) * (0.7 + 0.6 * r1), m = w * (cold ? 0.3 : 0.18);
            cube(v, X0 + w * 0.42, X0 + w * 0.58, top, top + th * 0.4, Z0 + w * 0.42, Z0 + w * 0.58, 0.3 * dim, 0.2 * dim, 0.1 * dim);
            cube(v, X0 + m, X0 + w - m, top + th * 0.4, top + th, Z0 + m, Z0 + w - m, (cold ? 0.07 : 0.1) * dim, (cold ? 0.3 : 0.45) * dim, 0.12 * dim);
          }
          if (!(tj || ti)) cols.push(top);
        }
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
      gl.bindBuffer(gl.ARRAY_BUFFER, bD); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); return v.length / 6;
    }
    function matrix() {
      const a = cv.width / cv.height, f = 1 / Math.tan(0.4), n = 0.05, fr = 30, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      const ex = dist * sy * cp, ey = dist * sp + 0.1, ez = dist * cy * cp, zx = sy * cp, zy = sp, zz = cy * cp; // camera looks at (0, 0.1, 0)
      const xx = cy, xz = -sy, yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx; // x = up × z, y = z × x
      const V = [xx, yx, zx, 0, 0, yy, zy, 0, xz, yz, zz, 0, -(xx * ex + xz * ez), -(yx * ex + yy * ey + yz * ez), -(zx * ex + zy * ey + zz * ez), 1];
      const P = [f / a, 0, 0, 0, 0, f, 0, 0, 0, 0, (fr + n) / (n - fr), -1, 0, 0, 2 * fr * n / (n - fr), 0], M = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let q = 0; q < 4; q++) s += P[q * 4 + r] * V[c * 4 + q]; M[c * 4 + r] = s; }
      return M;
    }
    function frame() {
      if (box.hidden) return; raf = requestAnimationFrame(frame);
      const w = box.clientWidth, h = box.clientHeight; if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const d = api.cell(K); if (!d) return;
      const lit = d.light == null ? 1 : 0.3 + 0.7 * d.light, grey = Math.min(1, d.cloud * 1.2), sky = [(0.45 + 0.25 * grey) * lit, (0.66 + 0.06 * grey) * lit, (0.92 - 0.14 * grey) * lit];
      gl.viewport(0, 0, w, h); gl.clearColor(sky[0], sky[1], sky[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      gl.useProgram(pr); gl.uniformMatrix4fv(uM, false, matrix()); gl.uniform3fv(uSky, sky); gl.uniform1f(uLit, lit);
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
      tN.textContent = `${d.areaTxt} tile with its eight neighbours, heights stretched about ${Math.round(HS * d.widthM)}×. ` + (ED ? 'Relief: Earth data at 1° (coast at 0.5°) with generated detail on top. ' : 'Relief inside the cells is generated, not data. ') + 'Ground cover, cloud, rain and wind are this cell\'s single model values, scattered. Drag to turn, scroll to zoom, click a neighbour or use the arrow keys to walk.';
    }
    function open(k) { if (!(k >= 0)) return; K = k; prep(); sig = ''; box.hidden = false; update(); cancelAnimationFrame(raf); frame(); }
    function close() { box.hidden = true; cancelAnimationFrame(raf); }
    function move(dj, di) { const k = kAt(Math.floor(K / NLON()) + dj, K % NLON() + di); if (k < 0) return; K = k; sig = ''; api.select(k); update(); }
    box.querySelector('.tileX').onclick = close;
    let drag = null;
    cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, m: 0 }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.m += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; yaw -= dx * 0.008; pitch = Math.max(0.08, Math.min(1.5, pitch + dy * 0.006)); });
    cv.addEventListener('pointerup', (e) => {
      const d = drag; drag = null; if (!d || d.m > 5) return;
      // a click: where the line of sight meets the ground plane decides which neighbour to walk to
      const r = cv.getBoundingClientRect(), nx = (e.clientX - r.left) / r.width * 2 - 1, ny = 1 - (e.clientY - r.top) / r.height * 2, a = r.width / r.height, f = 1 / Math.tan(0.4);
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), zx = sy * cp, zy = sp, zz = cy * cp, xx = cy, xz = -sy, yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;
      const dx = nx * a / f * xx + ny / f * yx - zx, dy = ny / f * yy - zy, dz = nx * a / f * xz + ny / f * yz - zz, ey = dist * sp + 0.1;
      if (dy >= 0) return; const s = -(ey - 0.03) / dy, px = dist * sy * cp + s * dx, pz = dist * cy * cp + s * dz, ti = Math.round(px), tj = Math.round(-pz);
      if ((ti || tj) && Math.abs(ti) <= 1 && Math.abs(tj) <= 1) move(tj, ti);
    });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.max(0.5, Math.min(6, dist * Math.exp(e.deltaY * 0.0012))); }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (box.hidden || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
      const m = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
      if (m) { e.preventDefault(); move(m[0], m[1]); } else if (e.key === 'Escape') close();
    });
    return { open, close, update, get isOpen() { return !box.hidden; }, get cell() { return K; } };
  }
  root.TileView = { create };
})(typeof window !== 'undefined' ? window : globalThis);
