/* Procedural terrain on the sphere and exoplanet world presets.
   Elevation is in metres relative to an arbitrary datum; sea level is chosen afterwards from a target land fraction. */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180;
  function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function randDir(r) { const z = 2 * r() - 1, a = 2 * Math.PI * r(), s = Math.sqrt(1 - z * z); return [s * Math.cos(a), s * Math.sin(a), z]; }
  // sum of random plane waves: seamless on the sphere, power-law spectrum
  function noise(r, nw, kmin, kmax, beta) {
    const w = [];
    for (let i = 0; i < nw; i++) { const k = kmin + (kmax - kmin) * Math.pow(r(), 1.6), d = randDir(r); w.push([d[0] * k, d[1] * k, d[2] * k, 2 * Math.PI * r(), Math.pow(k, -beta)]); }
    let norm = 0; for (const a of w) norm += a[4] * a[4]; norm = Math.sqrt(norm / 2);
    return (x, y, z) => { let s = 0; for (const a of w) s += a[4] * Math.cos(a[0] * x + a[1] * y + a[2] * z + a[3]); return s / norm; };
  }
  const KINDS = {
    flat: { name: 'Flat (no relief)' },
    continents: { name: 'Fractal continents' },
    archipelago: { name: 'Archipelago' },
    ridged: { name: 'Mountain chains' },
    craters: { name: 'Cratered' },
    dichotomy: { name: 'Hemispheric dichotomy with volcanoes' },
    belt: { name: 'Equatorial mountain belt' },
    eyeball: { name: 'Substellar continent' },
    peak: { name: 'Single mountain at 40°N' },
    wall: { name: 'North-south mountain wall' }
  };
  // Named terrain specifications. relief multiplies every height before the sea level is set (so it deepens the basins as
  // it raises the mountains), rough multiplies the fine-scale part, land is the share of the surface above sea level and
  // depth is the mean depth the ocean is scaled to (m).
  const SPECS = {
    earthlike: { name: 'Earth-like continents', kind: 'continents', relief: 1, rough: 1, land: 29, depth: 3700 },
    shield: { name: 'Old, worn-down continents', kind: 'continents', relief: 0.4, rough: 0.5, land: 35, depth: 3000 },
    young: { name: 'Young mountain chains', kind: 'ridged', relief: 1.2, rough: 1.3, land: 30, depth: 4000 },
    plateau: { name: 'High plateaus', kind: 'continents', relief: 2.2, rough: 0.6, land: 40, depth: 3500 },
    islands: { name: 'Island arcs in shallow seas', kind: 'archipelago', relief: 0.8, rough: 1.5, land: 10, depth: 1200 },
    mars: { name: 'Mars-like lowland ocean and giant volcanoes', kind: 'dichotomy', relief: 1.2, rough: 0.8, land: 65, depth: 1500 },
    moon: { name: 'Cratered basins with small seas', kind: 'craters', relief: 1, rough: 1, land: 75, depth: 800 },
    superearth: { name: 'Super-Earth: low relief, deep ocean', kind: 'continents', relief: 0.5, rough: 0.8, land: 20, depth: 5000 },
    waterworld: { name: 'Water world: scattered seamounts, very deep ocean', kind: 'archipelago', relief: 0.6, rough: 1, land: 1, depth: 8000 },
    flat: { name: 'Flat land and flat sea floor', kind: 'flat', relief: 1, rough: 1, land: 30, depth: 3560 }
  };
  function generate(kind, seed, nlat, nlon, opt) {
    const RL = opt && opt.relief != null ? opt.relief : 1, RG = opt && opt.rough != null ? opt.rough : 1;
    const n = nlat * nlon, h = new Float32Array(n), r = rng(seed * 7919 + 13);
    if (kind === 'flat') return h;
    const big = noise(r, 40, 1, 5, 1.3), fine = noise(r, 60, 5, 16, 1.0), rdg = noise(r, 40, 2.5, 9, 0.8);
    const cr = [];
    if (kind === 'craters') for (let i = 0; i < 70; i++) cr.push([randDir(r), (3 + 22 * Math.pow(r(), 2.2)) * DEG, 0.5 + r()]);
    const vol = [];
    if (kind === 'dichotomy') for (let i = 0; i < 4; i++) vol.push([randDir(r), (6 + 6 * r()) * DEG, 5000 + 6000 * r()]);
    for (let j = 0; j < nlat; j++) {
      const la = (-90 + (j + 0.5) * 180 / nlat) * DEG, cl = Math.cos(la), y = Math.sin(la);
      for (let i = 0; i < nlon; i++) {
        const lo = (-180 + (i + 0.5) * 360 / nlon) * DEG, x = cl * Math.sin(lo), z = cl * Math.cos(lo); // z axis through lon 0 on the equator
        const b = big(x, y, z), f = RG * fine(x, y, z), rg = 1 - Math.abs(rdg(x, y, z));
        let v;
        if (kind === 'continents') v = 1800 * b + 500 * f + 900 * Math.max(0, rg - 0.55) * Math.max(0, b + 0.5);
        else if (kind === 'archipelago') v = 600 * b + 1500 * f;
        else if (kind === 'ridged') v = 1200 * b + 6500 * Math.pow(Math.max(0, rg - 0.35) / 0.65, 2) + 300 * f;
        else if (kind === 'craters') {
          v = 700 * b + 250 * f;
          for (const c of cr) {
            const d = Math.acos(Math.max(-1, Math.min(1, x * c[0][0] + y * c[0][1] + z * c[0][2]))) / c[1];
            if (d < 1) v -= 2500 * c[2] * (1 - d * d); else if (d < 1.5) v += 1800 * c[2] * (1 - (d - 1) / 0.5);
          }
        } else if (kind === 'dichotomy') {
          v = -2600 * Math.tanh(3 * (y + 0.25 * b)) + 500 * b + 250 * f;
          for (const c of vol) { const d = Math.acos(Math.max(-1, Math.min(1, x * c[0][0] + y * c[0][1] + z * c[0][2]))) / c[1]; v += c[2] * Math.exp(-d * d); }
        } else if (kind === 'belt') v = 5000 * Math.exp(-Math.pow((la / DEG + 8 * b) / 14, 2)) - 1500 + 500 * b + 300 * f;
        else if (kind === 'eyeball') { const d = Math.acos(Math.max(-1, Math.min(1, z))) / DEG; v = 3500 * Math.exp(-Math.pow(d / 38, 2)) - 1200 + 500 * b + 300 * f; }
        else if (kind === 'peak') { const d = Math.acos(Math.max(-1, Math.min(1, Math.sin(40 * DEG) * y + Math.cos(40 * DEG) * z))) / DEG; v = 5000 * Math.exp(-Math.pow(d / 14, 2)); }
        else if (kind === 'wall') { const lod = lo / DEG * cl, lad = la / DEG; v = 4500 * Math.exp(-Math.pow(lod / 7, 2)) * Math.exp(-Math.pow((lad - 40) / 22, 4)); }
        else v = 0;
        h[j * nlon + i] = v * RL;
      }
    }
    return h;
  }
  // geography and height above sea level for a target land fraction (by area)
  function flood(h, landFrac, nlat, nlon, meanDepth) {
    const n = nlat * nlon, idx = Array.from({ length: n }, (_, k) => k).sort((a, b) => h[b] - h[a]);
    const w = new Float64Array(nlat); let tot = 0;
    for (let j = 0; j < nlat; j++) { w[j] = Math.cos((-90 + (j + 0.5) * 180 / nlat) * DEG); tot += w[j] * nlon; }
    let acc = 0, sea = Infinity;
    for (const k of idx) { if (acc >= landFrac * tot) break; acc += w[Math.floor(k / nlon)]; sea = h[k]; }
    if (landFrac >= 1) sea = -Infinity;
    const geo = new Uint8Array(n), elev = new Float32Array(n);
    let lo = Infinity; for (let k = 0; k < n; k++) lo = Math.min(lo, h[k]);
    const base = isFinite(sea) ? sea : lo;
    for (let k = 0; k < n; k++) if (landFrac > 0 && h[k] >= sea) { geo[k] = 1; elev[k] = Math.max(0, h[k] - base); }
    // sea floor: depth below sea level, scaled to the requested mean depth (0 on land)
    const depth = new Float32Array(n); let hi = -Infinity; for (let k = 0; k < n; k++) hi = Math.max(hi, h[k]);
    const top = isFinite(sea) ? sea : hi; let s = 0, a = 0;
    for (let k = 0; k < n; k++) if (!geo[k]) { depth[k] = Math.max(0, top - h[k]); s += depth[k] * w[Math.floor(k / nlon)]; a += w[Math.floor(k / nlon)]; }
    const f = meanDepth && s > 0 ? meanDepth * a / s : 1;
    for (let k = 0; k < n; k++) if (!geo[k]) depth[k] = Math.min(11000, Math.max(30, depth[k] * f));
    return { geo, elev, depth };
  }
  // Planet parameters are round, approximate values; unlisted ones keep Earth's.
  const EARTH = { radius: 1, gravity: 1, rotDays: 0.99727, locked: false, yearDays: 365, ecc: 0, psurf: 1, flux: 100, obliquity: 23.5, co2: 0, geoFlux: 0, peri: 283 };
  const WORLDS = {
    snowball: { name: 'Snowball Earth', desc: 'Earth\'s continents of 750 million years ago with a 6% fainter Sun, started fully frozen. The bright ice keeps it frozen; raise CO₂ (the slider goes far beyond today\'s) to find where it melts.',
      map: 'ma750', planet: { flux: 94, co2: 0 }, start: { Ta: -45, ice: 30 } },
    steppenwolf: { name: 'Steppenwolf planet (starless)', desc: 'A rogue planet with no star. Only internal heat (0.09 W/m²) escapes through a kilometres-thick ice shell that insulates a liquid ocean. The air sits near -229 °C and is almost motionless, so the colour layers are off-scale; read values with the cursor.',
      terrain: 'flat', land: 0, planet: { flux: 0, obliquity: 0, geoFlux: 0.09 }, start: { Ta: -228.5, ice: 5000 } },
    eyeball: { name: 'Tidally locked ocean world', desc: 'One side always faces its star (11-day orbit, 80% of Earth\'s sunlight): expect ice everywhere except near the substellar point.',
      terrain: 'flat', land: 0, planet: { star: 3560, locked: true, yearDays: 11.2, flux: 80, obliquity: 0, radius: 1.1, gravity: 1.1, co2: 2 } },
    lockedland: { name: 'Tidally locked world with a day-side continent', desc: 'Synchronous rotation in a 6-day orbit, with a high continent under the star.',
      terrain: 'eyeball', seed: 4, land: 0.25, planet: { star: 3560, locked: true, yearDays: 6.1, flux: 85, obliquity: 0, radius: 0.92, gravity: 0.82, co2: 2 } },
    desert: { name: 'Desert planet', desc: 'Nearly all land with small seas: little water to evaporate, large day-to-year temperature swings.',
      terrain: 'continents', seed: 11, land: 0.9, planet: { flux: 105, obliquity: 15 } },
    superearth: { name: 'Super-Earth archipelago', desc: '1.6 Earth radii, 1.5 g and a 2-bar atmosphere over an island-studded ocean.',
      terrain: 'archipelago', seed: 5, land: 0.08, planet: { radius: 1.6, gravity: 1.5, psurf: 2, rotDays: 0.8 } },
    se452: { name: 'Super-Earth: Kepler-452b-like', desc: 'Modelled on Kepler-452b: 1.6 Earth radii in a 385-day orbit around a Sun-like star, 10% more sunlight than Earth. Mass, air and surface are unknown; this assumes 1.9 g, a 1-bar atmosphere and Earth-like continents.',
      terrain: 'continents', seed: 14, land: 0.3, planet: { radius: 1.63, gravity: 1.9, yearDays: 385, flux: 110 } },
    se1140: { name: 'Super-Earth: LHS 1140 b-like (tidally locked)', desc: 'Modelled on LHS 1140 b: 1.73 Earth radii, 1.9 g, locked to a red dwarf in a 24.7-day orbit with 43% of Earth\'s sunlight. Assumes an ocean surface and a 1-bar atmosphere with 16 times the reference CO₂; it may really be an ice or water world. It freezes over completely here; raise CO₂ or stellar flux to open a pool under the star.',
      terrain: 'flat', land: 0, planet: { star: 3060, radius: 1.73, gravity: 1.87, locked: true, yearDays: 24.7, flux: 43, obliquity: 0, co2: 4 } },
    se62f: { name: 'Super-Earth: Kepler-62f-like (cold)', desc: 'Modelled on Kepler-62f: 1.4 Earth radii in a 267-day orbit with 41% of Earth\'s sunlight. Assumes 1.4 g and a dense 3-bar atmosphere with 256 times the reference CO₂ over an archipelago ocean. It still ends up almost entirely frozen here.',
      terrain: 'archipelago', seed: 12, land: 0.12, planet: { star: 4830, radius: 1.41, gravity: 1.4, yearDays: 267, flux: 41, psurf: 3, co2: 8 } },
    se442: { name: 'Super-Earth: Kepler-442b-like', desc: 'Modelled on Kepler-442b: 1.34 Earth radii, 1.3 g, a 112-day orbit and 70% of Earth\'s sunlight. Assumes a 1.5-bar atmosphere with 8 times the reference CO₂, a 2-day rotation and ridged continents. It comes out cold here, with most of the ocean frozen.',
      terrain: 'ridged', seed: 21, land: 0.3, planet: { star: 4440, radius: 1.34, gravity: 1.28, rotDays: 2, yearDays: 112, flux: 70, psurf: 1.5, co2: 3, obliquity: 15 } },
    se667: { name: 'Super-Earth: Gliese 667 Cc-like (tidally locked)', desc: 'Modelled on Gliese 667 Cc: at least 3.8 Earth masses, locked to a red dwarf in a 28-day orbit with 88% of Earth\'s sunlight. Radius is unmeasured; this assumes 1.5 Earth radii, 1.7 g and a continent under the star.',
      terrain: 'eyeball', seed: 9, land: 0.3, planet: { star: 3560, radius: 1.5, gravity: 1.7, locked: true, yearDays: 28.1, flux: 88, obliquity: 0 } },
    mars: { name: 'Mars', group: 'Solar System', desc: 'Mars today: 0.53 Earth radii, 0.38 g, a 24.6-hour day, a 687-day year on an eccentric orbit, 43% of Earth\'s sunlight and a thin atmosphere that is 95% CO₂. All land, starting cold and dry. Not represented: dust storms, the CO₂ ice caps that freeze out a quarter of the air each winter, and water ice. The terrain is the measured elevation map (MOLA), raised 5 km so the northern plains sit near zero; the 0.0088-bar pressure set here is the value at that level, which gives about 0.006 bar at Mars\'s reference height.',
      data: 'mars', terrain: 'dichotomy', seed: 4, land: 1, planet: { radius: 0.532, gravity: 0.379, rotDays: 1.026, yearDays: 687, ecc: 0.093, peri: 251, obliquity: 25.2, flux: 43.1, psurf: 0.0088, co2: 11.75, gas: 'co2' }, start: { Ta: -60, ice: 0 } },
    titan: { name: 'Titan', group: 'Solar System', desc: 'Saturn\'s moon Titan: 0.40 Earth radii, 0.14 g, a 16-day rotation, 1.1% of Earth\'s sunlight, a 26.7° tilt and a 1.5-bar nitrogen atmosphere, near −179 °C at the surface. Only the slow, cold circulation is modelled. Not represented: the methane rain and seas, the haze that blocks sunlight, the methane and nitrogen greenhouse, and the 29.5-year seasons (the year here is capped at 1,024 days).',
      terrain: 'craters', seed: 6, land: 1, planet: { radius: 0.404, gravity: 0.138, rotDays: 15.95, yearDays: 1024, obliquity: 26.7, flux: 1.1, psurf: 1.47, gas: 'n2' }, start: { Ta: -179, ice: 0 } },
    trap1d: { name: 'TRAPPIST-1d (tidally locked)', desc: 'Modelled on TRAPPIST-1d: 0.79 Earth radii, 0.62 g, locked to a very cool red dwarf (about 2,570 K) in a 4.05-day orbit with 111.5% of Earth\'s sunlight. Its air and surface are unknown; this assumes an ocean surface and a 1-bar Earth-like atmosphere. It gets a little more light than Earth, so look for a warm day side.',
      terrain: 'flat', land: 0, planet: { star: 2570, radius: 0.79, gravity: 0.62, locked: true, yearDays: 4.05, flux: 111.5, obliquity: 0 } },
    trap1e: { name: 'TRAPPIST-1e (tidally locked)', desc: 'Modelled on TRAPPIST-1e: 0.92 Earth radii, 0.82 g, locked to a very cool red dwarf (about 2,570 K) in a 6.1-day orbit with 64.5% of Earth\'s sunlight. Its air and surface are unknown; this assumes an ocean surface and a 1-bar Earth-like atmosphere. It is the planet most often modelled as possibly habitable: look for open water under the star.',
      terrain: 'flat', land: 0, planet: { star: 2570, radius: 0.92, gravity: 0.82, locked: true, yearDays: 6.1, flux: 64.5, obliquity: 0 } },
    trap1f: { name: 'TRAPPIST-1f (tidally locked)', desc: 'Modelled on TRAPPIST-1f: 1.05 Earth radii, 0.95 g, locked to a very cool red dwarf (about 2,570 K) in a 9.21-day orbit with 37.5% of Earth\'s sunlight. Its air and surface are unknown; this assumes an ocean surface and a 1-bar atmosphere with 16 times the reference CO₂. Expect ice nearly everywhere; raise CO₂ to open a pool under the star.',
      terrain: 'flat', land: 0, planet: { star: 2570, radius: 1.05, gravity: 0.95, locked: true, yearDays: 9.21, flux: 37.5, obliquity: 0, co2: 4 } },
    trap1g: { name: 'TRAPPIST-1g (tidally locked)', desc: 'Modelled on TRAPPIST-1g: 1.13 Earth radii, 1.04 g, locked to a very cool red dwarf (about 2,570 K) in a 12.35-day orbit with 25% of Earth\'s sunlight. Its air and surface are unknown; this assumes an ocean surface and a dense 3-bar atmosphere with 256 times the reference CO₂. It still gets only a quarter of Earth\'s sunlight.',
      terrain: 'flat', land: 0, planet: { star: 2570, radius: 1.13, gravity: 1.04, locked: true, yearDays: 12.35, flux: 25, obliquity: 0, co2: 8, psurf: 3 } },
    sewater: { name: 'Super-Earth: deep-ocean world, thick air', desc: 'A hypothetical 2-Earth-radius, 2 g planet with no land and a 5-bar atmosphere, spinning once every 16 hours.',
      terrain: 'flat', land: 0, planet: { radius: 2, gravity: 2, psurf: 5, rotDays: 0.667, obliquity: 10 } },
    fast: { name: 'Fast rotator (8-hour day)', desc: 'Three times Earth\'s spin: narrower Hadley cells and more, weaker jets.',
      terrain: 'continents', seed: 3, land: 0.3, planet: { rotDays: 1 / 3 } },
    slow: { name: 'Slow rotator (60-day rotation)', desc: 'Weak Coriolis force: the Hadley circulation reaches towards the poles, and day and night each last weeks.',
      terrain: 'continents', seed: 8, land: 0.3, planet: { rotDays: 60, yearDays: 225 } },
    tilted: { name: 'High-obliquity world (75° tilt)', desc: 'Poles receive more yearly sunlight than the equator; extreme seasons.',
      terrain: 'ridged', seed: 2, land: 0.35, planet: { obliquity: 75 } },
    eccentric: { name: 'Eccentric orbit (e = 0.4)', desc: 'Sunlight varies more than fivefold between closest and farthest approach.',
      terrain: 'continents', seed: 6, land: 0.25, planet: { ecc: 0.4, flux: 110 } },
    redplanet: { name: 'Small terraformed world (Mars-sized)', desc: 'Half Earth\'s radius, 0.38 g, 43% sunlight, a 687-day year, a northern lowland ocean and giant volcanoes, given a 1-bar atmosphere and 1000 times the reference CO₂. It still freezes over here; raise the stellar flux to thaw it.',
      terrain: 'dichotomy', seed: 7, land: 0.65, planet: { radius: 0.53, gravity: 0.38, rotDays: 1.026, yearDays: 687, ecc: 0.093, flux: 43, obliquity: 25, co2: 10 } },
    cratered: { name: 'Cratered moon-sized world', desc: 'Small, low gravity, thin half-bar atmosphere; crater basins hold the seas.',
      terrain: 'craters', seed: 9, land: 0.6, planet: { radius: 0.45, gravity: 0.3, psurf: 0.5, rotDays: 1.5 } },
    belt: { name: 'Equatorial mountain-belt world', desc: 'A 5 km high range rings the equator between two polar oceans.',
      terrain: 'belt', seed: 1, land: 0.3, planet: {} },
    peakwave: { name: 'Mountain-wave lab: one mountain', group: 'Wave experiments', desc: 'An ocean planet with a single 4 km mountain at 40°N. The westerlies have to go over and around it, which sets up a standing Rossby wave train downstream. Pick the "Z500 eddy" layers to see it.',
      terrain: 'peak', seed: 1, land: 0.03, planet: {} },
    wallwave: { name: 'Mountain-wave lab: mountain wall', group: 'Wave experiments', desc: 'An ocean planet with one north-south range from 20°N to 60°N, like the Rockies. Look for the ridge over the mountains and the trough in their lee in the "Z500 eddy" layers.',
      terrain: 'wall', seed: 1, land: 0.03, planet: {} }
  };
  const api = { KINDS, SPECS, WORLDS, EARTH, generate, flood };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ClimateTerrain = api;
})(typeof self !== 'undefined' ? self : this);
