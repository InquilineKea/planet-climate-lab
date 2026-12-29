/* Multi-level (2 to 16 equal-mass levels) primitive-equation atmosphere on the sphere (lat-lon C-grid), with moisture,
   convection and precipitation, coupled to a mixed-layer ocean with wind-driven currents,
   thermodynamic sea ice and a land surface with a soil-moisture bucket.
   Radiation, albedo and the parameterised ocean overturning transport are shared with the
   energy balance model in model.js (fitted to Enderton & Marshall 2009). */
(function (root) {
  'use strict';
  const NODE = typeof module !== 'undefined' && module.exports;
  const EBM = NODE ? require('./model.js') : root.ClimateModel;
  const Rad = NODE ? require('./rad.js') : root.Rad, RadCoef = NODE ? require('./rad-coef.js') : root.RadCoef;
  const DEG = Math.PI / 180, RE_EARTH = 6.371e6, CP = 1004, RD = 287, RV = 461.5, LV = 2.5e6;
  const KAP = RD / CP;
  const PIC0 = Math.pow(0.25, KAP), PIC1 = Math.pow(0.75, KAP); // Exner function at 250 and 750 hPa (reference for the minimum stratification)
  const LF = 3.0e8, CW = 4.1e6, RHO_W = 1025; const LF_W = 3.34e5; // J per kg of snow
  const OCEAN = 0, LAND = 1;

  const GDEFAULTS = {
    dtAtm: 720,          // s
    cExt: 100,           // m s-1, speed of the external gravity mode (reduced from ~290 for a longer time step)
    nu: 2.5e5,           // m2 s-1 horizontal diffusion
    filterLat: 45,       // polar Fourier filter poleward of this latitude
    tauDragOcean: 1.2, tauDragLand: 0.6, // days, lower-level Rayleigh drag
    dthMin: 26,          // K, minimum theta(250) - theta(750) of the two-level core: unresolved dry stabilisation
    dthMinLev: 3,        // K, the same floor with more levels, where convection and the eddies set the stratification themselves; a
                         // high floor widens the storms (deformation radius) and moves them and the surface westerlies toward the poles
    dthInv: 52,          // K per theta(250) - theta(750): lower-level inversions stronger than this are mixed away over tauInv days
    A: 200.3,            // W m-2, outgoing heat at 0 C in the Simple radiation (the energy-balance model's own value is 191.7; raised so that Modern Earth settles near its observed temperature)
    // Simple radiation: the planet's reflectivity rises 2.26 times faster toward the poles than in the energy-balance model
    // (0.07 against 0.031: low sun and the cloudy high-latitude seas), and snow-free land reflects no more than the sea
    // around it (land is brighter than water, but the sky over the sea is cloudier). Earth's two hemispheres reflect the
    // same share of sunlight; with brighter land the model's land-rich north absorbed about 6 W m-2 less than the south.
    albLatK: 2.26, albLand: 0,
    tauConv: 4,          // hours
    convDry: 0.5,        // sinking between convective clouds dries the layers they pass (0 = off; multi-level only)
    iceSat: 1,           // below freezing, rain-out and cloud use saturation over ice (0 = over liquid water at every temperature)
    stratRH: 0.1,        // rain-out humidity of the topmost air relative to the rest (cold trap at the tropopause)
    rhCrit: 0.9,           // relative humidity at which a grid cell starts to rain (multi-level only)
    ascentEff: 0.7,      // fraction of ascending vapour that condenses aloft
    Cd: 1.3e-3, gust: 3, windFrac: 0.8,
    blRH: 0.77,          // near-surface air is at least this humid relative to the sea surface
    qSurfRatio: 0.5,     // layer-mean q / near-surface q
    radLow: 0.65,        // share of the net radiative cooling taken by the lower level
    swAtm: 0.3,          // fraction of absorbed sunlight absorbed in the atmosphere
    lw0: 60, lwK: 4,     // net surface longwave, W m-2 and W m-2 K-1
    sfcLapse: 0.6,       // Ta = T(750) + sfcLapse * dry-adiabatic difference
    soilMax: 150,        // kg m-2
    // ocean currents: linear reduced-gravity layer
    ocH: 200, ocG: 0.1, ocFric: 1 / (1.5 * 86400), ocAdv: 1,
    // layers under the mixed layer (ocLayers > 1) hold heat and exchange it by mixing, by the up- and downwelling of
    // the wind-driven currents and by sinking where a layer is colder than the one below. Only the mixed layer has currents.
    ocLayers: 3,         // 3: thermocline (1/7 of the water under the mixed layer) and deep; other counts thicken downward
    ocDepth: 3560,       // m, depth of the open ocean (the floor of a flat-bottomed ocean; the abyss when shelves are generated)
    bathy: 'auto',       // sea floor where no depths are supplied: 'auto' shoals toward the coasts, 'flat' is ocDepth everywhere
    shelfKm: 500,        // km, distance over which the generated sea floor drops from the coast to the abyss
    ocKv: 1e-5,          // vertical diffusivity, m2 s-1
    ocKhTop: 1000, ocKhDeep: 500, // lateral mixing just under the mixed layer and in the deepest layer, m2 s-1
    ocKhOpen: 0.2,       // that mixing, north-south, across latitudes where the sea circles the planet with no land in the way: no gyres there, only eddies
    ocMoc: 0.3,          // strength of the density-driven currents through all ocean layers (overturning circulation); 0 leaves only the mixed layer moving
    ocMocGyre: 0,        // share of the east-west and gyre part of those currents that carries heat and salt (the overturning part always does)
    ocSalt: 35,          // mean ocean salinity (g/kg); 0 is a fresh-water ocean. Salinity changes with evaporation, rain and sea ice, moves with the water, and makes it denser
    ocSaltBeta: 0.78,    // density added per g/kg of salt (kg m-3)
    ocMocOht: 0.5,       // with those currents on, the parameterised mixed-layer heat transport (oht) is scaled by this
    ocMocFric: 1 / (3 * 86400), ocMocRelax: 0.3, ocMocMax: 0.2, // their friction (s-1), daily relaxation toward balance, and speed limit (m s-1)
    ocAccel: 1,          // fast-forward for the layers under the mixed layer: their heat capacity is divided by this
    ocInitScale: 400,    // m, depth over which the starting ocean temperature fades from the surface value to cold bottom water
    ocEntrain: 50,       // m below the mixed layer from which upwelling water is drawn
    ocSinkDrho: 0.1,     // kg m-3, density step across which sinking water stops carrying its heat and salt down
    ocConvDays: 5,       // time for sinking cold water to mix two layers
    ocWScale: 721.35,    // m, depth over which the up/downwelling fades below the mixed layer (half at 500 m)
    ocIceMix: 0.3,       // vertical mixing under sea ice relative to open water (fresh surface layer)
    oht: 1, yearDays: 365,
    // planet
    radius: RE_EARTH, gravity: 9.81, rotDays: 0.99727, locked: false, // sidereal rotation period in Earth days (negative = retrograde)
    ecc: 0, peri: 283,   // orbital eccentricity; longitude of periapsis from the northern spring equinox, degrees
    psurf: 1e5,          // Pa
    lapse: 6.5e-3,       // K m-1 at Earth gravity, cooling of surface air with terrain height
    windMax: 110,
    fixSeason: null,     // hold the orbit at this fraction of the year (0 = northern spring equinox); null = seasons run
    geoFlux: 0,          // internal (geothermal) heat flux through the surface, W m-2
    startTa: null, startIce: 0, // optional uniform cold start: air temperature (degC) and sea-ice thickness (m)
    oroScale: 2500,      // m, moisture scale height for upslope rain
    // multi-level column physics (nlev > 2)
    // terrain in the dynamics: mountains wall off the lowest part of the air column, so the wind has to go over or
    // around them
    topoDyn: 1,          // 0 switches the effect off (terrain then only changes drag, rain and surface temperature)
    topoTemp: 255,       // K, temperature for the scale height that converts terrain height to blocked air mass
    hMin: 0.15,          // narrowest a face can get inside a mountain, as a fraction of its full area
    // vegetation zones (biomes) diagnosed from the running climate of each land cell; their albedo feeds back
    vegFeedback: 1,      // 0: every land cell keeps the same albedo offset (albLand)
    bioK: 0.45,          // change of planetary albedo per unit change of surface albedo (two passes through cloud and air)
    bioRef: 0.19,        // surface albedo that albLand stands for
    starFvis: EBM.visibleFraction(EBM.SUN_TEFF), // share of the star's light in the visible (set with the star type)
    oblAmp: 0, oblPeriodYr: 20, // obliquity cycle: swing in degrees and period in planet years
    rotEnd: null, rotRampYr: 10, // rotation drift: final sidereal period in days (null = constant) and the years it takes
    // background gas of the atmosphere: heat capacity and gas constant (thermodynamics, scale height, wave speeds) and
    // its Rayleigh scattering relative to air. Its own greenhouse absorption is not modelled
    cpAir: 1004, rAir: 287, rayScale: 1,
    dayNight: false,     // resolve day and night even on a fast rotator (otherwise sunlight is averaged over the day)
    // land is two layers: a thin top layer (ClTop, about 0.4 m of soil) that follows the daily cycle and weather, over
    // a deep layer holding the rest of Cl, joined by conduction landK. Snow (kg m-2 of water) builds where it rains
    // below freezing, whitens the ground (half-covered at snowRamp), sublimates, and must melt before the soil warms past 0 C
    ClTop: 8e5, landK: 2.5, snowRamp: 15, snowMax: 3000,
    // ice sheets: snow deeper than snowFirn turns to land ice (m); the ice keeps a snow cover on itself, so it melts
    // through the snow pack; it spreads downhill to neighbouring land over iceTau years and calves where it meets the
    // sea; its surface height (bed + 0.7 of the thickness, the rest sinks into the mantle) feeds back on temperature
    // and winds. iceAccel multiplies every thickness change so that sheets grow in model years, not millennia. 0 = off
    iceSea: 4,           // ice next to the sea leaves this many times faster (ice streams and shelves are not resolved)
    iceH0: 2000, iceExp: 3, // the flow speeds up as (thickness / iceH0) to the power iceExp
    iceAccel: 0, snowFirn: 1500, iceTau: 1000,
    // plant cover that grows, dies back and spreads from neighbouring cells instead of following the climate at once.
    // vegDyn multiplies its rates (0 = off); trees need vegTreeYr years to fill a cell, grass vegGrassYr
    vegDyn: 0, vegTreeYr: 30, vegGrassYr: 3,
    // carbon cycle: CO2 exchanged between air, plants and soil, the surface and deep ocean, volcanoes and rock weathering.
    // carbon multiplies every flux (0 = off: CO2 stays where the slider puts it); emissions in Gt of carbon per year
    carbon: 0, carbEmit: 0, carbVolc: 0.1, carbWeath: 1,
    snowDeep: 1000, albSheet: 0.68, // kg m-2 of snow at which nothing shows through any more, and the albedo of such an ice-sheet surface (Simple radiation)
    snowAlb: 0.7, // how far full snow cover moves the land albedo toward albIce (trees and rough ground show through)
    // global energy fixer (as in CAM): the dynamical core does not conserve energy exactly, so the energy the model
    // gains or loses beyond the radiation at the top of the atmosphere is measured and removed as uniform heating of the air
    energyFix: 1, fixDays: 2, fixCloseDays: 10, // averaging time of the measured leak; time over which an accumulated error is paid back
    nlev: 2,             // number of equal-mass levels (even)
    // banded two-stream radiation (rad.js), multi-level runs only. co2 above stays a multiple of 280 ppm
    radScheme: 'simple', // 'banded': gas-by-gas bands with clouds and aerosols instead of the fitted formulas
    radHours: 3,         // model hours between radiation calls
    ch4ppm: 0.8, o3Scale: 1, h2oScale: 1, // methane (ppm), ozone and water vapour as seen by the radiation (multiples of the model's own)
    starTeff: 5772,      // K, sets the share of the star's light in each shortwave band
    aerType: 'none', aerTau: 0, // aerosol layer: kind (Rad.AEROSOLS) and optical depth at 550 nm
    // clouds for the banded scheme are diagnosed per layer: humid air (above cldRH) is cloudy where it is rising, plus a
    // background amount (more of it near the surface) and convective cloud where it rains
    cldRH: 0.5,          // relative humidity at which layer cloud starts to form
    cldMax: 0.85,        // largest layer cloud fraction, reached where the air rises faster than cldOmega
    cldOmega: 0.1,       // Pa s-1
    cldLow: 0.45, cldBack: 0.15, // background cloud fraction of saturated air below sigma 0.75, and above
    // low cloud follows the stability of the lower troposphere (potential temperature near 700 hPa minus the surface
    // temperature, after Klein & Hartmann 1993): cldLow holds at cldLts kelvin and changes by cldStab per kelvin
    cldStab: 0.03, cldLts: 17,
    cldWater: 0.14,      // in-cloud condensate as a fraction of the layer's saturation vapour path
    cldCap: 90,          // g m-2, largest in-cloud condensate path per layer
    cldConv: 0.25,       // extra cloud fraction in the lower and middle troposphere at 10 mm/day of rain
    oceanAlb: 0.06,
    tauStrat: 10,        // days, relaxation of cold upper levels toward a radiative skin temperature
    tStrat: 210,         // K, skin temperature at an outgoing longwave of 240 W m-2
    tauMix: 1,           // days, boundary-layer moisture mixing time over mixDepth
    mixDepth: 0.15,      // in sigma
    dragTop: 0.8,        // sigma above which there is no surface drag
    dragFac: 0.6,        // bottom-level drag time as a fraction of tauDrag*
    tauSponge: 10,       // days, Rayleigh damping of the top level
    dtLevFac: 0.6,       // time-step factor: the deep internal modes of the multi-level core are faster
    tauInv: 2            // days, see dthInv (sigma > 0.4)
  };

  // vegetation zones: surface albedo in the visible and in the near-infrared (leaves are dark in the first, bright in the second)
  const BIOMES = [
    { name: 'Ocean', vis: 0.06, nir: 0.06 }, { name: 'Ice and snow', vis: 0.85, nir: 0.35 }, { name: 'Tundra', vis: 0.10, nir: 0.26 },
    { name: 'Boreal forest', vis: 0.04, nir: 0.19 }, { name: 'Temperate forest', vis: 0.05, nir: 0.23 }, { name: 'Grassland', vis: 0.10, nir: 0.30 },
    { name: 'Desert', vis: 0.27, nir: 0.43 }, { name: 'Savanna', vis: 0.08, nir: 0.28 }, { name: 'Rainforest', vis: 0.04, nir: 0.21 }
  ];
  function qsat(T, p) {
    const es = 610.78 * Math.exp(17.27 * (T - 273.15) / (T - 35.85));
    return Math.min(0.3, 0.622 * es / Math.max(p - 0.378 * es, 1));
  }

  function createGCM(userParams, geoIn, init, elevIn, bathyIn) {
    const p = Object.assign({}, EBM.DEFAULTS, GDEFAULTS, userParams || {});
    const CP = p.cpAir, RD = p.rAir, KAP = RD / CP, EPS = RD / RV, GASC = Math.sqrt(RD / 287); // GASC: wave speeds relative to air's
    const PIC0 = Math.pow(0.25, KAP), PIC1 = Math.pow(0.75, KAP);
    // below freezing, vapour condenses on ice, which saturates at a lower humidity than liquid water: this is the ratio of the two
    const satIce = (T) => T >= 273.16 || !(p.iceSat > 0) ? 1 : 1 - Math.min(1, (273.16 - T) / 20) * (1 - Math.exp(-0.0098 * (273.16 - T)));
    const qsat = (T, pp) => { if (T <= 50) return 0; /* cryogenic limit: water is effectively frozen out; avoid the empirical formula's pole */ const es = 610.78 * Math.exp(17.27 * (T - 273.15) / (T - 35.85)); return Math.min(0.3, EPS * es / Math.max(pp - (1 - EPS) * es, 1)); };
    p.cExt *= GASC;
    const CT = Math.min(p.ClTop, 0.5 * p.Cl), CD = p.Cl - CT;
    const NL = Math.max(2, 2 * Math.round(p.nlev / 2)), NB = NL - 1, CLASSIC = NL === 2;
    const RE = p.radius, G = p.gravity, PS = p.psurf, MASS = PS / (G * NL), RHO_A = 1.2 * PS / 1e5; // MASS: mass of one level
    const sig = new Float64Array(NL), PI = new Float64Array(NL), PIh = new Float64Array(NL), wLo = new Float64Array(NL), wHi = new Float64Array(NL);
    for (let l = 0; l < NL; l++) { sig[l] = (l + 0.5) / NL; PI[l] = Math.pow(sig[l], KAP); PIh[l] = Math.pow((l + 1) / NL, KAP); }
    for (let l = 0; l < NB; l++) { wLo[l] = (PI[l + 1] - PIh[l]) / (PI[l + 1] - PI[l]); wHi[l] = (PIh[l] - PI[l]) / (PI[l + 1] - PI[l]); } // energy-consistent interface weights
    const PI0 = PI[0], PI1 = PI[NB], PIM = Math.pow(0.5, KAP);
    let LJ = 0, LQ = 0; for (let l = 0; l < NL; l++) { if (Math.abs(sig[l] - 0.25) < Math.abs(sig[LJ] - 0.25)) LJ = l; if (Math.abs(sig[l] - 0.75) < Math.abs(sig[LQ] - 0.75)) LQ = l; }
    const LH = NL / 2 - 1; // interface at sigma = 0.5
    const yearSec = p.yearDays * 86400, nOrb = 2 * Math.PI / yearSec;
    // rotation can drift during the run: the period goes from rotDays to rotEnd (geometrically) over rotRampYr years
    const rotVaries = !p.locked && p.rotEnd != null && p.rotEnd !== p.rotDays;
    let OMEGA = p.locked ? nOrb : 2 * Math.PI / (p.rotDays * 86400), rotNow = p.rotDays, rotRev = 0;
    const OMFAST = rotVaries ? Math.max(Math.abs(OMEGA), Math.abs(2 * Math.PI / (p.rotEnd * 86400))) : Math.abs(OMEGA);
    let solarDay = Math.abs(OMEGA - nOrb) > 1e-12 ? 2 * Math.PI / Math.abs(OMEGA - nOrb) / 86400 : Infinity;
    let diurnal = p.locked || solarDay > 2 || !!p.dayNight, solLead = 0; // solLead: seconds ahead of the clock at which the star is placed (GPU chunks) // resolve day and night when the star moves slowly across the sky
    const NU = p.nu * Math.pow(RE / RE_EARTH, 2) * Math.min(1, 36 / p.nlat);
    const nlat = p.nlat, nlon = p.nlon, n = nlat * nlon, nv = (nlat + 1) * nlon;
    const dphi = Math.PI / nlat, dlam = 2 * Math.PI / nlon;
    const dt = 86400 / Math.ceil(86400 / Math.min(p.dtAtm * (CLASSIC ? 1 : p.dtLevFac) * Math.min(1, 36 / nlat) * Math.min(1, RE / RE_EARTH) * Math.min(1, Math.max(0.3, Math.sqrt(PS / 1e5))) / Math.max(1, GASC), 0.25 / (2 * OMFAST)));
    const lat = new Float64Array(nlat), cosc = new Float64Array(nlat), sinc = new Float64Array(nlat);
    const late = new Float64Array(nlat + 1), cose = new Float64Array(nlat + 1), fe = new Float64Array(nlat + 1), fc = new Float64Array(nlat);
    for (let j = 0; j < nlat; j++) { lat[j] = -Math.PI / 2 + (j + 0.5) * dphi; cosc[j] = Math.cos(lat[j]); sinc[j] = Math.sin(lat[j]); fc[j] = 2 * OMEGA * sinc[j]; }
    for (let j = 0; j <= nlat; j++) { late[j] = -Math.PI / 2 + j * dphi; cose[j] = Math.max(0, Math.cos(late[j])); fe[j] = 2 * OMEGA * Math.sin(late[j]); }
    const capArea = 2 * Math.PI * RE * RE * (1 - Math.abs(sinc[0]));
    const geo = new Uint8Array(n); if (geoIn) geo.set(geoIn);
    const elev = new Float64Array(n), dzdx = new Float64Array(n), dzdy = new Float64Array(n);
    const hC = Array.from({ length: NL }, () => new Float64Array(n).fill(1)), hU = Array.from({ length: NL }, () => new Float64Array(n).fill(1)), hV = Array.from({ length: NL }, () => new Float64Array(nv));
    const openF = new Float64Array(n);
    function setThickness() { // open fraction of the faces between cells: west faces (hU) and south faces (hV)
      // Thin-wall form: terrain narrows the faces that air flows through but cells keep their full volume (hC = 1),
      // which keeps the time step unchanged. Flow still has to rise over or turn around the blocked faces.
      const Hs = RD * p.topoTemp / G;
      for (let l = 0; l < NL; l++) {
        const c = openF, a = hU[l], b = hV[l];
        for (let k = 0; k < n; k++) {
          const blocked = p.topoDyn ? 1 - Math.exp(-elev[k] / Hs) : 0; // share of the column's mass that the terrain displaces
          c[k] = Math.max(p.hMin, 1 - Math.min(1, Math.max(0, (l + 1 - (1 - blocked) * NL))));
        }
        for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
          const k = j * nlon + i, im = j * nlon + (i === 0 ? nlon - 1 : i - 1);
          a[k] = Math.min(c[k], c[im]); b[k] = j > 0 ? Math.min(c[k], c[k - nlon]) : 0;
        }
      }
    }
    const iceH = new Float64Array(n), bed = new Float64Array(n), bedOff = new Float64Array(n), eIce = new Float64Array(n), elevUp = new Float64Array(n);
    function setElev(e) {
      for (let k = 0; k < n; k++) { if (geo[k] !== 1) iceH[k] = 0; bed[k] = e && geo[k] === 1 ? Math.max(0, e[k] - bedOff[k]) : 0; }
      elevFromIce();
    }
    function elevFromIce() {
      for (let k = 0; k < n; k++) { elev[k] = bed[k] + 0.7 * iceH[k]; elevUp[k] = elev[k]; }
      setThickness();
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i, ip = j * nlon + (i + 1) % nlon, im = j * nlon + (i + nlon - 1) % nlon;
        dzdx[k] = (elev[ip] - elev[im]) / (2 * RE * Math.max(cosc[j], 0.2) * dlam);
        dzdy[k] = ((j < nlat - 1 ? elev[k + nlon] : elev[k]) - (j > 0 ? elev[k - nlon] : elev[k])) / (2 * RE * dphi);
      }
    }
    setElev(elevIn);
    let iceInit = false;
    const Co = p.mixedLayer * CW;

    // ---- state ---------------------------------------------------------------------
    const F = () => new Float64Array(n), FV = () => new Float64Array(nv);
    const LV_ = (f) => Array.from({ length: NL }, f);
    const u = LV_(F), v = LV_(FV), th = LV_(F), eta = F(), qL = LV_(F), q = qL[NB]; // q: bottom-level humidity (the only moist level when nlev = 2)
    const E = F(), Tl = F(), Wsoil = F().fill(p.soilMax * 0.5), Ts = F(), Td = F(), snow = F();
    const uo = F(), vo = FV(), ho = F();
    // ---- ocean layers and sea floor -------------------------------------------------
    // depth: sea-floor depth of each ocean cell (m). The lower layers have a fixed nominal thickness; a column keeps the
    // layers above its floor, and the last one is cut short there (partial bottom cell).
    const NO = Math.max(1, Math.round(p.ocLayers)), NLO = NO - 1, OCN = NLO > 0, ML = p.mixedLayer;
    const depth = F(), bathy = new Float32Array(n), cdist = F(), ocUp = F(), nz = new Uint8Array(n);
    const To = Array.from({ length: NLO }, F), hL = Array.from({ length: NLO }, F); // lower-layer temperature (°C) and thickness (m)
    const Ss = F().fill(p.ocSalt), So = Array.from({ length: NLO }, () => F().fill(p.ocSalt)), iceP = F(); // salinity of the mixed layer and the lower layers (g/kg); sea-ice thickness at the last ocean step
    const Hn = new Float64Array(NLO), zTop = new Float64Array(NLO + 1), zMid = new Float64Array(NLO), wI = new Float64Array(NLO), khL = new Float64Array(NLO);
    let stackD = 0, thermoL = 0; // thermoL: last layer counted as thermocline (upper fifth of the water under the mixed layer)
    function coastDistance() { // distance of each cell centre from the nearest land cell, by sweeping (m)
      let any = false; for (let k = 0; k < n; k++) { cdist[k] = geo[k] === LAND ? 0 : 1e12; if (geo[k] === LAND) any = true; }
      if (!any) return;
      const dy = RE * dphi;
      const relax = (j, i) => {
        const k = j * nlon + i; if (cdist[k] === 0) return;
        const dx = RE * Math.max(cosc[j], 0.02) * dlam, dd = Math.hypot(dx, dy), iw = i === 0 ? nlon - 1 : i - 1, ie = i + 1 === nlon ? 0 : i + 1;
        let d = Math.min(cdist[k], cdist[j * nlon + iw] + dx, cdist[j * nlon + ie] + dx);
        if (j > 0) { const o = (j - 1) * nlon; d = Math.min(d, cdist[o + i] + dy, cdist[o + iw] + dd, cdist[o + ie] + dd); }
        if (j < nlat - 1) { const o = (j + 1) * nlon; d = Math.min(d, cdist[o + i] + dy, cdist[o + iw] + dd, cdist[o + ie] + dd); }
        cdist[k] = d;
      };
      for (let it = 0; it < 3; it++) {
        for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) relax(j, i);
        for (let j = nlat - 1; j >= 0; j--) for (let i = nlon - 1; i >= 0; i--) relax(j, i);
      }
    }
    function buildDepth() {
      let need = false; for (let k = 0; k < n; k++) if (geo[k] !== LAND && !(bathy[k] > 0)) { need = true; break; }
      if (need && p.bathy !== 'flat') coastDistance();
      for (let k = 0; k < n; k++) {
        if (geo[k] === LAND) { depth[k] = 0; continue; }
        let d = bathy[k] > 0 ? bathy[k] : p.bathy === 'flat' || cdist[k] > 1e11 ? p.ocDepth : p.ocDepth * (1 - 0.85 * Math.exp(-cdist[k] / (p.shelfKm * 1e3)));
        if (geo[k] === 2) d = Math.min(d, ML); // a painted ridge reaches up to the mixed layer and separates the water below
        depth[k] = Math.max(ML, d);
      }
    }
    function buildStack() { // nominal layer thicknesses, fixed for the run: they span the deepest water present at the start
      let dm = p.ocDepth; for (let k = 0; k < n; k++) if (depth[k] > dm) dm = depth[k];
      stackD = Math.max(dm, ML + 100); const below = stackD - ML;
      if (NLO === 1) Hn[0] = below;
      else if (NLO === 2) { Hn[0] = below / 7; Hn[1] = below * 6 / 7; }
      else { const r = Math.pow(20, 1 / (NLO - 1)); let t = 0; for (let l = 0; l < NLO; l++) t += Math.pow(r, l); for (let l = 0; l < NLO; l++) Hn[l] = below * Math.pow(r, l) / t; }
      thermoL = 0; { let z = ML; for (let l = 0; l < NLO; l++) { z += Hn[l]; if (l > 0 && z <= ML + 0.2 * below + 1e-6) thermoL = l; } }
      zTop[0] = ML; for (let l = 0; l < NLO; l++) { zTop[l + 1] = zTop[l] + Hn[l]; zMid[l] = zTop[l] + 0.5 * Hn[l]; wI[l] = Math.exp(-(zTop[l] - ML) / p.ocWScale); khL[l] = NLO > 1 ? p.ocKhTop + (p.ocKhDeep - p.ocKhTop) * l / (NLO - 1) : p.ocKhTop; }
    }
    function layerT(k, l) { // starting profile: the surface temperature fading to cold bottom water; all at freezing under a frozen start
      const t1 = p.Tf + Math.max(E[k], 0) / Co, tb = Math.min(p.startTa != null ? p.Tf : p.Tf + 3, Math.max(t1, p.Tf));
      return tb + (t1 - tb) * Math.exp(-(zMid[l] - ML) / p.ocInitScale);
    }
    function setLayers(fresh) { // thickness of every layer in every column; layers that appear take the starting profile
      for (let k = 0; k < n; k++) {
        const was = fresh ? 0 : nz[k]; let m = 0;
        for (let l = 0; l < NLO; l++) {
          const t = geo[k] === LAND ? 0 : Math.min(Hn[l], depth[k] - zTop[l]);
          if (m === l && t >= 0.3 * Hn[l]) { hL[l][k] = t; m = l + 1; if (l >= was) { To[l][k] = layerT(k, l); So[l][k] = p.ocSalt; } } else hL[l][k] = 0;
        }
        nz[k] = m;
      }
    }
    let time = 0, nstep = 0, stRev = 0; // stRev: bumped whenever the state is edited from outside the time step

    function initFrom(st) {
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i;
        const s2 = sinc[j] * sinc[j];
        const cold = p.startTa != null;
        const ta = cold ? p.startTa : st ? st.Ta[k] : 28 - 40 * s2;
        E[k] = cold ? -LF * Math.max(p.startIce, 0.5) : st ? st.E[k] : (ta > p.Tf ? Co * (ta - p.Tf) : -LF);
        Tl[k] = cold ? ta : st ? st.Tl[k] : ta;
        if (p.iceAccel > 0 && geo[k] === LAND) { // cold highlands start as ice resting on a bed at sea level
          if (st && st.iceH && isFinite(st.iceH[k])) { iceH[k] = st.iceH[k]; bedOff[k] = st.bedOff[k]; eIce[k] = st.eIce[k]; iceInit = true; }
          else if (elev[k] > 800 && ta - 6.5e-3 * elev[k] < -18) { iceH[k] = elev[k] / 0.7; bedOff[k] = elev[k]; iceInit = true; }
          bed[k] = Math.max(0, elev[k] - bedOff[k]);
        }
        Td[k] = st && st.Td && isFinite(st.Td[k]) ? st.Td[k] : Tl[k];
        snow[k] = geo[k] !== LAND ? 0 : st && st.snow && isFinite(st.snow[k]) ? st.snow[k] : iceH[k] > 0 ? p.snowFirn : Tl[k] < -2 ? 60 : 0;
        const th1 = (ta + 273.15) / (PI1 + p.sfcLapse * (1 - PI1));
        th[NB][k] = th1 + 0.05 * Math.sin(7 * i * dlam + 3 * j) + 0.05 * Math.cos(4 * i * dlam - j);
        if (CLASSIC) {
          q[k] = 0.7 * qsat(th1 * PI1, 0.75 * PS);
          th[0][k] = th1 + Math.max(p.dthMin + 4, 1.05 * LV * q[k] / (CP * PIM));
        } else {
          const q75 = 0.7 * qsat(th1 * PIC1, 0.75 * PS), dth = Math.max(p.dthMin + 4, 1.05 * LV * q75 / (CP * PIM)) / (PIC1 - PIC0);
          const tst = p.tStrat * Math.min(1, (ta + 273.15) / 250);
          for (let l = NB; l >= 0; l--) {
            if (l < NB) th[l][k] = Math.max(th1 + dth * (PI1 - PI[l]), tst / PI[l], th[l + 1][k] + 1);
            qL[l][k] = 0.7 * qsat(th[l][k] * PI[l], sig[l] * PS);
          }
        }
        Ts[k] = geo[k] === LAND ? Tl[k] : (E[k] >= 0 ? p.Tf + E[k] / Co : Math.min(0, ta));
      }
      if (iceInit) elevFromIce();
      if (bathyIn) bathy.set(bathyIn);
      buildDepth(); buildStack(); setLayers(true);
      for (let k = 0; k < n; k++) { Ss[k] = st && st.Ss && isFinite(st.Ss[k]) ? st.Ss[k] : p.ocSalt; iceP[k] = geo[k] !== LAND && E[k] < 0 ? -E[k] / LF : 0; }
      if (st && st.So && st.So.length === NLO) for (let l = 0; l < NLO; l++) for (let k = 0; k < n; k++) if (l < nz[k] && isFinite(st.So[l][k])) So[l][k] = st.So[l][k];
      if (st && st.To && st.To.length === NLO) for (let l = 0; l < NLO; l++) for (let k = 0; k < n; k++) if (l < nz[k] && isFinite(st.To[l][k])) To[l][k] = st.To[l][k];
    }
    initFrom(init);
    (function balance() { // start close to thermal-wind balance with no surface wind
      const c2 = p.cExt * p.cExt; let m = 0;
      for (let k = 0; k < n; k++) m += th[NB][k]; m /= n;
      for (let k = 0; k < n; k++) eta[k] = -CP * (th[NB][k] - m) * (1 - PI1) / c2;
      for (let j = 1; j < nlat - 1; j++) {
        const f = (fc[j] * fc[j] + 9e-10) / fc[j]; // regularised: no balanced wind where rotation is too weak to hold it
        for (let i = 0; i < nlon; i++) {
          const k = j * nlon + i, kn = k + nlon, ks = k - nlon;
          for (let l = NB - 1; l >= 0; l--) {
            const g = CP * ((th[l + 1][kn] - th[l + 1][ks]) * (PI[l + 1] - PIh[l]) + (th[l][kn] - th[l][ks]) * (PIh[l] - PI[l])) / (2 * RE * dphi);
            u[l][k] = u[l + 1][k] - g / f * Math.min(1, cosc[j] / 0.3);
          }
        }
      }
    })();

    // ---- polar filter (zonal Fourier damping, mixed-radix FFT) ---------------------------
    const cosF = Math.cos(p.filterLat * DEG);
    function filterWeights(c) { // spectral response for each zonal wavenumber, or null where no filtering is needed
      if (c >= cosF) return null;
      const w = new Float64Array(nlon); w[0] = 1;
      for (let m = 1; m < nlon; m++) { const mm = Math.min(m, nlon - m); w[m] = Math.min(1, (c / cosF) / Math.sin(mm * dlam / 2)); }
      return w;
    }
    const wC = [], wE = [];
    for (let j = 0; j < nlat; j++) wC.push(filterWeights(cosc[j]));
    for (let j = 0; j <= nlat; j++) wE.push(j === 0 || j === nlat ? null : filterWeights(cose[j]));
    // nlon = P * L with L a power of two: P radix-2 transforms of length L, then a direct combine
    let L2 = 1; while (nlon % (L2 * 2) === 0) L2 *= 2;
    const PF = nlon / L2, twC = new Float64Array(nlon), twS = new Float64Array(nlon), rev = new Int32Array(L2);
    for (let t = 0; t < nlon; t++) { twC[t] = Math.cos(2 * Math.PI * t / nlon); twS[t] = -Math.sin(2 * Math.PI * t / nlon); }
    for (let k = 0, lb = Math.round(Math.log2(L2)); k < L2; k++) { let r = 0; for (let b = 0; b < lb; b++) if (k & (1 << b)) r |= 1 << (lb - 1 - b); rev[k] = r; }
    const sr = new Float64Array(nlon), si = new Float64Array(nlon);
    function fft(re, im) { // forward DFT of length nlon, in place
      for (let r = 0; r < PF; r++) {
        const o = r * L2;
        for (let k = 0; k < L2; k++) { const src = rev[k] * PF + r; sr[o + k] = re[src]; si[o + k] = im[src]; }
        for (let len = 2; len <= L2; len <<= 1) {
          const half = len >> 1, st = nlon / len;
          for (let b = o; b < o + L2; b += len) for (let k = 0; k < half; k++) {
            const c = twC[k * st], sn = twS[k * st], x = b + k, y = x + half;
            const tr = sr[y] * c - si[y] * sn, ti = sr[y] * sn + si[y] * c;
            sr[y] = sr[x] - tr; si[y] = si[x] - ti; sr[x] += tr; si[x] += ti;
          }
        }
      }
      if (PF === 1) { for (let k = 0; k < nlon; k++) { re[k] = sr[k]; im[k] = si[k]; } return; }
      for (let k = 0; k < nlon; k++) {
        const ks = k & (L2 - 1); let ar = sr[ks], ai = si[ks], t = 0;
        for (let r = 1; r < PF; r++) {
          t += k; if (t >= nlon) t -= nlon;
          const c = twC[t], sn = twS[t], xr = sr[r * L2 + ks], xi = si[r * L2 + ks];
          ar += xr * c - xi * sn; ai += xr * sn + xi * c;
        }
        re[k] = ar; im[k] = ai;
      }
    }
    const fRe = new Float64Array(nlon), fIm = new Float64Array(nlon);
    function filt(a, W, rows) { // rows j and rows-1-j share a response, so they go through one complex transform
      for (let j = 0; 2 * j < rows; j++) {
        const w = W[j]; if (!w) continue;
        const o = j * nlon, j2 = rows - 1 - j, o2 = j2 * nlon, pair = j2 !== j;
        for (let i = 0; i < nlon; i++) { fRe[i] = a[o + i]; fIm[i] = pair ? a[o2 + i] : 0; }
        fft(fRe, fIm);
        for (let i = 0; i < nlon; i++) { const t = fRe[i] * w[i]; fRe[i] = fIm[i] * w[i]; fIm[i] = t; } // swap: inverse via the forward transform
        fft(fRe, fIm);
        for (let i = 0; i < nlon; i++) { a[o + i] = fIm[i] / nlon; if (pair) a[o2 + i] = fRe[i] / nlon; }
      }
    }

    // ---- dynamics ----------------------------------------------------------------------
    const K = F(), Z = FV(), phi = LV_(F), D = LV_(F), W = LV_(F); // W[l]: divergence summed from the top down to level l
    const IV = NL, IT = 2 * NL, IE = 3 * NL, IQ = 3 * NL + 1, NQ = CLASSIC ? 1 : NL, NT = IQ + NQ; // u[l] v[l] th[l] eta q[l]
    const mk = () => [...LV_(F), ...LV_(FV), ...LV_(F), F(), ...Array.from({ length: NQ }, F)];
    let tA = mk(), tB = mk(), tC = mk();
    const prog = [...u, ...v, ...th, eta, ...(CLASSIC ? [q] : qL)];
    const dxe = new Float64Array(nlat), dxeE = new Float64Array(nlat + 1), dy = RE * dphi;
    for (let j = 0; j < nlat; j++) dxe[j] = RE * Math.max(cosc[j], Math.cos(60 * DEG)) * dlam;
    for (let j = 0; j <= nlat; j++) dxeE[j] = RE * Math.max(cose[j], Math.cos(60 * DEG)) * dlam;

    function levelTend(l, du, dv, dth) {
      const U = u[l], V = v[l], T = th[l], P = phi[l], Dl = D[l], HU = hU[l], HV = hV[l];
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon, on = o + nlon, ce = cose[j], cn = cose[j + 1], ic = 0.25 / cosc[j];
        for (let i = 0; i < nlon; i++) {
          const ip = i + 1 === nlon ? 0 : i + 1;
          const a = U[o + i], b = U[o + ip], c = V[o + i], d = V[on + i];
          K[o + i] = 0.25 * (a * a + b * b) + ic * (c * c * ce + d * d * cn);
        }
      }
      for (let j = 1; j < nlat; j++) {
        const o = j * nlon, os = o - nlon, r = 1 / (RE * cose[j]), cj = cosc[j], cs = cosc[j - 1];
        for (let i = 0; i < nlon; i++) {
          const im = i === 0 ? nlon - 1 : i - 1;
          Z[o + i] = fe[j] + r * ((V[o + i] - V[o + im]) / dlam - (U[o + i] * cj - U[os + i] * cs) / dphi);
        }
      }
      let sS = 0, sN = 0; const oN = (nlat - 1) * nlon;
      for (let i = 0; i < nlon; i++) { sS += U[i]; sN += U[oN + i]; }
      const zS = -2 * OMEGA - sS * RE * cosc[0] * dlam / capArea, zN = 2 * OMEGA + sN * RE * cosc[nlat - 1] * dlam / capArea;
      for (let i = 0; i < nlon; i++) { Z[i] = zS; Z[nlat * nlon + i] = zN; }
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon, on = o + nlon, os = o - nlon, ce = cose[j], cn = cose[j + 1], icj = 1 / cosc[j];
        const rx = 1 / (RE * cosc[j] * dlam), ry = 1 / (RE * dphi), rd = 1 / (RE * cosc[j]);
        for (let i = 0; i < nlon; i++) {
          const im = i === 0 ? nlon - 1 : i - 1, ip = i + 1 === nlon ? 0 : i + 1, k = o + i;
          const vb = 0.25 * ((V[o + im] * HV[o + im] + V[k] * HV[k]) * ce + (V[on + im] * HV[on + im] + V[on + i] * HV[on + i]) * cn) * icj; // the flow through the open faces is what turns
          du[k] = 0.5 * (Z[k] + Z[on + i]) * vb - (P[k] - P[o + im] + K[k] - K[o + im]) * rx;
          if (j > 0) {
            const ub = 0.25 * (U[k] * HU[k] + U[o + ip] * HU[o + ip] + U[os + i] * HU[os + i] + U[os + ip] * HU[os + ip]);
            dv[k] = -0.5 * (Z[k] + Z[o + ip]) * ub - (P[k] - P[os + i] + K[k] - K[os + i]) * ry;
          }
          const ue = U[o + ip] * HU[o + ip], uw = U[k] * HU[k], vs = V[k] * ce * HV[k], vn = V[on + i] * cn * HV[on + i]; // mass fluxes through the open part of each face
          Dl[k] = ((ue - uw) / dlam + (vn - vs) / dphi) * rd;
          const t = T[k];
          const fx = ue * 0.5 * (t + T[o + ip]) - uw * 0.5 * (t + T[o + im]);
          const fy = (j < nlat - 1 ? vn * 0.5 * (t + T[on + i]) : 0) - (j > 0 ? vs * 0.5 * (t + T[os + i]) : 0);
          dth[k] = -(fx / dlam + fy / dphi) * rd;
        }
      }
    }
    function lapC(a, out, nu) { // adds nu*laplacian(a) to out (cell-centred)
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon, rx = nu / (dxe[j] * dxe[j]), ry = nu / (cosc[j] * dy * dy), ce = cose[j], cn = cose[j + 1];
        for (let i = 0; i < nlon; i++) {
          const im = i === 0 ? nlon - 1 : i - 1, ip = i + 1 === nlon ? 0 : i + 1, k = o + i, c = a[k];
          let s = rx * (a[o + ip] - 2 * c + a[o + im]);
          if (j < nlat - 1) s += ry * cn * (a[k + nlon] - c);
          if (j > 0) s -= ry * ce * (c - a[k - nlon]);
          out[k] += s;
        }
      }
    }
    function lapE(a, out, nu) {
      for (let j = 1; j < nlat; j++) {
        const o = j * nlon, rx = nu / (dxeE[j] * dxeE[j]), ry = nu / (cose[j] * dy * dy), cs = cosc[j - 1], cn = cosc[j];
        for (let i = 0; i < nlon; i++) {
          const im = i === 0 ? nlon - 1 : i - 1, ip = i + 1 === nlon ? 0 : i + 1, k = o + i, c = a[k];
          out[k] += rx * (a[o + ip] - 2 * c + a[o + im]) + ry * (cn * (a[k + nlon] - c) - cs * (c - a[k - nlon]));
        }
      }
    }
    function hydro() { // geopotential on every level from the surface pressure and potential temperature
      const c2 = p.cExt * p.cExt;
      for (let k = 0; k < n; k++) phi[NB][k] = c2 * eta[k] + CP * th[NB][k] * (1 - PI1);
      for (let l = NB - 1; l >= 0; l--) {
        const a = CP * (PI[l + 1] - PIh[l]), b = CP * (PIh[l] - PI[l]), P = phi[l], Pb = phi[l + 1], Tb = th[l + 1], T = th[l];
        for (let k = 0; k < n; k++) P[k] = Pb[k] + a * Tb[k] + b * T[k];
      }
    }
    function tendencies(t) {
      hydro();
      for (let l = 0; l < NL; l++) { t[IV + l].fill(0); levelTend(l, t[l], t[IV + l], t[IT + l]); }
      for (let l = 0; l < NL; l++) { const Wl = W[l], Dl = D[l], Wa = l > 0 ? W[l - 1] : null; for (let k = 0; k < n; k++) Wl[k] = (Wa ? Wa[k] : 0) + Dl[k]; }
      { const Wb = W[NB], te = t[IE], r = 1 / NL; for (let k = 0; k < n; k++) te[k] = -r * Wb[k]; }
      // vertical advection of potential temperature (flux form, energy-consistent interface values)
      for (let l = 0; l < NL; l++) {
        const tt = t[IT + l], Wl = W[l], T = th[l];
        if (l === NB) { for (let k = 0; k < n; k++) tt[k] += Wl[k] * T[k]; }
        else {
          const Tb = th[l + 1], tb = t[IT + l + 1], a = wLo[l], b = wHi[l];
          for (let k = 0; k < n; k++) { const f = Wl[k] * (a * Tb[k] + b * T[k]); tt[k] += f; tb[k] -= f; }
        }
      }
      for (let l = 0; l < NL; l++) { const tt = t[IT + l], h = hC[l]; for (let k = 0; k < n; k++) tt[k] /= h[k]; } // flux divergence -> tendency of the thinner cell
      // vertical advection of momentum (upwind)
      for (let l = 0; l < NB; l++) {
        const Wl = W[l], Ua = u[l], Ub = u[l + 1], Va = v[l], Vb = v[l + 1], tua = t[l], tub = t[l + 1], tva = t[IV + l], tvb = t[IV + l + 1];
        for (let j = 0; j < nlat; j++) {
          const o = j * nlon, os = o - nlon;
          for (let i = 0; i < nlon; i++) {
            const im = i === 0 ? nlon - 1 : i - 1, k = o + i, d0 = Wl[k];
            const du_ = 0.5 * (d0 + Wl[o + im]), sh = Ub[k] - Ua[k];
            if (du_ > 0) tua[k] += du_ * sh; else tub[k] += du_ * sh;
            if (j > 0) {
              const dv_ = 0.5 * (d0 + Wl[os + i]), sv = Vb[k] - Va[k];
              if (dv_ > 0) tva[k] += dv_ * sv; else tvb[k] += dv_ * sv;
            }
          }
        }
      }
      // moisture, upwind
      for (let m = 0; m < NQ; m++) {
        const l = CLASSIC ? NB : m, Q = qL[l], Ul = u[l], Vl = v[l], HU = hU[l], HV = hV[l], HC = hC[l], tq = t[IQ + m], Wl = W[l], Wa = l > 0 ? W[l - 1] : null, Qa = l > 0 ? qL[l - 1] : null, Qb = l < NB ? qL[l + 1] : null;
        for (let j = 0; j < nlat; j++) {
          const o = j * nlon, on = o + nlon, os = o - nlon, rd = 1 / (RE * cosc[j]), ce = cose[j], cn = cose[j + 1];
          for (let i = 0; i < nlon; i++) {
            const im = i === 0 ? nlon - 1 : i - 1, ip = i + 1 === nlon ? 0 : i + 1, k = o + i;
            const ue = Ul[o + ip] * HU[o + ip], uw = Ul[k] * HU[k], vs = Vl[k] * ce * HV[k], vn = Vl[on + i] * cn * HV[on + i], qc = Q[k];
            const fx = ue * (ue > 0 ? qc : Q[o + ip]) - uw * (uw > 0 ? Q[o + im] : qc);
            const fy = (j < nlat - 1 ? vn * (vn > 0 ? qc : Q[on + i]) : 0) - (j > 0 ? vs * (vs > 0 ? Q[os + i] : qc) : 0);
            let s = -(fx / dlam + fy / dphi) * rd;
            if (CLASSIC) { const d0 = Wa[k]; s += Wl[k] * qc - (d0 > 0 ? d0 * qc : 0); } // vapour leaving upward is rained out by the physics
            else {
              const wb = Wl[k]; s += wb * (Qb && wb > 0 ? Qb[k] : qc);
              if (Wa) { const wa = Wa[k]; s -= wa * (wa > 0 ? qc : Qa[k]); }
            }
            tq[k] = s / HC[k];
          }
        }
      }
      for (let l = 0; l < NL; l++) { lapC(u[l], t[l], NU); lapE(v[l], t[IV + l], NU); lapC(th[l], t[IT + l], NU); }
      for (let m = 0; m < NQ; m++) lapC(CLASSIC ? q : qL[m], t[IQ + m], NU);
      for (let f = 0; f < NT; f++) { const isV = f >= IV && f < IT; filt(t[f], isV ? wE : wC, isV ? nlat + 1 : nlat); }
    }
    function dynStep() {
      const t = tC; tC = tB; tB = tA; tA = t;
      tendencies(tA);
      let a = dt, b = 0, c = 0;
      if (nstep === 1) { a = 1.5 * dt; b = -0.5 * dt; }
      else if (nstep > 1) { a = 23 / 12 * dt; b = -16 / 12 * dt; c = 5 / 12 * dt; }
      for (let f = 0; f < NT; f++) {
        const x = prog[f], fa = tA[f], fb = tB[f], fcc = tC[f];
        for (let k = 0, m = x.length; k < m; k++) x[k] += a * fa[k] + b * fb[k] + c * fcc[k];
      }
      for (let l = 0; l < NL; l++) for (let i = 0; i < nlon; i++) { v[l][i] = 0; v[l][nlat * nlon + i] = 0; }
      for (let m = 0; m < NQ; m++) { const Q = CLASSIC ? q : qL[m]; for (let k = 0; k < n; k++) if (Q[k] < 0) Q[k] = 0; }
    }

    // ---- physics -------------------------------------------------------------------------
    const albO = new Float64Array(nlat), hemiW = new Float64Array(nlat), sol = new Float64Array(nlat);
    for (let j = 0; j < nlat; j++) {
      albO[j] = p.albOcean0 + p.albLatK * p.albOcean2 * 0.5 * (3 * sinc[j] * sinc[j] - 1);
      hemiW[j] = 0.5 * (1 + Math.tanh(lat[j] / (15 * DEG)));
    }
    let tN = 15, tS = 15;
    const precip = F(), evap = F(), cloud = F(), TaC = F(), taux = F(), tauy = F(), olrF = F(), asrF = F(), netSfc = F();
    const sol2 = F(), lamC = new Float64Array(nlon), muBar = new Float64Array(nlat).fill(0.5);
    for (let i = 0; i < nlon; i++) lamC[i] = -Math.PI + (i + 0.5) * dlam;
    const M0 = (function () { const e = p.ecc, v0 = -p.peri * DEG, E0 = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(v0 / 2), Math.sqrt(1 + e) * Math.cos(v0 / 2)); return E0 - e * Math.sin(E0); })();
    const orb = { ls: 0, dec: 0, r: 1, phase: 0 };
    let sunLon = 0, sunT = 0, oblNow = p.obliquity, solS = p.S0;
    function setRotation() {
      const f = Math.min(1, Math.max(0, time / (p.rotRampYr * yearSec)));
      rotNow = p.rotDays * Math.pow(p.rotEnd / p.rotDays, f);
      OMEGA = 2 * Math.PI / (rotNow * 86400); rotRev++;
      for (let j = 0; j < nlat; j++) fc[j] = 2 * OMEGA * sinc[j];
      for (let j = 0; j <= nlat; j++) fe[j] = 2 * OMEGA * Math.sin(late[j]);
      solarDay = Math.abs(OMEGA - nOrb) > 1e-12 ? 2 * Math.PI / Math.abs(OMEGA - nOrb) / 86400 : Infinity;
      diurnal = solarDay > 2 || !!p.dayNight;
    }
    function setSolar() {
      sunLon -= (OMEGA - nOrb) * (time - sunT); sunT = time; // substellar longitude, integrated so that a changing spin does not make it jump
      if (rotVaries) setRotation();
      // obliquity cycle: the tilt swings by oblAmp around its set value with a period of oblPeriodYr years
      oblNow = Math.min(90, Math.max(0, p.obliquity + (p.oblAmp ? p.oblAmp * Math.sin(2 * Math.PI * time / (p.oblPeriodYr * yearSec)) : 0)));
      orb.obl = oblNow; orb.rotDays = p.locked ? p.yearDays : rotNow;
      const e = p.ecc, tOrb = p.fixSeason != null ? p.fixSeason * yearSec : time, M = M0 + nOrb * tOrb;
      let Ea = M; for (let it = 0; it < 8; it++) Ea -= (Ea - e * Math.sin(Ea) - M) / (1 - e * Math.cos(Ea));
      const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(Ea / 2), Math.sqrt(1 - e) * Math.cos(Ea / 2)), Ls = nu + p.peri * DEG;
      const rr = 1 - e * Math.cos(Ea), S = p.S0 / (rr * rr);
      orb.ls = ((Ls / DEG) % 360 + 360) % 360; orb.dec = Math.asin(Math.sin(oblNow * DEG) * Math.sin(Ls)) / DEG; orb.r = rr; orb.phase = ((tOrb / yearSec) % 1 + 1) % 1;
      solS = S;
      if (!diurnal) {
        const dc = Math.asin(Math.sin(oblNow * DEG) * Math.sin(Ls));
        for (let j = 0; j < nlat; j++) { const s = EBM.insolation(S, oblNow, lat[j], Ls / (2 * Math.PI)); sol[j] = s;
          const x = -Math.tan(lat[j]) * Math.tan(dc), h0 = x >= 1 ? 0 : x <= -1 ? Math.PI : Math.acos(x); muBar[j] = h0 > 0 ? Math.min(1, Math.max(0.05, s * Math.PI / (S * h0))) : 0.05; /* daytime-mean height of the star */ for (let i = 0; i < nlon; i++) sol2[j * nlon + i] = s; }
        return;
      }
      const dec = Math.asin(Math.sin(oblNow * DEG) * Math.sin(Ls)), sd = Math.sin(dec), cd = Math.cos(dec);
      const lamS = p.locked ? 0 : sunLon - (OMEGA - nOrb) * solLead;
      for (let j = 0; j < nlat; j++) {
        let m = 0;
        for (let i = 0; i < nlon; i++) { const cz = sinc[j] * sd + cosc[j] * cd * Math.cos(lamC[i] - lamS), v = cz > 0 ? S * cz : 0; sol2[j * nlon + i] = v; m += v; }
        sol[j] = m / nlon;
      }
    }
    const cT = new Float64Array(NL), cQ = new Float64Array(NL), cZ = new Float64Array(NL), cD = new Float64Array(NL);
    // ---- banded radiation: called every radHours for every column; between calls the layer heating rates, the share of
    // sunlight reaching the surface and the downward longwave are held, and the surface longwave is linearised about the surface temperature
    const BAND = p.radScheme === 'banded' && !CLASSIC && !!Rad && !!RadCoef;
    const radH = [], wBar = [], radSw = F(), radL0 = F(), radKl = F(), radTs = F(), cldTot = F(), radEvery = Math.max(1, Math.round(p.radHours * 3600 / dt));
    // The radiation works on at least 16 layers: each model level is split into RS sublayers, with temperature linear and
    // humidity log-linear between level centres (each level keeps its mean humidity). Thick layers otherwise emit from
    // too high and too cold: 15 W m-2 too little outgoing heat with 4 levels, 5 with 8.
    const RS = Math.max(1, Math.ceil(16 / NL)), NR = NL * RS, rpT = new Float64Array(NL), rpQ = new Float64Array(NL), subQ = new Float64Array(RS);
    function radProfile(k, c) {
      for (let l = 0; l < NL; l++) { rpT[l] = th[l][k] * PI[l]; rpQ[l] = Math.log(Math.max(qL[l][k], 1e-7) * p.h2oScale); }
      for (let l = 0; l < NL; l++) {
        let m = 0;
        for (let i = 0; i < RS; i++) { const x = (i + 0.5) / RS - 0.5, nb = x < 0 ? Math.max(l - 1, 0) : Math.min(l + 1, NL - 1), a = Math.abs(x);
          c.T[l * RS + i] = rpT[l] + (rpT[nb] - rpT[l]) * a; subQ[i] = Math.exp(rpQ[l] + (rpQ[nb] - rpQ[l]) * a); m += subQ[i]; }
        m = Math.exp(rpQ[l]) * RS / m;
        for (let i = 0; i < RS; i++) c.q[l * RS + i] = subQ[i] * m;
      }
    }
    let radCol = null, radIn = null, aerSpec = null;
    if (BAND) {
      for (let l = 0; l < NL; l++) { radH.push(F()); wBar.push(F()); }
      radCol = Rad.create(RadCoef, NR);
      const pl = new Float64Array(NR), dpl = new Float64Array(NR).fill(PS / NR), o3 = new Float64Array(NR), aer = new Float64Array(NR);
      for (let l = 0; l < NR; l++) { pl[l] = (l + 0.5) / NR * PS; o3[l] = p.o3Scale * Rad.o3Layer(l * PS / NR, (l + 1) * PS / NR); }
      aerSpec = Rad.AEROSOLS[p.aerType];
      if (aerSpec && aerSpec.om && p.aerTau > 0) {
        let s = 0; for (let l = 0; l < NR; l++) { aer[l] = Math.max(0, Math.min((l + 1) / NR, aerSpec.bot) - Math.max(l / NR, aerSpec.top)); s += aer[l]; }
        for (let l = 0; l < NR; l++) aer[l] *= p.aerTau / (s || 1);
      } else aerSpec = null;
      radIn = { p: pl, dp: dpl, T: new Float64Array(NR), q: new Float64Array(NR), o3, Ts: 288, Tair: 288, mu: 0.5, S: 0, albVis: 0.06, albNir: 0.06,
        co2: 0, ch4: 0, g: G, ray: p.rayScale, mw: 287 / RD, cf: new Float64Array(NR), lwp: new Float64Array(NR), iwp: new Float64Array(NR), sfrac: Rad.starBands(RadCoef, p.starTeff),
        aer: aerSpec ? { tau: aer, om: aerSpec.om, g: aerSpec.g, ang: aerSpec.ang, lw: aerSpec.lw } : null };
    }
    // What the chosen methane, ozone, water-vapour scaling and aerosol do to the energy budget, from the banded code on one
    // reference column (global-mean profile, 35% low cloud) against the same column with the default composition.
    // The simple scheme applies these as offsets: lw to the outgoing heat, alb to the planetary albedo, atm to the share
    // of sunlight absorbed in the air. CO2 keeps its own logarithmic formula there. The banded scheme does the real thing.
    const gasF = { lw: 0, alb: 0, atm: 0, sfc: 0, applied: false };
    if (Rad && RadCoef) {
      const N = 12, col = Rad.create(RadCoef, N), T = new Float64Array(N), qv = new Float64Array(N), pp = new Float64Array(N), cf = new Float64Array(N), lwp = new Float64Array(N);
      const spec = Rad.AEROSOLS[p.aerType], hasA = spec && spec.om && p.aerTau > 0, tau = new Float64Array(N), o3a = new Float64Array(N), o3b = new Float64Array(N); let s = 0;
      for (let l = 0; l < N; l++) {
        const sg = (l + 0.5) / N; pp[l] = sg * PS; T[l] = Math.max(215, 288 * Math.pow(sg, 0.19)); qv[l] = Math.max(3e-6, 0.7 * qsat(T[l], pp[l]) * Math.pow(sg, 1.5));
        o3a[l] = Rad.o3Layer(l * PS / N, (l + 1) * PS / N); o3b[l] = p.o3Scale * o3a[l];
        if (hasA) { tau[l] = Math.max(0, Math.min((l + 1) / N, spec.bot) - Math.max(l / N, spec.top)); s += tau[l]; }
      }
      for (let l = 0; l < N; l++) tau[l] *= p.aerTau / (s || 1);
      cf[Math.round(0.8 * N - 0.5)] = 0.35; lwp[Math.round(0.8 * N - 0.5)] = 80;
      const S = 0.5 * p.S0, base = { p: pp, dp: new Float64Array(N).fill(PS / N), T, Ts: 288, Tair: 288, mu: 0.5, S, albVis: 0.08, albNir: 0.06, co2: Math.max(p.co2, 1e-6) * 280e-6, g: G, ray: p.rayScale, mw: 287 / RD,
        cf, lwp, iwp: new Float64Array(N), sfrac: Rad.starBands(RadCoef, p.starTeff) };
      const run = (o) => { const r = col.column(Object.assign({}, base, o)); return { olr: r.olr, up: r.swUpTop, sfc: r.swSfc }; };
      const a = run({ q: qv, ch4: 0.8e-6, o3: o3a, aer: null }), b = run({ q: qv.map(x => x * p.h2oScale), ch4: Math.max(p.ch4ppm, 1e-4) * 1e-6, o3: o3b, aer: hasA ? { tau, om: spec.om, g: spec.g, ang: spec.ang, lw: spec.lw } : null });
      gasF.lw = a.olr - b.olr; gasF.alb = S > 0 ? (b.up - a.up) / S : 0; gasF.atm = S > 0 ? (1 - b.sfc / (S - b.up)) - (1 - a.sfc / (S - a.up)) : 0; // a starless planet has no sunlight to change gasF.sfc = 0.5 * (b.sfc - a.sfc); // sfc: W m-2 of sunlight at the surface, day-night mean
      gasF.applied = !BAND;
      if (!BAND) { for (let j = 0; j < nlat; j++) albO[j] += gasF.alb; p.swAtm = Math.min(0.9, Math.max(0.05, p.swAtm + gasF.atm)); }
    }
    const gasLw = BAND ? 0 : gasF.lw;
    const SIGMA = 5.670374e-8;
    function radSfc(c, k, j) { // sun angle and the surface's visible and near-infrared albedo for the banded scheme
      const S = sol2[k], ICEA = BIOMES[1];
      c.mu = diurnal ? Math.max(S / Math.max(solS, 1), 0.02) : muBar[j];
      let av = p.oceanAlb, an = p.oceanAlb;
      if (geo[k] === LAND) {
        const b = BIOMES[p.vegFeedback && biome[k] > 1 ? biome[k] : 5], fs = p.snowAlb * snow[k] / (snow[k] + p.snowRamp), dv = p.vegDyn > 0 && p.vegFeedback && vegOn;
        const bv = dv ? vegV[k] : b.vis, bn = dv ? vegN[k] : b.nir;
        av = bv + (ICEA.vis - bv) * fs; an = bn + (ICEA.nir - bn) * fs;
      } else if (E[k] < 0) { const f = Math.min(1, -E[k] / LF / p.iceRamp); av += (ICEA.vis - av) * f; an += (ICEA.nir - an) * f; }
      else if (S > 0) { av = an = Math.min(0.4, p.oceanAlb * 0.5 + 0.02 / (c.mu + 0.1)); }
      c.albVis = av; c.albNir = an;
    }
    const rAv = F(), rAn = F(), rMu = F();
    function gpuRadPre() { const c = { mu: 0, albVis: 0, albNir: 0 }; for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) { const k = j * nlon + i; radSfc(c, k, j); rAv[k] = c.albVis; rAn[k] = c.albNir; rMu[k] = c.mu; } }
    // the air above the weather layer passed through a colder level than any the model has and was dried there: its
    // rain-out humidity falls from 1 at sigma 0.3 to stratRH at sigma 0.1
    const satTop = new Float64Array(NL); for (let l = 0; l < NL; l++) satTop[l] = CLASSIC ? 1 : p.stratRH + (1 - p.stratRH) * Math.min(1, Math.max(0, (sig[l] - 0.1) / 0.2));
    let cldLev = 0; for (let l = 1; l < NL; l++) if (Math.abs(sig[l] - 0.7) < Math.abs(sig[cldLev] - 0.7)) cldLev = l; // level nearest 700 hPa
    function radStep() {
      const c = radIn, hk = G / (CP * PS / NL);
      const wRel = Math.min(1, p.radHours / 6), wSc = PS / NL / p.cldOmega;
      c.co2 = Math.max(p.co2, 1e-6) * 280e-6; c.ch4 = Math.max(p.ch4ppm, 1e-4) * 1e-6;
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i, S = sol2[k], ts = Ts[k] + 273.15;
        const conv = p.cldConv * Math.min(1, precip[k] * 86400 / 10);
        for (let l = 0; l < NL; l++) wBar[l][k] += wRel * (W[l][k] - wBar[l][k]);
        let tot = 1; radProfile(k, c);
        const cLow = Math.min(p.cldMax, Math.max(0.05, p.cldLow + p.cldStab * (th[cldLev][k] - ts - p.cldLts)));
        for (let l = 0; l < NL; l++) {
          const Tl_ = th[l][k] * PI[l], qs = qsat(Tl_, sig[l] * PS), rh = qs > 1e-30 ? qL[l][k] / Math.max(qs * satIce(Tl_) * satTop[l], 1e-30) : 0;
          let cf = 0;
          if (sig[l] > 0.12) {
            const x = 1 - Math.sqrt(1 - Math.min(1, Math.max(0, (rh - p.cldRH) / (1 - p.cldRH)))), up = Math.min(1, Math.max(0, 0.5 * (wBar[l][k] + wBar[l ? l - 1 : 0][k]) * wSc)), c0 = sig[l] > 0.75 ? cLow : p.cldBack;
            cf = x * (c0 + (p.cldMax - c0) * up); if (sig[l] > 0.3 && sig[l] < 0.92) cf = Math.max(cf, conv); }
          let thin = 1; // layers overlap randomly, so thinner layers each hold less cover: total cover and water then do not depend on the layer count
          if (cf > 0 && NR !== 8) { const c8 = cf; cf = 1 - Math.pow(1 - c8, 8 / NR); thin = c8 / Math.max(cf, 1e-6); }
          const w = cf > 0 ? Math.min(p.cldCap, thin * p.cldWater * qs * PS / NR / G * 1000) : 0;
          for (let i = 0; i < RS; i++) { const r = l * RS + i, fi = Math.min(1, Math.max(0, (263 - c.T[r]) / 25)); c.cf[r] = cf; c.lwp[r] = w * (1 - fi); c.iwp[r] = w * fi * 0.5; tot *= 1 - cf; }
        }
        cldTot[k] = 1 - tot;
        c.Ts = ts; c.Tair = TaC[k] + 273.15; c.S = S;
        radSfc(c, k, j);
        const o = radCol.column(c);
        for (let l = 0; l < NL; l++) { let h = 0; for (let i = 0; i < RS; i++) h += o.heat[l * RS + i]; radH[l][k] = h * hk; }
        radSw[k] = S > 0 ? o.swSfc / S : 0;
        const kl = 4 * SIGMA * ts * ts * ts;
        radKl[k] = kl; radTs[k] = Ts[k]; radL0[k] = SIGMA * ts * ts * ts * ts - o.lwDnSfc - kl * Ts[k];
        olrF[k] = o.olr; asrF[k] = S - o.swUpTop;
      }
    }
    // Cloud radiative effect per cell for the page: at each picture one column in 24 are run again without
    // their clouds and compared with the last radiation call; each cell keeps a mean of its last 20 or so samples.
    const creS = F(), creL = F(), creC = new Uint16Array(n); let crePh = 0;
    function creUpdate() {
      if (!BAND || !radIn) return;
      const c = radIn, cf0 = c.cf.slice();
      c.co2 = Math.max(p.co2, 1e-6) * 280e-6; c.ch4 = Math.max(p.ch4ppm, 1e-4) * 1e-6;
      for (let k = crePh; k < n; k += 24) {
        const j = Math.floor(k / nlon);
        radProfile(k, c); c.cf.fill(0);
        c.Ts = Ts[k] + 273.15; c.Tair = TaC[k] + 273.15; c.S = sol2[k]; radSfc(c, k, j);
        const o = radCol.column(c), w = 1 / Math.min(++creC[k], 20);
        creS[k] += w * (asrF[k] - (c.S - o.swUpTop) - creS[k]); creL[k] += w * (o.olr - olrF[k] - creL[k]);
      }
      c.cf.set(cf0); crePh = (crePh + 7) % 24; // 7 steps through all 24 phases, so neighbouring columns are not always sampled together
    }
    function creGlobal() {
      let w = 0, a = 0, b = 0;
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) { const k = j * nlon + i; if (creC[k]) { w += cosc[j]; a += cosc[j] * creS[k]; b += cosc[j] * creL[k]; } }
      return w > 0 ? { sw: a / w, lw: b / w } : null;
    }
    // diagnostic: the present state without clouds, against the last radiation call. Global means, W m-2
    function radCRE() {
      if (!BAND) return null;
      const c = radIn, cf0 = c.cf.slice(); let w = 0, oc = 0, ac = 0, oa = 0, aa = 0, cl = 0;
      c.co2 = Math.max(p.co2, 1e-6) * 280e-6; c.ch4 = Math.max(p.ch4ppm, 1e-4) * 1e-6;
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i;
        radProfile(k, c); c.cf.fill(0);
        c.Ts = Ts[k] + 273.15; c.Tair = TaC[k] + 273.15; c.S = sol2[k]; radSfc(c, k, j);
        const o = radCol.column(c);
        w += cosc[j]; oc += cosc[j] * o.olr; ac += cosc[j] * (c.S - o.swUpTop); oa += cosc[j] * olrF[k]; aa += cosc[j] * asrF[k]; cl += cosc[j] * cldTot[k];
      }
      c.cf.set(cf0);
      return { olrClear: oc / w, asrClear: ac / w, olr: oa / w, asr: aa / w, lwCRE: (oc - oa) / w, swCRE: (aa - ac) / w, cloud: cl / w };
    }
    function physics() {
      if (BAND && nstep % radEvery === 0) radStep();
      const Abase = p.A - 5.35 * Math.log(Math.max(p.co2, 1e-6)) - gasLw, olrCold = (p.A - 80 * p.B) * Math.max(0.2, Abase / p.A);
      const U1 = u[NB], V1 = v[NB], U0 = u[0], V0 = v[0], wm = p.windMax, T0 = th[0], T1 = th[NB], D0 = D[0];
      const near = (1 - sig[NB]) / 0.25, qSR = 1 - (1 - p.qSurfRatio) * near, wF = 1 - (1 - p.windFrac) * near; // bottom level -> near-surface ratios
      const rb = (p.radLow - 0.5) * 8, ra = 1 - rb / 2, rst = Math.min(1, dt / (p.tauStrat * 86400));
      const kmix = Math.min(0.25, p.mixDepth * p.mixDepth * NL * NL * dt / (p.tauMix * 86400)), LC = LV / CP, dmin = p.dthMinLev / (PIC1 - PIC0);
      const dmax = p.dthInv / (PIC1 - PIC0), rinv = Math.min(0.5, dt / (p.tauInv * 86400));
      let NS = 0; for (let l = 0; l < NL; l++) if (sig[l] >= 0.8) NS++; NS = Math.max(NS, 1); // convective source layer
      const rc = Math.min(1, dt / (p.tauConv * 3600)), hc = dt / (CP * MASS);
      const kO = 1 / (1 + dt / (p.tauDragOcean * 86400)), lapse = p.lapse * G / 9.81 * 1004 / CP, Hq = p.oroScale * 9.81 / G;
      let sn = 0, ss = 0, sw = 0;
      const pe = 1 - Math.exp(-dt / (2 * 86400));
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon;
        const Aeff = Abase + (p.B - p.Blocal) * (hemiW[j] * tN + (1 - hemiW[j]) * tS);
        for (let i = 0; i < nlon; i++) {
          const ip = i + 1 === nlon ? 0 : i + 1, k = o + i;
          let t1 = T1[k], t0 = T0[k], qq = q[k], pr = 0;
          const S = sol2[k], zs = elev[k];
          const Tk1 = t1 * PI1, ta = Tk1 + p.sfcLapse * t1 * (1 - PI1) - 273.15 - lapse * zs;
          const uc = 0.5 * (U1[k] + U1[o + ip]) * wF, vc = 0.5 * (V1[k] + V1[k + nlon]) * wF;
          const ws = Math.sqrt(uc * uc + vc * vc + p.gust * p.gust);
          const ch = RHO_A * p.Cd * ws, land = geo[k] === LAND, sf = 1 - p.swAtm;
          // outgoing longwave: linear fit near Earth temperatures, T^4 floor so that very cold air still radiates
          const olr = Math.max(Aeff + p.Blocal * ta, olrCold * Math.pow(Math.max(ta + 273.15, 1) / 193.15, 4));
          const kl = BAND ? radKl[k] : p.lwK, lw0 = BAND ? radL0[k] + kl * ta : p.lw0 * Math.min(1, olr / 100), gf = p.geoFlux;
          let ts, alb, ev = 0, fl, iceF = 0, fsn = 0, swS = BAND ? radSw[k] * S : 0; // swS: sunlight absorbed by the surface (banded scheme)
          const lwc = kl + ch * CP;
          if (land) {
            ts = Tl[k];
            const fs = fsn = snow[k] / (snow[k] + p.snowRamp), a0 = Math.min(albO[j] + albL[k], p.albIce);
            const fd = Math.min(1, snow[k] / p.snowDeep); // deep lasting snow buries everything and stays clean: ice-sheet albedo
            alb = a0 + (p.albIce + (p.albSheet - p.albIce) * fd - a0) * fs * (p.snowAlb + (1 - p.snowAlb) * fd);
            const beta = Math.min(1, Wsoil[k] / (0.75 * p.soilMax)) * (1 - fs) + fs, gd = p.landK * (ts - Td[k]);
            { const qs0 = qsat(ts + 273.15, PS); ev = ch * beta * Math.max(0, qs0 - Math.max(qq / qSR, 0.5 * p.blRH * qs0)); }
            fl = lw0 + lwc * (ts - ta);
            if (!BAND) swS = sf * S * (1 - alb);
            Tl[k] = ts + dt / CT * (swS - fl - LV * ev - gd + gf); Td[k] += dt / CD * gd;
          } else if (E[k] >= 0) {
            ts = p.Tf + E[k] / Co; alb = albO[j];
            { const qs0 = qsat(ts + 273.15, PS); ev = ch * Math.max(0, qs0 - Math.max(qq / qSR, p.blRH * qs0)); }
            fl = lw0 + lwc * (ts - ta);
            if (!BAND) swS = sf * S * (1 - alb);
            E[k] += dt * (swS - fl - LV * ev + gf);
          } else {
            const h = -E[k] / LF, f = Math.min(1, h / p.iceRamp);
            iceF = f;
            alb = albO[j] + (Math.max(p.albIce, albO[j]) - albO[j]) * f;
            const kap = p.kIce / Math.max(h, 0.05);
            if (!BAND) swS = sf * S * (1 - alb);
            ts = (swS - lw0 + lwc * ta + kap * p.Tf) / (lwc + kap);
            if (ts > 0) ts = 0;
            fl = lw0 + lwc * (ts - ta);
            E[k] += dt * (swS - fl + gf);
          }
          Ts[k] = ts; TaC[k] = ta;
          netSfc[k] = swS - fl - LV * ev;
          if (!BAND) { asrF[k] = S * (1 - alb); olrF[k] = olr; }
          // atmosphere: surface fluxes and longwave cooling
          const rad = 0.5 * (olr - p.swAtm * S * (1 - alb));
          let qs;
          if (CLASSIC) {
            let Tl1 = Tk1 + hc * (fl - 2 * p.radLow * rad), Tu = t0 * PI0 - hc * 2 * (1 - p.radLow) * rad;
            qq += ev * dt / MASS;
            if (zs > 0) { // upslope flow rains out on the windward side of mountains
              const w = uc * dzdx[k] + vc * dzdy[k];
              if (w > 0) { const dq = qq * Math.min(0.5, w * dt / Hq); qq -= dq; pr += dq; Tl1 += LV * dq / CP; }
            }
            // large-scale ascent: vapour carried into the upper level condenses
            const d0 = D0[k];
            if (d0 > 0) {
              const dq = d0 * qq * dt;
              pr += dq;
              Tu += p.ascentEff * LV * dq / CP; Tl1 += (1 - p.ascentEff) * LV * dq / CP;
            }
            t0 = Tu / PI0; t1 = Tl1 / PI1;
            // moist convection
            const I = LV * qq / (CP * PIM) - (t0 - t1);
            if (I > 0) {
              const dq = Math.min(0.5 * qq, rc * I * CP * PIM / (2 * LV));
              qq -= dq; pr += dq; t0 += LV * dq / (CP * PI0);
            }
            if (t0 < t1 + p.dthMin) { const d = t1 + p.dthMin - t0; t0 += d * PI1 / (PI0 + PI1); t1 -= d * PI0 / (PI0 + PI1); }
            // large-scale condensation
            const T1k = t1 * PI1, qs_ = qsat(T1k, 0.75 * PS);
            if (qq > qs_) {
              const dq = (qq - qs_) / (1 + LV * LV * qs_ / (CP * RV * T1k * T1k));
              qq -= dq; pr += dq; t1 += LV * dq / (CP * PI1);
            }
            T0[k] = t0; T1[k] = t1; q[k] = qq; qs = qs_;
          } else {
            // ---- multi-level column --------------------------------------------------------
            for (let l = 0; l < NL; l++) { cT[l] = th[l][k] * PI[l]; cQ[l] = qL[l][k]; }
            // radiation: the column total is the fitted OLR minus absorbed sunlight; cooling is weighted toward the lower levels,
            // and levels colder than the radiative skin temperature are warmed at the expense of the rest of the column
            if (BAND) { // layer heating from the banded scheme (it already holds the surface's longwave); the surface adds sensible heat
              for (let l = 0; l < NL; l++) cT[l] += radH[l][k] * dt;
              cT[NB] += hc * (ch * CP * (ts - ta) + kl * (ts - radTs[k]));
            } else {
            const R = 2 * rad, tst = p.tStrat * Math.sqrt(Math.sqrt(Math.max(olr, 0) / 240));
            let H = 0;
            for (let l = 0; l < NL; l++) if (cT[l] < tst) { const h = (tst - cT[l]) * rst; cT[l] += h; H += h; }
            for (let l = 0; l < NL; l++) cT[l] -= (hc * R + H) * (ra + rb * sig[l]) / NL;
            cT[NB] += hc * fl;
            }
            cQ[NB] += ev * dt / MASS;
            if (zs > 0) {
              const w = uc * dzdx[k] + vc * dzdy[k];
              if (w > 0) { const dq = cQ[NB] * Math.min(0.5, w * dt / Hq); cQ[NB] -= dq; pr += dq; cT[NB] += LC * dq; }
            }
            // boundary-layer mixing of moisture
            for (let l = NB - 1; l >= 0 && sig[l] > 0.7; l--) { const d = kmix * (cQ[l + 1] - cQ[l]); cQ[l] += d; cQ[l + 1] -= d; }
            // moist convection: air from the source layer rises while its moist static energy exceeds the saturation value aloft
            {
              let hs = 0, qsum = 0, z = 0;
              cZ[NB] = 0;
              for (let l = NB - 1; l >= 0; l--) { z += cT[l + 1] / PI[l + 1] * (PI[l + 1] - PIh[l]) + cT[l] / PI[l] * (PIh[l] - PI[l]); cZ[l] = z; }
              for (let l = NB; l > NB - NS; l--) { hs += cT[l] + cZ[l] + LC * cQ[l]; qsum += cQ[l]; }
              hs /= NS;
              let need = 0, top = NB - NS + 1;
              for (let l = NB - NS; l >= 0; l--) {
                const T = cT[l], qsl = qsat(T, sig[l] * PS), B = hs - (T + cZ[l] + LC * qsl);
                if (B <= 0) break;
                const dT = 0.5 * rc * B / (1 + LC * LV * qsl / (RV * T * T));
                cD[l] = dT; need += dT; top = l;
              }
              if (need > 0 && qsum > 0) {
                const f = Math.min(1, 0.5 * qsum * LC / need), dq = f * need / LC;
                for (let l = NB - NS; l >= top; l--) cT[l] += f * cD[l];
                for (let l = NB; l > NB - NS; l--) cQ[l] -= dq * cQ[l] / qsum;
                pr += dq;
                // the air that rose sinks again between the clouds: each layer up to the cloud top takes the drier air of the
                // layer above, and the cloud top receives the saturated outflow (its water comes off the rain, with its heat)
                if (p.convDry > 0 && top < NB - NS + 1) {
                  const M = Math.min(0.5, p.convDry * NS * dq / qsum), det = Math.min(M * p.rhCrit * satIce(cT[top]) * satTop[top] * qsat(cT[top], sig[top] * PS), 0.5 * dq);
                  for (let l = NB - NS + 1; l > top; l--) { const fl = M * cQ[l - 1]; cQ[l] += fl; cQ[l - 1] -= fl; }
                  cQ[top] += det; pr -= det; cT[top] -= LC * det;
                }
              }
            }
            // minimum stratification (unresolved dry and shallow mixing), conserving enthalpy
            for (let it = 0; it < 2; it++) for (let l = NB - 1; l >= 0; l--) {
              const d = cT[l + 1] / PI[l + 1] + dmin * (PI[l + 1] - PI[l]) - cT[l] / PI[l];
              if (d > 0) { const w = d / (PI[l] + PI[l + 1]); cT[l] += w * PI[l + 1] * PI[l]; cT[l + 1] -= w * PI[l] * PI[l + 1]; }
            }
            for (let l = NB - 1; l >= 0 && sig[l] > 0.4; l--) { // radiative and turbulent coupling limits lower-tropospheric inversions
              const d = cT[l] / PI[l] - cT[l + 1] / PI[l + 1] - dmax * (PI[l + 1] - PI[l]);
              if (d > 0) { const w = rinv * d / (PI[l] + PI[l + 1]); cT[l] -= w * PI[l + 1] * PI[l]; cT[l + 1] += w * PI[l] * PI[l + 1]; }
            }
            // large-scale condensation
            for (let l = 0; l < NL; l++) {
              const T = cT[l], qsl = qsat(T, sig[l] * PS);
              const qc = p.rhCrit * satIce(T) * satTop[l] * qsl; // a grid cell rains before its mean humidity reaches saturation, since part of it is already saturated
              if (cQ[l] > qc) { const dq = (cQ[l] - qc) / (1 + p.rhCrit * LC * LV * qsl / (RV * T * T)); cQ[l] -= dq; pr += dq; cT[l] += LC * dq; }
              if (l === LQ) qs = qsl;
              th[l][k] = cT[l] / PI[l]; qL[l][k] = cQ[l];
            }
            qq = cQ[LQ];
          }
          const P = pr * MASS / dt; // kg m-2 s-1
          if (land) { // snow: sublimation, snowfall below freezing (its freezing heat goes to the ground), melt at 0 C
            let sn = snow[k], tl = Tl[k]; const evS = Math.min(ev * fsn, sn / dt), fall = ta < 0 ? dt * P : 0;
            sn += fall - dt * evS; tl += LF_W * (fall - dt * evS) / CT;
            const m = tl > 0 ? Math.min(sn, CT * tl / LF_W) : 0; sn -= m; tl -= m * LF_W / CT;
            snow[k] = Math.min(sn, p.snowMax); Tl[k] = tl;
            Wsoil[k] = Math.min(p.soilMax, Math.max(0, Wsoil[k] + dt * (P - ev + evS) - fall + m));
          }
          precip[k] += pe * (P - precip[k]); evap[k] += pe * (ev - evap[k]);
          const rh = qs > 1e-30 ? Math.min(1, qq / qs) : 0;
          if (BAND) cloud[k] = cldTot[k]; else cloud[k] += 0.02 * (Math.min(1, Math.max(0, (rh - 0.6) / 0.4) * 0.6 + Math.min(1, P * 86400 / 12) * 0.7) - cloud[k]);
          const st = RHO_A * p.Cd * ws * (1 - iceF);
          taux[k] = st * uc; tauy[k] = st * vc;
          if (j < nlat / 2) ss += ta * cosc[j]; else sn += ta * cosc[j];
          if (j < nlat / 2) sw += cosc[j];
        }
      }
      tN = sn / sw; tS = ss / sw;
      // surface drag
      for (let l = NL - 1; l >= 0; l--) {
        const shape = CLASSIC ? (l === NB ? 1 : 0) : Math.max(0, (sig[l] - p.dragTop) / (sig[NB] - p.dragTop)) / p.dragFac;
        const sponge = !CLASSIC && l === 0 && NL >= 6 ? 1 / (1 + dt / (p.tauSponge * 86400)) : 1;
        const Ul = u[l], Vl = v[l], Tl_ = th[l], kOl = 1 / (1 + dt * shape / (p.tauDragOcean * 86400)), ipi = 1 / (CP * PI[l]);
        for (let j = 0; j < nlat; j++) {
          const o = j * nlon;
          for (let i = 0; i < nlon; i++) {
            const k = o + i;
            if (shape > 0) {
              const kd = geo[k] === LAND ? 1 / (1 + dt * shape * (1 + elev[k] / 1500) / (p.tauDragLand * 86400)) : kOl, ke = hU[l][k] * Ul[k] * Ul[k] + (j > 0 ? hV[l][k] * Vl[k] * Vl[k] : 0);
              Tl_[k] += 0.5 * ke * (1 - kd * kd) * ipi; // frictional heating
              Ul[k] *= kd;
              if (j > 0) Vl[k] *= kd;
            } else if (sponge < 1) { Ul[k] *= sponge; Vl[k] *= sponge; }
            // safety sponge: winds beyond windMax are damped (never reached in Earth-like runs)
            const a0 = Math.abs(Ul[k]); if (a0 > wm) Ul[k] *= wm / a0;
            const b0 = Math.abs(Vl[k]); if (b0 > wm) Vl[k] *= wm / b0;
          }
        }
      }
    }

    // ---- ocean -----------------------------------------------------------------------------
    // parameterised overturning / eddy transport (same geometry rules as the EBM), once a day
    let ebmGeom = EBM.createModel(p, geo);
    const colT = new Float64Array(nlat), colO = new Float64Array(nlat), cE = new Float64Array(nlat - 1), cpp = new Float64Array(nlat), dpp = new Float64Array(nlat), capc = new Float64Array(nlat);
    const cosE = new Float64Array(nlat - 1); for (let j = 0; j < nlat - 1; j++) cosE[j] = cose[j + 1];
    const Hscale = 2 * Math.PI * RE * RE / nlon;
    function tridiag(T, c, Cj, dto) {
      let prevC = 0;
      for (let j = 0; j < nlat; j++) {
        const cu = j < nlat - 1 ? c[j] : 0, w = dto / (Cj[j] * cosc[j] * dphi);
        const a = -w * prevC, b = 1 + w * (prevC + cu), cc = -w * cu;
        if (j === 0) { cpp[0] = cc / b; dpp[0] = T[0] / b; }
        else { const m = b - a * cpp[j - 1]; cpp[j] = cc / m; dpp[j] = (T[j] - a * dpp[j - 1]) / m; }
        prevC = cu;
      }
      for (let j = nlat - 2; j >= 0; j--) dpp[j] -= cpp[j] * dpp[j + 1];
      for (let j = 0; j < nlat; j++) T[j] = dpp[j];
    }
    const acc = newAcc();
    function oceanDiffusion(dto) {
      const Do = ebmGeom.Do, ohtF = p.oht * (OCN && p.ocMoc > 0 && !(p.ocAccel > 1) ? p.ocMocOht : 1);
      for (let i = 0; i < nlon; i++) {
        let any = false;
        for (let j = 0; j < nlat; j++) {
          const k = j * nlon + i;
          if (geo[k] === LAND) { colO[j] = 0; capc[j] = 1e30; } else { colO[j] = p.Tf + Math.max(E[k], 0) / Co; capc[j] = Co; any = true; }
          colT[j] = colO[j];
        }
        if (!any) continue;
        for (let j = 0; j < nlat - 1; j++) cE[j] = (geo[j * nlon + i] !== LAND && geo[(j + 1) * nlon + i] !== LAND) ? ohtF * Do[j] * cosE[j] / dphi : 0;
        tridiag(colT, cE, capc, dto);
        for (let j = 0; j < nlat; j++) if (capc[j] < 1e29) E[j * nlon + i] += Co * (colT[j] - colO[j]);
        for (let j = 0; j < nlat - 1; j++) { const f = Hscale * cE[j] * (colT[j + 1] - colT[j]) * dto; acc.HO[j] -= f; acc.HOd[j] -= f; }
        if (OCN) { // salt spreads the same way
          for (let j = 0; j < nlat; j++) colT[j] = capc[j] < 1e29 ? Ss[j * nlon + i] : 0;
          tridiag(colT, cE, capc, dto);
          for (let j = 0; j < nlat; j++) if (capc[j] < 1e29) Ss[j * nlon + i] = colT[j];
        }
      }
    }
    // layers under the mixed layer, once a day. Heat only moves between layers and sideways within them, so the
    // ocean's total heat changes only through the surface.
    const lyT = F();
    function lateral(T, h, kh, dto, cw, salt) { // h: layer thickness per cell (0 where the sea floor is above the layer)
      const D = cw * kh / (RE * RE);
      for (let i = 0; i < nlon; i++) { // north-south, implicit
        let any = false;
        for (let j = 0; j < nlat; j++) { const k = j * nlon + i; if (h[k] > 0) { colT[j] = T[k]; capc[j] = cw * h[k]; any = true; } else { colT[j] = 0; capc[j] = 1e30; } }
        if (!any) continue;
        for (let j = 0; j < nlat - 1; j++) cE[j] = D * (ebmGeom.blockedE[j] ? 1 : p.ocKhOpen) * Math.min(h[j * nlon + i], h[(j + 1) * nlon + i]) * cosE[j] / dphi;
        tridiag(colT, cE, capc, dto);
        for (let j = 0; j < nlat; j++) if (capc[j] < 1e29) T[j * nlon + i] = colT[j];
        if (!salt) for (let j = 0; j < nlat - 1; j++) { const f = Hscale * cE[j] * (colT[j + 1] - colT[j]) * dto; acc.HO[j] -= f; acc.HOl[j] -= f; }
      }
      lyT.set(T);
      for (let j = 0; j < nlat; j++) { // east-west, explicit with a capped coefficient
        const o = j * nlon, dx = RE * cosc[j] * dlam, r = Math.min(0.2, kh * dto / (dx * dx));
        for (let i = 0; i < nlon; i++) {
          const k = o + i; if (!(h[k] > 0)) continue;
          const ke = o + (i + 1 === nlon ? 0 : i + 1), kw = o + (i === 0 ? nlon - 1 : i - 1);
          T[k] += r * (Math.min(h[k], h[ke]) * (lyT[ke] - lyT[k]) + Math.min(h[k], h[kw]) * (lyT[kw] - lyT[k])) / h[k];
        }
      }
    }
    // Ekman pumping from the wind stress (5-day running mean): the surface drift turns away from the wind under rotation
    // (friction keeps it finite at the equator), and where it diverges, or leaves a coast, water wells up from below.
    const txM = F(), tyM = F(), ekU = F(), ekV = F(), wEk = F(); let ekInit = false;
    function ekman() {
      const a = ekInit ? 0.2 : 1, r = p.ocFric; ekInit = true;
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i; if (geo[k] === LAND) { ekU[k] = ekV[k] = 0; continue; }
        txM[k] += a * (taux[k] - txM[k]); tyM[k] += a * (tauy[k] - tyM[k]);
        const f = fc[j], d = 1 / (RHO_W * (f * f + r * r));
        ekU[k] = (r * txM[k] + f * tyM[k]) * d; ekV[k] = (r * tyM[k] - f * txM[k]) * d; // m2 s-1
      }
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon, rd = 1 / (RE * Math.max(cosc[j], 0.2));
        for (let i = 0; i < nlon; i++) {
          const k = o + i; if (geo[k] === LAND) { wEk[k] = 0; continue; }
          const ke = o + (i + 1 === nlon ? 0 : i + 1), kw = o + (i === 0 ? nlon - 1 : i - 1);
          const fe = geo[ke] !== LAND ? 0.5 * (ekU[k] + ekU[ke]) : 0, fw = geo[kw] !== LAND ? 0.5 * (ekU[k] + ekU[kw]) : 0;
          const fn = j < nlat - 1 && geo[k + nlon] !== LAND ? 0.5 * (ekV[k] + ekV[k + nlon]) * cose[j + 1] : 0, fs = j > 0 && geo[k - nlon] !== LAND ? 0.5 * (ekV[k] + ekV[k - nlon]) * cose[j] : 0;
          wEk[k] = ((fe - fw) / dlam + (fn - fs) / dphi) * rd; // m s-1, positive up
        }
      }
    }
    const oT = new Float64Array(NO), oC = new Float64Array(NO), oQ = new Float64Array(NO), oH = new Float64Array(NO), oS = new Float64Array(NO), oQs = new Float64Array(NO);
    // density of sea water relative to water at 0 °C and 35 g/kg (kg m-3): warming lightens it (more so when warm), salt makes it denser
    const oRho = (T, S) => -(0.0735 + 0.00469 * T) * T + p.ocSaltBeta * (S - 35);
    function oceanDeep(dto) {
      if (!OCN) { ekman(); for (let k = 0; k < n; k++) ocUp[k] = geo[k] === LAND ? 0 : wEk[k] * 86400; return; }
      const Tf = p.Tf, cw = CW / Math.max(1, p.ocAccel), cv = 1 - Math.exp(-dto / (p.ocConvDays * 86400));
      let adv = 0, advS = 0, capSum = 0; ekman();
      const sMax = 2 * p.ocSalt + 10;
      oC[0] = Co; oH[0] = ML;
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon;
        for (let i = 0; i < nlon; i++) {
          const k = o + i, nk = nz[k]; ocUp[k] = geo[k] === LAND ? 0 : wEk[k] * 86400;
          if (!nk) continue;
          const icy = E[k] < 0, mix = icy ? p.ocIceMix : 1;
          oT[0] = Tf + Math.max(E[k], 0) / Co; oQ[0] = 0; oQs[0] = 0;
          for (let l = 0; l < nk; l++) { oT[l + 1] = To[l][k]; oS[l + 1] = So[l][k]; oH[l + 1] = hL[l][k]; oC[l + 1] = cw * hL[l][k]; oQ[l + 1] = 0; oQs[l + 1] = 0; }
          { // fresh water: evaporation concentrates the salt of open water and rain dilutes it; sea ice is nearly fresh, so freezing leaves salt behind and melting dilutes
            const hi = icy ? -E[k] / LF : 0; let sv = Ss[k];
            if (!icy) sv += sv * (evap[k] - precip[k]) * dto / (1000 * ML);
            sv += Math.max(0, sv - 5) * 0.9 * Math.max(-0.5, Math.min(0.5, hi - iceP[k])) / ML; iceP[k] = hi;
            oS[0] = sv < 0 ? 0 : sv > sMax ? sMax : sv;
          }
          capSum += cosc[j] * oC[1];
          // up/downwelling. Rising water enters a layer at the temperature of the layer below and pushes the layer's own
          // water out sideways; sinking water does the same from above. The sideways part is not followed, so the heat
          // it would carry is put back evenly into the first layer under the mixed layer (adv, below) and the total is conserved.
          const m = Math.max(-0.3, Math.min(0.3, wEk[k] * dto / ML)), x = Math.abs(m) * Co; // share of the mixed layer exchanged this step
          for (let l = 0; l < nk; l++) {
            const xi = Math.min(wI[l] * x, 0.3 * oC[l] * oC[l + 1] / (oC[l] + oC[l + 1]));
            // rising water reaches the mixed layer from just under it (ocEntrain metres down a straight profile to the middle of
            // the layer below), not from the middle of a thick layer; sinking water only carries heat across layers of similar density
            const fe = l === 0 ? Math.min(1, p.ocEntrain / (0.5 * oH[1])) : 1, wd = m > 0 ? 1 : Math.exp(-Math.max(0, oRho(oT[l + 1], oS[l + 1]) - oRho(oT[l], oS[l])) / p.ocSinkDrho);
            if (m > 0) { const a = fe * xi * (oT[l + 1] - oT[l]), b = fe * xi * (oS[l + 1] - oS[l]); oQ[l] += a; adv += a * cosc[j]; oQs[l] += b; advS += b * cosc[j]; }
            else { const a = wd * xi * (oT[l] - oT[l + 1]), b = wd * xi * (oS[l] - oS[l + 1]); oQ[l + 1] += a; adv += a * cosc[j]; oQs[l + 1] += b; advS += b * cosc[j]; }
          }
          E[k] += oQ[0]; oS[0] += oQs[0] / oC[0]; for (let l = 1; l <= nk; l++) { oT[l] += oQ[l] / oC[l]; oS[l] += oQs[l] / oC[l]; }
          // mixing down the gradients of temperature and salt, and sinking: wherever water is denser than the water beneath
          // it, the two overturn. oQ[l], oQs[l]: heat and salt moved up into layer l from l + 1
          for (let l = 0; l < nk; l++) {
            const mh = oC[l] * oC[l + 1] / (oC[l] + oC[l + 1]), d = p.ocKv * CW / (0.5 * (oH[l] + oH[l + 1])) * dto;
            let kk = (l === 0 ? mix : 1) * Math.min(d, 0.5 * mh);
            if (l === 0 && oRho(oT[0], oS[0]) > oRho(oT[1], oS[1])) kk += cv * mh;
            oQ[l] = kk * (oT[l + 1] - oT[l]); oQs[l] = kk * (oS[l + 1] - oS[l]);
          }
          E[k] += oQ[0]; oS[0] += oQs[0] / oC[0];
          for (let l = 1; l <= nk; l++) { oT[l] += ((l < nk ? oQ[l] : 0) - oQ[l - 1]) / oC[l]; oS[l] += ((l < nk ? oQs[l] : 0) - oQs[l - 1]) / oC[l]; }
          for (let l = 1; l < nk; l++) if (oRho(oT[l], oS[l]) > oRho(oT[l + 1], oS[l + 1])) { // deeper overturning
            const mh = cv * oC[l] * oC[l + 1] / (oC[l] + oC[l + 1]), q = mh * (oT[l + 1] - oT[l]), qs = mh * (oS[l + 1] - oS[l]);
            oT[l] += q / oC[l]; oT[l + 1] -= q / oC[l + 1]; oS[l] += qs / oC[l]; oS[l + 1] -= qs / oC[l + 1];
          }
          Ss[k] = oS[0]; for (let l = 0; l < nk; l++) { To[l][k] = oT[l + 1]; So[l][k] = oS[l + 1]; }
        }
      }
      if (capSum > 0) { const d = adv / capSum, ds = advS / capSum, T = To[0], S = So[0]; for (let k = 0; k < n; k++) if (nz[k]) { T[k] -= d; S[k] -= ds; } }
      for (let l = 0; l < NLO; l++) { lateral(To[l], hL[l], khL[l], dto, cw); lateral(So[l], hL[l], khL[l], dto, cw, true); }
      // the deep-ocean fast-forward sharpens the density contrasts of the lower layers until these currents run away near the equator, so they rest while it is on
      if (MOC) { if (p.ocAccel > 1) { mocPsi.fill(0); oUd.fill(0); oVd.fill(0); for (let l = 0; l < NO; l++) { oUf[l].fill(0); oVf[l].fill(0); } } else oceanOverturn(dto); }
      saltFix();
      if (p.iceAccel > 0) iceSheetStep(dto);
    }
    // Rain that falls on land returns to the sea as rivers, which are not followed: the salt the ocean holds is kept
    // constant by adding or removing fresh water in the mixed layer near the coasts (everywhere on a world without land).
    function saltFix() {
      const ac = 1 / Math.max(1, p.ocAccel); let sS = 0, sV = 0, aC = 0, aA = 0;
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i; if (geo[k] === LAND || !nz[k]) continue;
        const w = cosc[j]; sS += w * ML * Ss[k]; sV += w * ML; aA += w; if (cdist[k] < 8e5) aC += w;
        for (let l = 0; l < nz[k]; l++) { const v = w * hL[l][k] * ac; sS += v * So[l][k]; sV += v; }
      }
      if (!(sV > 0)) return;
      const all = !(aC > 0), d = Math.max(-0.05, Math.min(0.05, (p.ocSalt * sV - sS) / (ML * (all ? aA : aC))));
      for (let k = 0; k < n; k++) if (geo[k] !== LAND && nz[k] && (all || cdist[k] < 8e5)) Ss[k] = Math.max(0, Ss[k] + d);
    }

    // ---- currents under the surface: density-driven overturning --------------------------------
    // Once a day the density of every layer (from its temperature) gives the pressure at depth; currents follow from
    // a balance of pressure gradient, Coriolis force and friction. Only the part that varies with depth is kept, so
    // every water column exchanges equal volumes in and out sideways and the vertical flow follows from continuity
    // (it vanishes at the surface and at the sea floor). The currents then carry heat through all layers, the mixed
    // layer included; the wind-driven currents of the mixed layer are separate (oceanStep).
    const MOC = OCN && p.ocMoc > 0;
    const f32n = () => new Float32Array(n), mkO = (f) => MOC ? Array.from({ length: NO }, f) : null;
    const oPm = mkO(F), oGx = mkO(f32n), oGy = mkO(f32n), oUf = mkO(f32n), oVf = mkO(f32n), oFU = mkO(F), oFV = mkO(F), oTn = mkO(F), oSn = mkO(F);
    const mocPsi = MOC ? new Float32Array(NLO * (nlat - 1)) : null, oW = new Float64Array(NO + 1), oUd = F(), oVd = F();
    let deepL = 1;
    const oThk = (l, k) => l === 0 ? (geo[k] === OCEAN ? ML : 0) : hL[l - 1][k];
    function oceanOverturn(dto) {
      const Tf = p.Tf, cw = CW / Math.max(1, p.ocAccel), r = p.ocMocFric, rel = p.ocMocRelax, vmax = p.ocMocMax, dy = RE * dphi;
      for (let k = 0; k < n; k++) { // pressure at the middle of every layer (nominal thicknesses)
        if (geo[k] !== OCEAN) continue;
        const t0 = Tf + Math.max(E[k], 0) / Co; let pr = oRho(t0, Ss[k]), ph = ML; oTn[0][k] = t0; oSn[0][k] = Ss[k]; oPm[0][k] = 0.5 * G * pr * ph;
        for (let l = 1; l <= nz[k]; l++) { const t = To[l - 1][k], sl = So[l - 1][k], rr = oRho(t, sl); oTn[l][k] = t; oSn[l][k] = sl; oPm[l][k] = oPm[l - 1][k] + 0.5 * G * (pr * ph + rr * Hn[l - 1]); pr = rr; ph = Hn[l - 1]; }
      }
      for (let l = 0; l < NO; l++) { // pressure gradient on the cell faces that are open in this layer
        const P = oPm[l], gx = oGx[l], gy = oGy[l];
        for (let j = 0; j < nlat; j++) {
          const o = j * nlon, rx = 1 / (RE * Math.max(cosc[j], 0.2) * dlam);
          for (let i = 0; i < nlon; i++) {
            const k = o + i, kw = o + (i === 0 ? nlon - 1 : i - 1), h = oThk(l, k);
            gx[k] = h > 0 && oThk(l, kw) > 0 ? (P[k] - P[kw]) * rx : NaN;
            gy[k] = j > 0 && h > 0 && oThk(l, k - nlon) > 0 ? (P[k] - P[k - nlon]) / dy : NaN;
          }
        }
      }
      const av = (a, b, c, d) => { let s = 0, m = 0; if (a === a) { s += a; m++; } if (b === b) { s += b; m++; } if (c === c) { s += c; m++; } if (d === d) { s += d; m++; } return m ? s / m : 0; };
      for (let l = 0; l < NO; l++) { // frictional-geostrophic currents, relaxed toward the new balance
        const gx = oGx[l], gy = oGy[l], U = oUf[l], V = oVf[l];
        for (let j = 0; j < nlat; j++) {
          // near the equator friction alone balances the pressure gradient; it is raised there so that the daily step stays stable on this grid
          const o = j * nlon, f = fc[j], ff = fe[j], rg = 32 * dto / (dy * dy), ru = Math.max(r, rg * Math.exp(-((lat[j] / (15 * DEG)) ** 2))), rv = Math.max(r, rg * Math.exp(-((late[j] / (15 * DEG)) ** 2)));
          const du = 1 / (RHO_W * (ru * ru + f * f)), dv = 1 / (RHO_W * (rv * rv + ff * ff));
          const cu = Math.min(vmax, 0.15 * RE * cosc[j] * dlam / dto), cv = Math.min(vmax, 0.15 * dy / dto);
          for (let i = 0; i < nlon; i++) {
            const k = o + i, kw = o + (i === 0 ? nlon - 1 : i - 1), ke = o + (i + 1 === nlon ? 0 : i + 1);
            if (gx[k] === gx[k]) {
              let u = (-ru * gx[k] - f * av(gy[k], gy[kw], j < nlat - 1 ? gy[k + nlon] : NaN, j < nlat - 1 ? gy[kw + nlon] : NaN)) * du;
              u *= p.ocMoc; u = u > cu ? cu : u < -cu ? -cu : u; U[k] += rel * (u - U[k]);
            } else U[k] = 0;
            if (gy[k] === gy[k]) {
              let w = (-rv * gy[k] + ff * av(gx[k], gx[ke], gx[k - nlon], gx[ke - nlon])) * dv;
              w *= p.ocMoc; w = w > cv ? cv : w < -cv ? -cv : w; V[k] += rel * (w - V[k]);
            } else V[k] = 0;
          }
        }
      }
      // volume fluxes (m3 s-1) with the depth mean taken out on every face
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon, dxe = RE * cose[j] * dlam;
        for (let i = 0; i < nlon; i++) {
          const k = o + i, kw = o + (i === 0 ? nlon - 1 : i - 1);
          for (let pass = 0; pass < 2; pass++) {
            const vel = pass ? oVf : oUf, out = pass ? oFV : oFU, k2 = pass ? k - nlon : kw, len = pass ? dxe : dy; let s = 0, hs = 0, m = 0;
            if (pass && j === 0) { for (let l = 0; l < NO; l++) out[l][k] = 0; continue; }
            for (let l = 0; l < NO; l++) { const h = Math.min(oThk(l, k), oThk(l, k2)); oW[l] = h; if (h > 0) { s += h * vel[l][k]; hs += h; m++; } }
            const mean = m > 1 ? s / hs : 0;
            for (let l = 0; l < NO; l++) out[l][k] = m > 1 && oW[l] > 0 ? (vel[l][k] - mean) * oW[l] * len : 0;
          }
        }
      }
      // overturning streamfunction: northward flow above each layer interface, Sv; currents near 2 km depth for display
      for (let l = 0, zl = 1; l < NLO; l++) { if (zMid[l] <= 2000) zl = l + 1; deepL = zl; }
      for (let j = 1; j < nlat; j++) { let s = 0; for (let l = 0; l < NLO; l++) { const V = oFV[l]; for (let i = 0; i < nlon; i++) s += V[j * nlon + i]; mocPsi[l * (nlat - 1) + j - 1] = s / 1e6; } }
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i, ke = j * nlon + (i + 1 === nlon ? 0 : i + 1), l = Math.min(deepL, nz[k]), h = oThk(l, k);
        if (!(h > 0) || l === 0) { oUd[k] = oVd[k] = 0; continue; }
        oUd[k] = 0.5 * (oFU[l][k] + oFU[l][ke]) / (h * dy); oVd[k] = 0.5 * (oFV[l][k] + (j < nlat - 1 ? oFV[l][k + nlon] : 0)) / (h * RE * cosc[j] * dlam);
      }
      // Heat and salt are carried by the overturning part of these currents only: each layer's northward flow is spread
      // evenly along its latitude row and the east-west flow is dropped (ocMocGyre is the share of the rest that is kept).
      // On this grid and with upwind transport, the side-by-side up and down flows of the gyres otherwise act as strong
      // vertical mixing and pump several W m-2 of heat into the cold deep layers.
      if (p.ocMocGyre < 1) {
        const e = p.ocMocGyre;
        for (let l = 0; l < NO; l++) { const U = oFU[l]; for (let k = 0; k < n; k++) U[k] *= e; }
        for (let j = 1; j < nlat; j++) {
          const o = j * nlon, dxe = RE * cose[j] * dlam;
          for (let l = 0; l < NO; l++) {
            const V = oFV[l]; let F = 0, W = 0;
            for (let i = 0; i < nlon; i++) { const k = o + i, h = Math.min(oThk(l, k), oThk(l, k - nlon)); if (h > 0) { F += V[k]; W += h; } }
            for (let i = 0; i < nlon; i++) { const k = o + i, h = Math.min(oThk(l, k), oThk(l, k - nlon)); if (h > 0) V[k] = e * V[k] + (1 - e) * F * h / W; }
          }
          for (let i = 0; i < nlon; i++) { // no net flow through any face
            const k = o + i; let sF = 0, hs = 0;
            for (let l = 0; l < NO; l++) { const h = Math.min(oThk(l, k), oThk(l, k - nlon)); if (h > 0) { sF += oFV[l][k]; hs += h; } }
            if (hs > 0) for (let l = 0; l < NO; l++) { const h = Math.min(oThk(l, k), oThk(l, k - nlon)); if (h > 0) oFV[l][k] -= sF * h / hs; }
          }
        }
      }
      // largest share of a cell replaced in one day decides the number of sub-steps
      let mx = 0;
      const oIn = (k, j, ke, nk, fn) => { // calls fn(l, flux in, source layer, source cell) for every oIn of column k
        oW[nk + 1] = 0;
        for (let l = nk; l >= 0; l--) oW[l] = oW[l + 1] + oFU[l][k] - oFU[l][ke] + oFV[l][k] - (j < nlat - 1 ? oFV[l][k + nlon] : 0); // upward flux through the top of layer l
        for (let l = 0; l <= nk; l++) {
          const a = oFU[l][k], b = -oFU[l][ke], c = oFV[l][k], d = j < nlat - 1 ? -oFV[l][k + nlon] : 0;
          if (a > 0) fn(l, a, l, k === j * nlon ? k + nlon - 1 : k - 1); if (b > 0) fn(l, b, l, ke); if (c > 0) fn(l, c, l, k - nlon); if (d > 0) fn(l, d, l, k + nlon);
          if (l < nk && oW[l + 1] > 0) fn(l, oW[l + 1], l + 1, k); if (l > 0 && oW[l] < 0) fn(l, -oW[l], l - 1, k);
        }
      };
      const oFin = new Float64Array(NO), oFinS = new Float64Array(NO);
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i; if (geo[k] !== OCEAN) continue;
        const nk = nz[k], A = RE * RE * cosc[j] * dlam * dphi; oFin.fill(0);
        oIn(k, j, j * nlon + (i + 1 === nlon ? 0 : i + 1), nk, (l, f) => { oFin[l] += f; });
        for (let l = 0; l <= nk; l++) { const x = oFin[l] * dto / (A * oThk(l, k)); if (x > mx) mx = x; }
      }
      const ns = Math.min(8, Math.max(1, Math.ceil(mx / 0.4))), sc = mx / ns > 0.8 ? 0.8 * ns / mx : 1, dts = sc * dto / ns;
      let dH = 0, cap = 0;
      for (let s = 0; s < ns; s++) {
        if (s > 0) for (let k = 0; k < n; k++) { if (geo[k] !== OCEAN) continue; oTn[0][k] = Tf + Math.max(E[k], 0) / Co; oSn[0][k] = Ss[k]; for (let l = 1; l <= nz[k]; l++) { oTn[l][k] = To[l - 1][k]; oSn[l][k] = So[l - 1][k]; } }
        for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
          const k = j * nlon + i; if (geo[k] !== OCEAN) continue;
          const nk = nz[k], A = RE * RE * cosc[j] * dlam * dphi; oFin.fill(0); oFinS.fill(0);
          oIn(k, j, j * nlon + (i + 1 === nlon ? 0 : i + 1), nk, (l, f, ls, ks) => {
            const dT = f * (oTn[ls][ks] - oTn[l][k]), dS = f * (oSn[ls][ks] - oSn[l][k]);
            if (ks === k && ls === l - 1) { // sinking across a density step leaves its heat and salt in the layer above (water does not cross density surfaces)
              const w = Math.exp(-Math.max(0, oRho(oTn[l][k], oSn[l][k]) - oRho(oTn[ls][k], oSn[ls][k])) / p.ocSinkDrho);
              oFin[l] += w * dT; oFinS[l] += w * dS; oFin[ls] += (1 - w) * dT; oFinS[ls] += (1 - w) * dS;
            } else { oFin[l] += dT; oFinS[l] += dS; }
          });
          const d0 = oFin[0] * dts / (A * ML); E[k] += Co * d0; dH += cosc[j] * Co * d0; Ss[k] += oFinS[0] * dts / (A * ML);
          for (let l = 1; l <= nk; l++) { const h = hL[l - 1][k], d = oFin[l] * dts / (A * h); To[l - 1][k] += d; So[l - 1][k] += oFinS[l] * dts / (A * h); dH += cosc[j] * cw * h * d; if (s === 0) cap += cosc[j] * cw * h; }
        }
        for (let j = 1; j < nlat; j++) { // northward heat carried, for the transport diagnostics
          let q = 0; for (let l = 0; l < NO; l++) { const V = oFV[l], T = oTn[l]; for (let i = 0; i < nlon; i++) { const k = j * nlon + i, f = V[k]; if (f !== 0) q += f * (f > 0 ? T[k - nlon] : T[k]); } }
          acc.HO[j - 1] += CW * q * dts; acc.HOm[j - 1] += CW * q * dts;
        }
      }
      // with the deep-ocean fast-forward the layers differ in heat capacity and the exchange with the mixed layer no
      // longer cancels exactly: the remainder is taken evenly from the lower layers
      if (cap > 0 && dH !== 0) { const d = dH / cap; for (let l = 0; l < NLO; l++) { const T = To[l], h = hL[l]; for (let k = 0; k < n; k++) if (h[k] > 0) T[k] -= d; } }
    }
    // wind-driven currents: linear reduced-gravity shallow water, forward-backward
    const wetU = new Uint8Array(n), wetV = new Uint8Array(nv);
    function buildOceanMask() {
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i, im = i === 0 ? nlon - 1 : i - 1;
        wetU[k] = geo[k] === OCEAN && geo[j * nlon + im] === OCEAN ? 1 : 0;
        wetV[k] = j > 0 && geo[k] === OCEAN && geo[k - nlon] === OCEAN ? 1 : 0;
        if (!wetU[k]) uo[k] = 0; if (!wetV[k]) vo[k] = 0; if (geo[k] !== OCEAN) ho[k] = 0;
      }
    }
    buildOceanMask();
    const uoN = F();
    function oceanStep(dto) {
      const gp = p.ocG, H = p.ocH, r = 1 / (1 + dto * p.ocFric), rh = 1 / (RHO_W * H);
      // continuity
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon, rd = 1 / (RE * cosc[j]);
        for (let i = 0; i < nlon; i++) {
          const k = o + i; if (geo[k] !== OCEAN) continue;
          const ip = i + 1 === nlon ? 0 : i + 1;
          ho[k] -= dto * H * ((uo[o + ip] - uo[k]) / dlam + (vo[k + nlon] * cose[j + 1] - vo[k] * cose[j]) / dphi) * rd;
        }
      }
      filt(ho, wC, nlat);
      // u with old v
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon, rx = gp / (RE * cosc[j] * dlam); // same metric as the continuity equation: a mismatch here feeds a slow instability in the polar rows of fine grids
        for (let i = 0; i < nlon; i++) {
          const k = o + i; if (!wetU[k]) { uoN[k] = 0; continue; }
          const im = i === 0 ? nlon - 1 : i - 1;
          const vb = 0.25 * (vo[k] + vo[o + im] + vo[k + nlon] + vo[o + im + nlon]);
          uoN[k] = r * (uo[k] + dto * (fc[j] * vb - rx * (ho[k] - ho[o + im]) + 0.5 * (taux[k] + taux[o + im]) * rh));
        }
      }
      for (let j = 1; j < nlat; j++) {
        const o = j * nlon, ry = gp / (RE * dphi);
        for (let i = 0; i < nlon; i++) {
          const k = o + i; if (!wetV[k]) continue;
          const ip = i + 1 === nlon ? 0 : i + 1;
          const ub = 0.25 * (uoN[k] + uoN[o + ip] + uoN[k - nlon] + uoN[o - nlon + ip]);
          vo[k] = r * (vo[k] + dto * (-fe[j] * ub - ry * (ho[k] - ho[k - nlon]) + 0.5 * (tauy[k] + tauy[k - nlon]) * rh));
        }
      }
      uo.set(uoN);
      // safety limits far above any real current or layer displacement
      for (let k = 0; k < n; k++) {
        if (!wetU[k]) uo[k] = 0; else if (uo[k] > 3) uo[k] = 3; else if (uo[k] < -3) uo[k] = -3;
        if (!wetV[k]) vo[k] = 0; else if (vo[k] > 3) vo[k] = 3; else if (vo[k] < -3) vo[k] = -3;
        if (ho[k] > H) ho[k] = H; else if (ho[k] < -H) ho[k] = -H;
      }
      // advect mixed-layer heat (upwind, open water only)
      if (p.ocAdv > 0) {
        const s = p.ocAdv * dto;
        for (let k = 0; k < n; k++) colTmp[k] = geo[k] === OCEAN ? Math.max(E[k], 0) : 0;
        for (let j = 0; j < nlat; j++) {
          const o = j * nlon, rd = 1 / (RE * Math.max(cosc[j], 0.2));
          for (let i = 0; i < nlon; i++) {
            const k = o + i; if (geo[k] !== OCEAN) continue;
            const im = i === 0 ? nlon - 1 : i - 1, ip = i + 1 === nlon ? 0 : i + 1;
            const ue = uo[o + ip], uw = uo[k], c = colTmp[k];
            const vs = j > 0 ? vo[k] * cose[j] : 0, vn = j < nlat - 1 ? vo[k + nlon] * cose[j + 1] : 0;
            const fx = ue * (ue > 0 ? c : colTmp[o + ip]) - uw * (uw > 0 ? colTmp[o + im] : c);
            const fn = j < nlat - 1 ? vn * (vn > 0 ? c : colTmp[k + nlon]) : 0, fs = j > 0 ? vs * (vs > 0 ? colTmp[k - nlon] : c) : 0;
            E[k] -= s * (fx / dlam + (fn - fs) / dphi) * rd;
            if (j > 0) { acc.HO[j - 1] += fs * RE * dlam * s; acc.HOa[j - 1] += fs * RE * dlam * s; }
          }
        }
      }
    }
    const colTmp = F();

    // ---- diagnostics -------------------------------------------------------------------------
    function newAcc() {
      return {
        n: 0, t: 0, Ta: F(), Ts: F(), ice: F(), P: F(), TsMin: F().fill(1e9), TsMax: F().fill(-1e9),
        zU0: new Float64Array(nlat), zU1: new Float64Array(nlat), zT0: new Float64Array(nlat), zT1: new Float64Array(nlat),
        zASR: new Float64Array(nlat), zOLR: new Float64Array(nlat), zSol: new Float64Array(nlat), zP: new Float64Array(nlat), zE: new Float64Array(nlat),
        psi: new Float64Array(nlat - 1), HA: new Float64Array(nlat - 1), HO: new Float64Array(nlat - 1), HOd: new Float64Array(nlat - 1), HOl: new Float64Array(nlat - 1), HOm: new Float64Array(nlat - 1), HOa: new Float64Array(nlat - 1),
        xU: new Float64Array(NL * nlat), xT: new Float64Array(NL * nlat), xQ: new Float64Array(NL * nlat), xPsi: new Float64Array(NB * (nlat - 1)) // latitude-level sections
      };
    }
    function resetAcc() { const a = newAcc(); for (const k in a) acc[k] = a[k]; }
    // ---- vegetation zones ------------------------------------------------------------------------
    // Running climate of every cell (a plain average over the first year, then an exponential one with a one-year
    // memory): mean temperature, its variance (which gives the warmest and coldest months) and precipitation.
    const bT = F(), bT2 = F(), bP = F(), biome = new Uint8Array(n), albL = F().fill(p.albLand), albShow = F().fill(0.3);
    let bioT = 0, bioLast = 0;
    function bioUpdate() {
      const dtE = time - bioLast; bioLast = time;
      if (!(dtE > 0)) return;
      bioT += dtE;
      const w = Math.min(1, dtE / Math.min(bioT, yearSec)), fv = p.starFvis;
      for (let k = 0; k < n; k++) {
        const t = TaC[k];
        bT[k] += w * (t - bT[k]); bT2[k] += w * (t * t - bT2[k]); bP[k] += w * (precip[k] * 86400 - bP[k]);
        if (geo[k] !== LAND) { biome[k] = 0; albL[k] = p.albLand; continue; }
        const tm = bT[k], amp = 1.41 * Math.sqrt(Math.max(0, bT2[k] - tm * tm)), warm = tm + amp, cold = tm - amp, pr = bP[k], dry = 0.25 + 0.02 * Math.max(tm, 0);
        const b = warm < 0 ? 1 : warm < 10 ? 2 : pr < dry ? 6 : pr < 2 * dry ? 5 : tm >= 18 ? (pr >= 4 ? 8 : 7) : cold < -3 ? 3 : 4;
        biome[k] = b;
        albL[k] = p.vegFeedback ? p.albLand + p.bioK * (fv * BIOMES[b].vis + (1 - fv) * BIOMES[b].nir - p.bioRef) : p.albLand;
      }
      if (bioT >= yearSec && (p.vegDyn > 0 || p.carbon > 0)) slowLand(dtE);
    }
    // ---- plant cover and the carbon cycle (see vegDyn and carbon) ------------------------------------
    // Both wait for the first model year, when every cell has a climate; plants then start at the cover that climate
    // supports and the carbon stores start in balance with the CO2 setting.
    const POT_T = [0, 0, 0.05, 0.85, 0.85, 0.05, 0, 0.3, 0.9], POT_G = [0, 0, 0.6, 0.1, 0.1, 0.85, 0.08, 0.6, 0.08];
    const vTree = F(), vGrass = F(), vegV = F(), vegN = F(), cLand = F(), nppF = F(), vNb = F(), cellA = F();
    for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) cellA[j * nlon + i] = RE * RE * cosc[j] * dlam * dphi;
    const GTC = 1e12, PPM_GT = 2.13 * p.psurf / 1e5 * (RE / 6.371e6) ** 2 / (G / 9.81); // kg of carbon in a Gt; Gt of carbon per ppm of CO2 in this atmosphere
    const car = { on: false, atm: 0, surf: 0, deep: 0, surf0: 0, deep0: 0, sst0: 0, ppm0: 0, set: NaN, land: 0, npp: 0, resp: 0, sea: 0, weath: 0, volc: 0, emit: 0 };
    let vegOn = false;
    function meanSST() { let a = 0, w = 0; for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) { const k = j * nlon + i; if (geo[k] !== LAND && E[k] > 0) { a += cosc[j] * (p.Tf + E[k] / Co); w += cosc[j]; } } return w > 0 ? a / w : p.Tf; }
    function slowLand(dts) {
      const yr = dts / (365 * 86400), ppm = Math.max(p.co2, 1e-6) * 280, fert = Math.max(0, 1 + 0.4 * Math.log(ppm / 280)), DV = p.vegDyn > 0, fv = p.starFvis;
      const first = !vegOn; vegOn = true;
      if (DV) for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) { // plant cover of the four neighbours: where seeds come from
        const k = j * nlon + i; let a = 0, c = 0;
        for (let q = 0; q < 4; q++) { const jn = q === 2 ? j - 1 : q === 3 ? j + 1 : j; if (jn < 0 || jn >= nlat) continue; const kn = q === 0 ? j * nlon + (i + 1) % nlon : q === 1 ? j * nlon + (i + nlon - 1) % nlon : jn * nlon + i; if (geo[kn] === LAND) { a += vTree[kn]; c++; } }
        vNb[k] = c ? a / c : 0;
      }
      let npp = 0, resp = 0, weath = 0, land = 0;
      for (let k = 0; k < n; k++) {
        if (geo[k] !== LAND) { vTree[k] = vGrass[k] = cLand[k] = nppF[k] = 0; continue; }
        const b = biome[k], tm = bT[k], amp = 1.41 * Math.sqrt(Math.max(0, bT2[k] - tm * tm)), pr = bP[k], icy = iceH[k] > 10;
        const pT = icy ? 0 : POT_T[b], pG = icy ? 0 : POT_G[b];
        if (first || !DV) { vTree[k] = pT; vGrass[k] = pG; }
        else {
          const seed = Math.min(1, 0.02 + (vTree[k] + vNb[k]) / 0.2), rT = yr * p.vegDyn / p.vegTreeYr, rG = yr * p.vegDyn / p.vegGrassYr;
          vTree[k] += (pT - vTree[k]) * Math.min(1, pT > vTree[k] ? rT * seed : 3 * rT);
          const room = Math.min(1 - vTree[k], pG + Math.max(0, pT - vTree[k]) * 0.8); // grass holds the ground that trees have not reached yet
          vGrass[k] += (room - vGrass[k]) * Math.min(1, rG);
        }
        const t = BIOMES[tm >= 18 ? 8 : tm - amp < -3 ? 3 : 4], g = BIOMES[tm + amp < 10 ? 2 : tm >= 18 ? 7 : 5], d = BIOMES[tm + amp < 10 ? 2 : 6], bare = Math.max(0, 1 - vTree[k] - vGrass[k]);
        vegV[k] = vTree[k] * t.vis + vGrass[k] * g.vis + bare * d.vis; vegN[k] = vTree[k] * t.nir + vGrass[k] * g.nir + bare * d.nir;
        if (DV && p.vegFeedback) albL[k] = p.albLand + p.bioK * (b === 1 ? fv * BIOMES[1].vis + (1 - fv) * BIOMES[1].nir : fv * vegV[k] + (1 - fv) * vegN[k]) - p.bioK * p.bioRef;
        // growth (kg of carbon per m2 a year) and decay of the carbon held in plants and soil
        const np = (vTree[k] + 0.5 * vGrass[k]) * Math.max(0, Math.min(1, (tm + 10) / 35)) * Math.min(1, pr / 3) * fert;
        const tau = Math.max(5, Math.min(500, 35 * Math.pow(2, -(tm - 15) / 10)));
        nppF[k] = np;
        if (!car.on) cLand[k] = np * tau;
        else if (p.carbon > 0) { const f = Math.min(1, yr * p.carbon / tau), r = cLand[k] * f; cLand[k] += np * tau * f - r; npp += np * tau * f * cellA[k]; resp += r * cellA[k]; }
        land += cLand[k] * cellA[k];
        // rock weathering: faster where it is warm, wet and CO2 is high; none under ice
        if (!icy && tm > -10) weath += cellA[k] * Math.exp(0.09 * (tm - 15)) * Math.pow(Math.max(pr, 0) / 2, 0.65);
      }
      car.land = land / GTC;
      if (!(p.carbon > 0)) { car.on = false; return; }
      const sst = meanSST();
      if (!car.on) { // stores in balance with the air's CO2 now
        car.on = true; car.atm = ppm * PPM_GT; car.ppm0 = ppm; car.sst0 = sst; car.set = p.co2;
        let oa = 0; for (let k = 0; k < n; k++) if (geo[k] !== LAND) oa += cellA[k];
        car.surf0 = car.surf = 900 * oa / 3.6e14; car.deep0 = car.deep = 37000 * oa / 3.6e14; return;
      }
      if (p.co2 !== car.set) car.atm = Math.max(p.co2, 1e-6) * 280 * PPM_GT; // the CO2 slider was moved
      const ya = yr * p.carbon;
      car.npp = npp / GTC / ya; car.resp = resp / GTC / ya; car.atm += (resp - npp) / GTC;
      car.weath = p.carbWeath * 0.1 * weath / 2.5e14 * Math.pow(ppm / 280, 0.3); car.volc = p.carbVolc; car.emit = p.carbEmit;
      car.atm += (car.volc + car.emit - car.weath) * ya;
      // sea: the surface water's CO2 pressure rises ten times faster than its carbon and 4% per degree; the deep ocean follows over centuries
      if (car.surf0 > 0) {
        const ns = Math.max(1, Math.ceil(ya / 0.2)), h = ya / ns; let sea = 0;
        for (let s = 0; s < ns; s++) {
          const pa = car.atm / PPM_GT, po = car.ppm0 * Math.pow(car.surf / car.surf0, 10) * Math.exp(0.0423 * (sst - car.sst0));
          const cap = 1 / (1 / PPM_GT + 10 * po / Math.max(car.surf, 1)); // Gt per ppm of difference that closes it: never overshoot
          const f = Math.max(-0.9 * car.atm, Math.min(0.9 * cap * (pa - po), 0.12 * car.surf0 / 900 * (pa - po) * h));
          const m = (car.surf / car.surf0 - car.deep / car.deep0) * car.surf0 * Math.min(0.5, h / 25);
          car.atm -= f; car.surf += f - m; car.deep += m; sea += f;
        }
        car.sea = sea / ya;
      }
      car.atm = Math.max(car.atm, 0.01 * PPM_GT);
      p.co2 = car.set = car.atm / PPM_GT / 280;
    }
    // ---- ice sheets (see iceAccel) -----------------------------------------------------------------
    const iceD = new Float64Array(n);
    function iceSheetStep(dts) {
      const acc = p.iceAccel, RI = 917, fr = Math.min(0.1, dts * acc / (p.iceTau * 365 * 86400)), top = 0.2 * p.snowFirn;
      let ch = 0;
      for (let k = 0; k < n; k++) {
        if (geo[k] !== LAND) continue;
        if (snow[k] > p.snowFirn) { const x = snow[k] - p.snowFirn; snow[k] = p.snowFirn; iceH[k] += acc * x / RI; eIce[k] -= LF_W * x; }
        else if (iceH[k] > 0 && snow[k] < top) { const d = Math.min(top - snow[k], iceH[k] * RI / acc); snow[k] += d; iceH[k] = Math.max(0, iceH[k] - acc * d / RI); eIce[k] += LF_W * d; }
      }
      iceD.fill(0);
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i; if (!(iceH[k] > 0)) continue;
        const s0 = bed[k] + 0.7 * iceH[k], hf = Math.pow(iceH[k] / p.iceH0, p.iceExp); let out = 0; // thick ice deforms far more easily, so it flows faster
        for (let q = 0; q < 4; q++) {
          const jn = q === 2 ? j - 1 : q === 3 ? j + 1 : j; if (jn < 0 || jn >= nlat) continue;
          const kn = q === 0 ? j * nlon + (i + 1) % nlon : q === 1 ? j * nlon + (i + nlon - 1) % nlon : jn * nlon + i;
          const sn = geo[kn] === LAND ? bed[kn] + 0.7 * iceH[kn] : 0; if (sn >= s0) continue;
          const mv = Math.min(0.2 * iceH[k] - out, fr * (s0 - sn) * hf * (geo[kn] === LAND ? 1 : p.iceSea)); if (!(mv > 0)) continue;
          out += mv; if (geo[kn] === LAND) iceD[kn] += mv * cosc[j] / cosc[jn]; // into the sea: calved and lost
        }
        iceD[k] -= out;
      }
      for (let k = 0; k < n; k++) { iceH[k] += iceD[k]; ch = Math.max(ch, Math.abs(bed[k] + 0.7 * iceH[k] - elevUp[k])); }
      if (ch > 50 && !p.iceNoElev) { elevFromIce(); stRev++; }
    }
    function iceVolume() { let v = 0; for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) v += iceH[j * nlon + i] * RE * RE * cosc[j] * dlam * dphi; return v; } // m3
    function accumulate() {
      bioUpdate();
      acc.n++;
      const T0 = th[LJ], T1 = th[NB], UJ = u[LJ], UB = u[NB];
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon;
        let a0 = 0, a1 = 0, b0 = 0, b1 = 0, c = 0, d = 0, e = 0, f = 0;
        for (let i = 0; i < nlon; i++) {
          const k = o + i, ts = Ts[k];
          acc.Ta[k] += TaC[k]; acc.Ts[k] += ts; acc.P[k] += precip[k];
          if (geo[k] !== LAND && E[k] < 0) acc.ice[k] += 1;
          if (ts < acc.TsMin[k]) acc.TsMin[k] = ts; if (ts > acc.TsMax[k]) acc.TsMax[k] = ts;
          a0 += UJ[k]; a1 += UB[k]; b0 += T0[k]; b1 += T1[k]; c += asrF[k]; d += olrF[k]; e += precip[k]; f += evap[k];
        }
        acc.zU0[j] += a0 / nlon; acc.zU1[j] += a1 / nlon; acc.zT0[j] += b0 * PI[LJ] / nlon; acc.zT1[j] += b1 * PI1 / nlon;
        acc.zASR[j] += c / nlon; acc.zOLR[j] += d / nlon; acc.zSol[j] += sol[j]; acc.zP[j] += e / nlon; acc.zE[j] += f / nlon;
        for (let l = 0; l < NL; l++) {
          const Ul = u[l], Tl_ = th[l], Ql = qL[l]; let su = 0, st = 0, sq = 0;
          for (let i = 0; i < nlon; i++) { su += Ul[o + i]; st += Tl_[o + i]; sq += Ql[o + i]; }
          acc.xU[l * nlat + j] += su / nlon; acc.xT[l * nlat + j] += st * PI[l] / nlon; acc.xQ[l * nlat + j] += sq / nlon;
        }
      }
      for (let j = 1; j < nlat; j++) {
        const o = j * nlon, w = MASS * RE * cose[j] * dlam; let vm = 0, s = 0;
        for (let l = 0; l < NL; l++) { const Vl = v[l]; let m = 0; for (let i = 0; i < nlon; i++) m += Vl[o + i]; vsum[l] = m; vm += m; }
        vm /= NL * nlon;
        for (let l = 0, m = 0; l < NB; l++) { m += vsum[l] - vm * nlon; acc.xPsi[l * (nlat - 1) + j - 1] += m * w; if (l === LH) acc.psi[j - 1] += m * w; }
        for (let l = 0; l < NL; l++) {
          const Vl = v[l], Tl_ = th[l], Pl = phi[l], Ql = qL[l], cp = CP * PI[l];
          for (let i = 0; i < nlon; i++) {
            const k = o + i, ks = k - nlon;
            s += (Vl[k] - vm) * 0.5 * (cp * (Tl_[k] + Tl_[ks]) + Pl[k] + Pl[ks] + LV * (Ql[k] + Ql[ks]));
          }
        }
        acc.HA[j - 1] += s * w;
      }
    }
    const vsum = new Float64Array(NL);
    function means() {
      const m = Math.max(acc.n, 1), d = {
        lat: Array.from(lat, x => x / DEG), latE: Array.from(cosE, (x, j) => late[j + 1] / DEG),
        Ta: new Float32Array(n), Ts: new Float32Array(n), ice: new Float32Array(n), P: new Float32Array(n),
        TsMin: Float32Array.from(acc.TsMin), TsMax: Float32Array.from(acc.TsMax),
        zTa: new Float64Array(nlat), zTs: new Float64Array(nlat), zIce: new Float64Array(nlat), blocked: Array.from(ebmGeom.blockedE), days: acc.t / 86400
      };
      for (let k = 0; k < n; k++) { d.Ta[k] = acc.Ta[k] / m; d.Ts[k] = acc.Ts[k] / m; d.ice[k] = acc.ice[k] / m; d.P[k] = acc.P[k] / m * 86400; }
      for (const key of ['zU0', 'zU1', 'zT0', 'zT1', 'zASR', 'zOLR', 'zSol', 'zP', 'zE']) d[key] = Array.from(acc[key], x => x / m);
      d.zP = d.zP.map(x => x * 86400); d.zE = d.zE.map(x => x * 86400);
      d.psi = Array.from(acc.psi, x => x / m / 1e9); // 1e9 kg/s
      d.nlev = NL; d.sigma = Array.from(sig);
      d.xU = Float32Array.from(acc.xU, x => x / m); d.xT = Float32Array.from(acc.xT, x => x / m - 273.15);
      d.xQ = Float32Array.from(acc.xQ, x => x / m * 1000); d.xPsi = Float32Array.from(acc.xPsi, x => x / m / 1e9);
      d.HA = Array.from(acc.HA, x => x / m / 1e15);
      d.HO = Array.from(acc.HO, x => x / Math.max(acc.t, 1) / 1e15);
      for (const key of ['HOd', 'HOl', 'HOm', 'HOa']) d[key] = Array.from(acc[key], x => x / Math.max(acc.t, 1) / 1e15); // its parts: mixed-layer mixing, mixing in the layers below, deep currents, wind-driven currents
      d.HT = d.HA.map((x, j) => x + d.HO[j]);
      let gT = 0, gW = 0, gA = 0, gO = 0, gS = 0, gI = 0, gP = 0;
      for (let j = 0; j < nlat; j++) {
        let a = 0, t = 0, ic = 0;
        for (let i = 0; i < nlon; i++) { a += d.Ta[j * nlon + i]; t += d.Ts[j * nlon + i]; ic += d.ice[j * nlon + i]; }
        d.zTa[j] = a / nlon; d.zTs[j] = t / nlon; d.zIce[j] = ic / nlon;
        gT += d.zTa[j] * cosc[j]; gW += cosc[j]; gA += d.zASR[j] * cosc[j]; gO += d.zOLR[j] * cosc[j]; gS += d.zSol[j] * cosc[j]; gI += d.zIce[j] * cosc[j]; gP += d.zP[j] * cosc[j];
      }
      d.global = { Ta: gT / gW, ASR: gA / gW, OLR: gO / gW, albedo: 1 - gA / gS, imbalance: (gA - gO) / gW, ice: gI / gW, P: gP / gW };
      d.stone = { NH: ebmGeom.stone(d, 1), SH: ebmGeom.stone(d, -1) };
      d.iceEdge = { NH: ebmGeom.iceEdge(d, 1), SH: ebmGeom.iceEdge(d, -1) };
      return d;
    }

    // ---- driver --------------------------------------------------------------------------------
    const stepsPerDay = Math.round(86400 / dt);
    // energy stored in the air (enthalpy, latent heat, kinetic), the ocean (all layers, with sea ice) and the land, J per m2 of planet
    function totalEnergy() {
      const cw = CW / Math.max(1, p.ocAccel); let e = 0, w = 0;
      for (let j = 0; j < nlat; j++) {
        let r = 0;
        for (let i = 0; i < nlon; i++) {
          const k = j * nlon + i, ip = j * nlon + (i + 1 === nlon ? 0 : i + 1);
          for (let l = 0; l < NL; l++) {
            // kinetic energy of the air that actually moves: each face wind counts with the open share of its face (terrain blocks the rest)
            const ke = 0.25 * (hU[l][k] * u[l][k] * u[l][k] + hU[l][ip] * u[l][ip] * u[l][ip] + hV[l][k] * v[l][k] * v[l][k] + hV[l][k + nlon] * v[l][k + nlon] * v[l][k + nlon]);
            r += MASS * (CP * th[l][k] * PI[l] + LV * (CLASSIC ? (l === NB ? q[k] : 0) : qL[l][k]) + ke);
          }
          if (geo[k] === LAND) r += CT * Tl[k] + CD * Td[k] - LF_W * snow[k] + eIce[k]; else { r += E[k]; for (let m = 0; m < nz[k]; m++) r += cw * hL[m][k] * To[m][k]; }
        }
        e += r * cosc[j]; w += cosc[j] * nlon;
      }
      return e / w;
    }
    // budget (p.budget): J m-2 gained in each part of the time step; "physics" is net of the radiation at the top of the atmosphere
    const bud = { dynamics: 0, physics: 0, oceanCurrents: 0, filter: 0, oceanMixing: 0, toa: 0, t: 0 };
    function toaNow() { let s = 0, w = 0; for (let j = 0; j < nlat; j++) { let r = 0; for (let i = 0; i < nlon; i++) r += asrF[j * nlon + i] - olrF[j * nlon + i]; s += r * cosc[j]; w += cosc[j] * nlon; } return s / w; }
    // ---- energy fixer ----
    const fix = { rate: 0, leak: 0, deficit: 0, e0: NaN, toa: 0, heat: 0, t: 0, rev: -1, lastToa: NaN }; // rate: W m-2 of uniform heating now applied
    const FIXN = 16, colHeat = PS / G * CP; // J m-2 K-1 of the whole air column
    function fixApply(m) { // uniform temperature change of the air for m steps of the present rate
      if (!fix.rate) return; const dT = fix.rate * m * dt / colHeat;
      for (let l = 0; l < NL; l++) { const T = th[l], a = dT / PI[l]; for (let k = 0; k < n; k++) T[k] += a; }
      fix.heat += fix.rate * m * dt;
    }
    function fixUpdate() { // close a window: what the model gained beyond the radiation and the fixer's own heating is the leak
      const e1 = totalEnergy();
      if (fix.rev === stRev && isFinite(fix.e0) && fix.t > 0) {
        const leak = (e1 - fix.e0 - fix.toa - fix.heat) / fix.t, a = Math.min(1, fix.t / (p.fixDays * 86400));
        fix.leak += a * (leak - fix.leak); fix.deficit += e1 - fix.e0 - fix.toa;
        fix.rate = Math.max(-30, Math.min(30, -fix.leak - fix.deficit / (p.fixCloseDays * 86400)));
      }
      fix.e0 = e1; fix.toa = 0; fix.heat = 0; fix.t = 0; fix.rev = stRev;
    }
    function step(nsteps) {
      const B = !!p.budget, FX = p.energyFix && !p.noPhys;
      for (let s = 0; s < nsteps; s++) {
        let e0 = B ? totalEnergy() : 0, e1;
        if (nstep % stepsPerDay === 0) { oceanDiffusion(86400); oceanDeep(86400); if (B) { e1 = totalEnergy(); bud.oceanMixing += e1 - e0; e0 = e1; } }
        if (nstep % (diurnal ? 4 : stepsPerDay) === 0) setSolar();
        dynStep();
        if (B) { e1 = totalEnergy(); bud.dynamics += e1 - e0; e0 = e1; }
        if (!p.noPhys) physics();
        if (B) { e1 = totalEnergy(); const f = (toaNow() + p.geoFlux) * dt; bud.physics += e1 - e0 - f; bud.toa += f; e0 = e1; }
        if (nstep % 2 === 1 && !p.noPhys) oceanStep(2 * dt);
        if (B) { e1 = totalEnergy(); bud.oceanCurrents += e1 - e0; e0 = e1; }
        if (nstep % 16 !== 0 && !p.noPhys) { for (let f = 0; f < NL; f++) filt(th[f], wC, nlat); }
        if (nstep % 16 === 0) { for (let f = 0; f < NL; f++) { filt(u[f], wC, nlat); filt(v[f], wE, nlat + 1); filt(th[f], wC, nlat); } filt(eta, wC, nlat); }
        if (B) { e1 = totalEnergy(); bud.filter += e1 - e0; bud.t += dt; }
        if (FX) { fixApply(1); fix.toa += (toaNow() + p.geoFlux) * dt; fix.t += dt; if (nstep % FIXN === FIXN - 1) fixUpdate(); }
        if (nstep % 8 === 0) accumulate();
        if (tr.on && nstep % 8 === 7) tracerStep(8 * dt);
        nstep++; time += dt; acc.t += dt;
      }
    }
    const zedM = F(), netM = F(); let zedT = -1, netT = 0;
    function snapshot() {
      const f32 = a => Float32Array.from(a);
      const c = (U, V) => { // winds at cell centres
        const a = new Float32Array(n), b = new Float32Array(n);
        for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
          const k = j * nlon + i, ip = i + 1 === nlon ? 0 : i + 1;
          a[k] = 0.5 * (U[k] + U[j * nlon + ip]); b[k] = 0.5 * (V[k] + V[k + nlon]);
        }
        return [a, b];
      };
      const [ul, vl] = c(u[NB], v[NB]), [uu, vu] = c(u[LJ], v[LJ]), [uc, vc] = c(uo, vo);
      const ice = new Float32Array(n), z = new Float32Array(n), psa = new Float32Array(n), t500 = new Float32Array(n), pr = new Float32Array(n);
      let gT = 0, gW = 0, gI = 0, gImb = 0, bad = false;
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i;
        ice[k] = geo[k] !== LAND && E[k] < 0 ? -E[k] / LF : 0;
        z[k] = p.cExt * p.cExt * eta[k] / G; psa[k] = p.cExt * p.cExt * eta[k] * RHO_A / 100; pr[k] = precip[k] * 86400;
        t500[k] = (CLASSIC ? 0.5 * (th[0][k] + th[1][k]) : wLo[LH] * th[LH + 1][k] + wHi[LH] * th[LH][k]) * PIM - 273.15;
        gT += TaC[k] * cosc[j]; gW += cosc[j]; gI += (ice[k] > 0 ? 1 : 0) * cosc[j]; gImb += (asrF[k] - olrF[k]) * cosc[j];
        if (!(TaC[k] > -273 && TaC[k] < 400) || ![Ts[k], precip[k], cloud[k], q[k], ul[k], vl[k], uu[k], vu[k], asrF[k], olrF[k]].every(Number.isFinite)) bad = true;
      }
      // waves: mid-level height with its zonal mean removed (and a running mean of it, which keeps the stationary part),
      // and the mid-level vertical motion
      const zed = new Float32Array(n), om = new Float32Array(n), Pa = phi[LH], Pb = phi[LH + 1], Wm = W[LH];
      creUpdate();
      const dtz = zedT < 0 ? 0 : Math.max(0, time - zedT); netT = Math.min(netT + dtz, 365 * 86400); // net radiation: mean over the run so far, up to a year
      const wn = zedT < 0 ? 1 : dtz / Math.max(netT, 1);
      for (let k = 0; k < n; k++) netM[k] += wn * (asrF[k] - olrF[k] - netM[k]);
      const wgt = zedT < 0 ? 1 : 1 - Math.exp(-Math.max(0, time - zedT) / (10 * 86400)); zedT = time;
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon; let m = 0;
        for (let i = 0; i < nlon; i++) m += Pa[o + i] + Pb[o + i];
        m /= 2 * nlon;
        for (let i = 0; i < nlon; i++) { const k = o + i; zed[k] = (0.5 * (Pa[k] + Pb[k]) - m) / G; zedM[k] += wgt * (zed[k] - zedM[k]); om[k] = -Wm[k] * PS / NL * 864; }
      }
      for (let k = 0; k < n; k++) if (sol2[k] > 5) albShow[k] = 1 - asrF[k] / sol2[k]; // night side keeps its last daytime value
      // baroclinic waves: jet-level eddy kinetic energy, the heat the eddies carry poleward near the surface, and the Eady
      // growth rate 0.31 f |dU/dz| / N between the lowest level and the jet level (how fast such waves should grow)
      const eke = new Float32Array(n), vT = new Float32Array(n), eady = new Float32Array(n), ue = new Float32Array(n), ve = new Float32Array(n), TJ = th[LJ], TB = th[NB];
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon; let mu = 0, mv = 0, ml = 0, mt = 0;
        for (let i = 0; i < nlon; i++) { mu += uu[o + i]; mv += vu[o + i]; ml += vl[o + i]; mt += TB[o + i]; }
        mu /= nlon; mv /= nlon; ml /= nlon; mt /= nlon; const sgn = lat[j] >= 0 ? 1 : -1;
        for (let i = 0; i < nlon; i++) {
          const k = o + i, a = uu[k] - mu, b = vu[k] - mv; eke[k] = 0.5 * (a * a + b * b);
          vT[k] = sgn * (vl[k] - ml) * (TB[k] - mt) * PI1;
          const dz = Math.max(100, (phi[LJ][k] - phi[NB][k]) / G), n2 = Math.max(1e-6, G / (0.5 * (TJ[k] + TB[k])) * (TJ[k] - TB[k]) / dz);
          eady[k] = 0.31 * Math.abs(fc[j]) * Math.hypot(uu[k] - ul[k], vu[k] - vl[k]) / (Math.sqrt(n2) * dz) * 86400;
          ue[k] = ekU[k] / ML; ve[k] = ekV[k] / ML; // Ekman drift averaged over the mixed layer, m/s
        }
      }
      return {
        lev: p.dbgLev ? (() => { const o = { th: [], vT: [], uv: [], vv: [], u: [] };
          for (let l = 0; l < NL; l++) { const zt = [], zvt = [], zuv = [], zvv = [], zu = [];
            for (let j = 0; j < nlat; j++) { let mt = 0, mv = 0, mu = 0, a = 0, b = 0, c = 0; const r = j * nlon;
              for (let i = 0; i < nlon; i++) { mt += th[l][r + i]; mu += u[l][r + i]; mv += 0.5 * (v[l][r + i] + v[l][r + nlon + i]); }
              mt /= nlon; mu /= nlon; mv /= nlon;
              for (let i = 0; i < nlon; i++) { const vv = 0.5 * (v[l][r + i] + v[l][r + nlon + i]) - mv; a += vv * (th[l][r + i] - mt); b += vv * (u[l][r + i] - mu); c += vv * vv; }
              zt.push(mt); zu.push(mu); zvt.push(a / nlon); zuv.push(b / nlon); zvv.push(c / nlon); }
            o.th.push(zt); o.vT.push(zvt); o.uv.push(zuv); o.vv.push(zvv); o.u.push(zu); }
          o.v2 = Array.from(v[2]).slice(0, n); o.t6 = Array.from(th[6]); o.ev = Array.from(evap, x => x * 86400); return o; })() : null,
        eke, vT, eady, ue, ve, ocUp: f32(ocUp), ud: MOC ? f32(oUd) : null, vd: MOC ? f32(oVd) : null,
        biome: Float32Array.from(biome), alb: f32(albShow),
        zed, zedM: f32(zedM), netM: f32(netM), creS: BAND ? f32(creS) : null, creL: BAND ? f32(creL) : null, cre: BAND ? creGlobal() : null, om,
        time, year: time / yearSec, bad, orb: Object.assign({}, orb), global: { Ta: gT / gW, ice: gI / gW, imbalance: gImb / gW },
        Ts: f32(Ts), Ta: f32(TaC), ul, vl, uu, vu, uc, vc, ice, z, psa, sol: f32(sol2), t500, precip: pr, q: Float32Array.from(q, x => x * 1000),
        to2: OCN ? layerField(thermoL) : null, to3: OCN ? layerField(-1) : null, depth: f32(depth), sss: OCN ? f32(Ss) : null, ocZ: OCN ? oceanSection() : null, ocean: oceanMeans(), gasF, fix: { rate: fix.rate, leak: fix.leak },
        cloud: f32(cloud), soil: Float32Array.from(Wsoil, x => x / p.soilMax), snow: f32(snow), Td: f32(Td), iceH: p.iceAccel > 0 ? f32(iceH) : null, iceVol: p.iceAccel > 0 ? iceVolume() : null, tree: p.vegDyn > 0 && vegOn ? f32(vTree) : null, grass: p.vegDyn > 0 && vegOn ? f32(vGrass) : null, cLand: vegOn ? f32(cLand) : null,
        carbon: car.on ? { ppm: car.atm / PPM_GT, atm: car.atm, land: car.land, surf: car.surf, deep: car.deep, npp: car.npp, resp: car.resp, sea: car.sea, weath: car.weath, volc: car.volc, emit: car.emit } : null, elev: f32(elev), tracer: tracerSnap()
      };
    }
    // temperature of one lower layer as a map (l < 0: the water at the sea floor); columns too shallow for it show the layer above
    function layerField(l) {
      const out = new Float32Array(n);
      for (let k = 0; k < n; k++) { const m = Math.min(nz[k], l < 0 ? NLO : l + 1); out[k] = m ? To[m - 1][k] : p.Tf + Math.max(E[k], 0) / Co; }
      return out;
    }
    function oceanSection() { // zonal-mean temperature of every layer (mixed layer first), NaN where a latitude has no water that deep
      const T = new Float32Array(NO * nlat).fill(NaN), S = new Float32Array(NO * nlat).fill(NaN);
      for (let j = 0; j < nlat; j++) for (let l = 0; l < NO; l++) {
        let s = 0, w = 0, ss = 0;
        for (let i = 0; i < nlon; i++) { const k = j * nlon + i; if (geo[k] === LAND) continue; if (l === 0) { s += p.Tf + Math.max(E[k], 0) / Co; ss += Ss[k]; w++; } else if (l <= nz[k]) { s += hL[l - 1][k] * To[l - 1][k]; ss += hL[l - 1][k] * So[l - 1][k]; w += hL[l - 1][k]; } }
        if (w > 0) { T[l * nlat + j] = s / w; S[l * nlat + j] = ss / w; }
      }
      return { T, S, z: [0, ...zTop], layers: NO, psi: MOC ? Float32Array.from(mocPsi) : null };
    }
    // area means over the ocean: layer temperatures (°C, volume-weighted), mean depth, and heat content relative to freezing (J per m2 of ocean)
    function oceanMeans() {
      const cw = CW / Math.max(1, p.ocAccel), sT = new Float64Array(NLO), sV = new Float64Array(NLO); let a = 0, s1 = 0, h = 0, dz = 0;
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i; if (geo[k] === LAND) continue;
        const w = cosc[j]; a += w; s1 += w * (p.Tf + Math.max(E[k], 0) / Co); h += w * E[k]; dz += w * depth[k];
        for (let l = 0; l < nz[k]; l++) { const v = w * hL[l][k]; sT[l] += v * To[l][k]; sV[l] += v; h += v * cw * (To[l][k] - p.Tf); }
      }
      if (!a) return null;
      const tl = Array.from(sT, (x, l) => sV[l] ? x / sV[l] : NaN); let u = 0, uv = 0, d = 0, dv = 0;
      for (let l = 0; l < NLO; l++) if (l <= thermoL) { u += sT[l]; uv += sV[l]; } else { d += sT[l]; dv += sV[l]; }
      return { layers: NO, t1: s1 / a, t2: uv ? u / uv : null, t3: dv ? d / dv : null, tl, zMid: Array.from(zMid), thermoZ: zTop[thermoL + 1], meanDepth: dz / a, maxDepth: stackD, heat: h / a };
    }
    // warm anomaly injection (wave-maker experiments): amp K added to potential temperature
    // at every level, Gaussian in horizontal space with the given width in degrees
    function perturb(latC, lonC, amp, widthDeg) {
      amp = amp || 8; widthDeg = widthDeg || 10;
      const w2 = widthDeg * widthDeg, ca = Math.max(0.2, Math.cos(latC * DEG));
      for (let j = 0; j < nlat; j++) {
        const dlat = (lat[j] / DEG - latC);
        for (let i = 0; i < nlon; i++) {
          const lon = -180 + (i + 0.5) * 360 / nlon;
          let dlon = lon - lonC; while (dlon > 180) dlon -= 360; while (dlon < -180) dlon += 360;
          const wgt = amp * Math.exp(-(dlat * dlat + dlon * dlon * ca * ca) / w2);
          if (wgt < 1e-3) continue;
          const k = j * nlon + i;
          for (let l = 0; l < NL; l++) th[l][k] += wgt;
        }
      }
      stRev++;
    }
    function setParams(np) { Object.assign(p, np); }
    function setGeo(g, e, b) {
      for (let k = 0; k < n; k++) {
        if (g[k] === geo[k]) continue;
        if (g[k] === LAND && geo[k] !== LAND) { Tl[k] = Td[k] = Ts[k]; snow[k] = 0; }
        if (g[k] !== LAND && geo[k] === LAND) { snow[k] = 0; Ss[k] = p.ocSalt; iceP[k] = 0; E[k] = Tl[k] > p.Tf ? Co * (Tl[k] - p.Tf) : -LF * 0.5; nz[k] = 0; }
        if (g[k] === LAND) nz[k] = 0;
      }
      geo.set(g); setElev(e); if (b) bathy.set(b); buildDepth(); setLayers(false); ebmGeom = EBM.createModel(p, geo); buildOceanMask(); stRev++;
    }
    // ---- hooks for the WebGPU driver (gpu-dyn.js) ------------------------------------------------
    // The GPU advances the atmosphere, land and the surface energy budget in chunks of steps; the ocean, the
    // orbit and the diagnostics stay here and run once per chunk on the state it hands back.
    let lastOcDay = -1;
    function physParams() { // every scalar the column physics and the drag use, in the same form as physics()
      const Abase = p.A - 5.35 * Math.log(Math.max(p.co2, 1e-6)) - gasLw, near = (1 - sig[NB]) / 0.25, rb = (p.radLow - 0.5) * 8, dmin = p.dthMinLev / (PIC1 - PIC0);
      let NS = 0; for (let l = 0; l < NL; l++) if (sig[l] >= 0.8) NS++;
      return {
        efix: p.energyFix ? fix.rate * dt / colHeat : 0,
        Abase, olrCold: (p.A - 80 * p.B) * Math.max(0.2, Abase / p.A), B: p.B, Blocal: p.Blocal, tN, tS, windMax: p.windMax,
        qSR: 1 - (1 - p.qSurfRatio) * near, wF: 1 - (1 - p.windFrac) * near, rb, ra: 1 - rb / 2, rst: Math.min(1, dt / (p.tauStrat * 86400)),
        kmix: Math.min(0.25, p.mixDepth * p.mixDepth * NL * NL * dt / (p.tauMix * 86400)), LC: LV / CP, dmin, dmax: p.dthInv / (PIC1 - PIC0), rinv: Math.min(0.5, dt / (p.tauInv * 86400)),
        NSrc: Math.max(NS, 1), rc: Math.min(1, dt / (p.tauConv * 3600)), hc: dt / (CP * MASS), lapse: p.lapse * G / 9.81 * 1004 / CP, Hq: p.oroScale * 9.81 / G,
        pe: 1 - Math.exp(-dt / (2 * 86400)), sfcLapse: p.sfcLapse, gust: p.gust, chFac: RHO_A * p.Cd, swAtm: p.swAtm, lw0: p.lw0, lwK: p.lwK, geoFlux: p.geoFlux,
        albLand: p.albLand, albIce: p.albIce, soilMax: p.soilMax, blRH: p.blRH, CT, CD, landK: p.landK, snowAlb: p.snowAlb, snowDeep: p.snowDeep, albSheet: p.albSheet, snowRamp: p.snowRamp, snowMax: p.snowMax, LFW: LF_W, Tf: p.Tf, Co, LF, iceRamp: p.iceRamp, kIce: p.kIce, radLow: p.radLow,
        ascentEff: p.ascentEff, dthMin: p.dthMin, MASS, PS, dt, PI0, PI1, PIM, LQ, tStrat: p.tStrat, dragTop: p.dragTop, dragFac: p.dragFac,
        co2v: Math.max(p.co2, 1e-6) * 280e-6, ch4v: Math.max(p.ch4ppm, 1e-4) * 1e-6, wRel: Math.min(1, p.radHours / 6), wSc: PS / NL / p.cldOmega, hk: G / (CP * PS / NL),
        cldStab: p.cldStab, cldLts: p.cldLts, cldLev, cldRH: p.cldRH, convDry: p.convDry, stratRH: p.stratRH, rhCrit: p.rhCrit, iceSat: p.iceSat, cldLow: p.cldLow, cldBack: p.cldBack, cldMax: p.cldMax, cldConv: p.cldConv, cldCap: p.cldCap, cldWater: p.cldWater, h2oScale: p.h2oScale,
        tauDragOcean: p.tauDragOcean * 86400, tauDragLand: p.tauDragLand * 86400, sponge: !CLASSIC && NL >= 6 ? 1 / (1 + dt / (p.tauSponge * 86400)) : 1, CP, LV, RV
      };
    }
    function gpuPre(m) { // before a chunk of m steps: daily ocean heat transport, position of the star (at the middle of the chunk)
      solLead = 0.5 * (m || 0) * dt;
      const day = Math.floor(nstep / stepsPerDay);
      if (day !== lastOcDay) { lastOcDay = day; oceanDiffusion(86400); oceanDeep(86400); }
      setSolar();
    }
    function gpuPost(m, dE) { // after a chunk of m steps: the arrays in state/sfc now hold the GPU's result
      for (let k = 0; k < n; k++) if (geo[k] !== LAND) E[k] += dE[k];
      const ns = Math.max(1, Math.ceil(m * dt / (p.ocDt || 1800))); // ocean sub-steps of at most half an hour (the layer depth is polar-filtered every step)
      for (let s = 0; s < ns; s++) oceanStep(m * dt / ns);
      if (p.energyFix) { // the GPU applied fix.rate through the physics (efix); the radiation over the chunk is taken from its two ends
        const tn = toaNow() + p.geoFlux; fix.toa += 0.5 * (tn + (isFinite(fix.lastToa) ? fix.lastToa : tn)) * m * dt; fix.lastToa = tn;
        fix.heat += fix.rate * m * dt; fix.t += m * dt; fixUpdate();
      }
      let sn = 0, ss = 0, sw = 0;
      for (let j = 0; j < nlat; j++) {
        let a = 0; for (let i = 0; i < nlon; i++) a += TaC[j * nlon + i];
        if (j < nlat / 2) { ss += a * cosc[j]; sw += nlon * cosc[j]; } else sn += a * cosc[j];
      }
      tN = sn / sw; tS = ss / sw;
      for (let k = 0; k < n; k++) W[LH][k] = 0;
      for (let l = 0; l <= LH; l++) { // mid-level vertical motion for the display (the GPU keeps its own copy for the dynamics)
        const U = u[l], V = v[l], HU = hU[l], HV = hV[l], Wm = W[LH];
        for (let j = 0; j < nlat; j++) {
          const o = j * nlon, rd = 1 / (RE * cosc[j]), ce = cose[j], cn = cose[j + 1];
          for (let i = 0; i < nlon; i++) {
            const ip = o + (i + 1 === nlon ? 0 : i + 1), k = o + i;
            Wm[k] += ((U[ip] * HU[ip] - U[k] * HU[k]) / dlam + (V[k + nlon] * cn * HV[k + nlon] - V[k] * ce * HV[k]) / dphi) * rd;
          }
        }
      }
      hydro(); accumulate(); tracerStep(m * dt);
      nstep += m; time += m * dt; acc.t += m * dt;
    }
    // ---- tracers: a passive dye in the air (every level) and in the ocean mixed layer, carried by the model's winds and
    // surface currents. Moved on the CPU in sub-steps of its own, so it works the same in CPU and GPU runs.
    const trA = [], trD = [], trO = F(), trB = F(), trU = F(), trV = F(), tr = { on: false, kind: 0, src: null, relA: 0, relO: 0 };
    function tracer(m) {
      if (m.clear) { tr.on = false; tr.src = null; tr.relA = tr.relO = 0; trO.fill(0); for (const a of trA) a.fill(0); return; }
      if (!trA.length) for (let l = 0; l < NL; l++) { trA.push(F()); trD.push(F()); }
      if (m.kind != null) tr.kind = m.kind;
      if (m.stop) { tr.src = null; return; }
      if (!(m.k >= 0 && m.k < n)) return;
      const sea = !!m.sea && geo[m.k] === OCEAN, cj = cosc[Math.floor(m.k / nlon)];
      tr.on = true; tr.src = m.cont ? { k: m.k, sea } : null;
      if (sea) { trO[m.k] += 1; tr.relO += cj; } else { trA[NB][m.k] += 1; tr.relA += cj; }
    }
    const TRC = 0.2;
    function tracerStep(dtT) {
      if (!tr.on) return;
      if (tr.src) { // a steady source: one puff's worth a day
        const k = tr.src.k, a = dtT / 86400, cj = cosc[Math.floor(k / nlon)];
        if (tr.src.sea && geo[k] === OCEAN) { trO[k] += a; tr.relO += a * cj; } else if (!tr.src.sea) { trA[NB][k] += a; tr.relA += a * cj; }
      }
      // air: upwind transport by the mass flux through the open part of each face; the vertical flux closes each cell's budget
      let cm = 0;
      for (let l = 0; l < NL; l++) { const U = u[l], V = v[l]; for (let j = 0; j < nlat; j++) { const o = j * nlon, rx = 1 / (RE * Math.max(cosc[j], TRC) * dlam), ry = 1 / (RE * dphi); for (let i = 0; i < nlon; i++) { const c = Math.abs(U[o + i]) * rx + Math.abs(V[o + i]) * ry; if (c > cm) cm = c; } } }
      const ns = Math.min(400, Math.max(1, Math.ceil(cm * dtT / 0.45))), h = dtT / ns;
      for (let l = 0; l < NL; l++) {
        const U = u[l], V = v[l], HU = hU[l], HV = hV[l], Dl = trD[l];
        for (let j = 0; j < nlat; j++) {
          const o = j * nlon, rd = 1 / (RE * cosc[j]), ce = cose[j], cn = cose[j + 1];
          for (let i = 0; i < nlon; i++) { const ip = o + (i + 1 === nlon ? 0 : i + 1), k = o + i; Dl[k] = ((U[ip] * HU[ip] - U[k] * HU[k]) / dlam + ((j < nlat - 1 ? V[k + nlon] * cn * HV[k + nlon] : 0) - (j > 0 ? V[k] * ce * HV[k] : 0)) / dphi) * rd; }
        }
      }
      for (let k = 0; k < n; k++) { let m = 0; for (let l = 0; l < NL; l++) m += trD[l][k]; trB[k] = m / NL; }
      for (let s = 0; s < ns; s++) {
        for (let l = 0; l < NL; l++) {
          const U = u[l], V = v[l], HU = hU[l], HV = hV[l], Q = trA[l], T = colTmp; T.set(Q);
          for (let j = 0; j < nlat; j++) {
            const o = j * nlon, rd = h / (RE * cosc[j]), rdx = h / (RE * Math.max(cosc[j], TRC)), ce = cose[j], cn = cose[j + 1]; // east-west transport is slowed in the rows nearest the poles, where the cells are narrow
            for (let i = 0; i < nlon; i++) {
              const im = o + (i === 0 ? nlon - 1 : i - 1), ip = o + (i + 1 === nlon ? 0 : i + 1), k = o + i, c = T[k];
              const ue = U[ip] * HU[ip], uw = U[k] * HU[k], vs = j > 0 ? V[k] * ce * HV[k] : 0, vn = j < nlat - 1 ? V[k + nlon] * cn * HV[k + nlon] : 0;
              const fx = ue * (ue > 0 ? c : T[ip]) - uw * (uw > 0 ? T[im] : c);
              const fy = (vn !== 0 ? vn * (vn > 0 ? c : T[k + nlon]) : 0) - (vs !== 0 ? vs * (vs > 0 ? T[k - nlon] : c) : 0);
              Q[k] = c - fx / dlam * rdx - fy / dphi * rd; // pure flux form: the total is kept exactly
            }
          }
        }
        for (let k = 0; k < n; k++) {
          let cum = 0;
          for (let l = 0; l < NL - 1; l++) { // air leaving the bottom of level l (per second, as a share of the level's mass)
            cum -= trD[l][k] - trB[k];
            const f = h * cum * (cum > 0 ? trA[l][k] : trA[l + 1][k]); trA[l][k] -= f; trA[l + 1][k] += f;
          }
        }
        for (let l = 0; l < NL; l++) { const Q = trA[l]; for (let k = 0; k < n; k++) if (Q[k] < 0) Q[k] = 0; }
      }
      // turbulent and convective mixing between neighbouring levels: half a day near the ground, slower aloft, faster where it rains
      for (let l = NL - 2, tau = 0.5 * 86400; l >= 0; l--, tau = Math.min(tau * 2, 20 * 86400)) {
        const A = trA[l], B = trA[l + 1];
        for (let k = 0; k < n; k++) { const x = 0.5 * Math.min(1, dtT / tau * (1 + precip[k] * 43200)) * (B[k] - A[k]); A[k] += x; B[k] -= x; }
      }
      if (tr.kind === 1) { // smoke or dust: settles in about 20 days and is washed out by rain
        for (let l = 0; l < NL; l++) { const Q = trA[l]; for (let k = 0; k < n; k++) Q[k] *= Math.exp(-dtT / 86400 * (0.05 + 0.3 * precip[k] * 86400)); }
      }
      // sea: a floating tracer in the mixed layer, carried by the surface currents plus the wind's Ekman drift, so it
      // gathers where surface water converges
      let co = 0;
      for (let j = 0; j < nlat; j++) {
        const o = j * nlon, rx = 1 / (RE * Math.max(cosc[j], 0.2) * dlam), ry = 1 / (RE * dphi);
        for (let i = 0; i < nlon; i++) {
          const k = o + i, kw = o + (i === 0 ? nlon - 1 : i - 1), wet = geo[k] === OCEAN;
          trU[k] = wet && geo[kw] === OCEAN ? p.ocAdv * uo[k] + 0.5 * (ekU[k] + ekU[kw]) / ML : 0;
          trV[k] = wet && j > 0 && geo[k - nlon] === OCEAN ? (p.ocAdv * vo[k] + 0.5 * (ekV[k] + ekV[k - nlon]) / ML) * cose[j] : 0;
          const c = Math.abs(trU[k]) * rx + Math.abs(trV[k]) * ry; if (c > co) co = c;
        }
      }
      const no = Math.min(400, Math.max(1, Math.ceil(co * dtT / 0.25))), ho_ = dtT / no;
      for (let s = 0; s < no; s++) {
        for (let k = 0; k < n; k++) colTmp[k] = geo[k] === OCEAN ? trO[k] : 0;
        for (let j = 0; j < nlat; j++) {
          const o = j * nlon, rd = ho_ / (RE * Math.max(cosc[j], 0.2));
          for (let i = 0; i < nlon; i++) {
            const k = o + i; if (geo[k] !== OCEAN) { trO[k] = 0; continue; }
            const im = i === 0 ? nlon - 1 : i - 1, ip = i + 1 === nlon ? 0 : i + 1, c = colTmp[k];
            const ue = trU[o + ip], uw = trU[k], vs = trV[k], vn = j < nlat - 1 ? trV[k + nlon] : 0;
            const fx = ue * (ue > 0 ? c : colTmp[o + ip]) - uw * (uw > 0 ? colTmp[o + im] : c);
            const fn = vn > 0 ? vn * c : vn < 0 ? vn * colTmp[k + nlon] : 0, fs = vs > 0 ? vs * colTmp[k - nlon] : vs < 0 ? vs * c : 0;
            trO[k] = Math.max(0, c - (fx / dlam + (fn - fs) / dphi) * rd);
          }
        }
      }
    }
    function tracerSnap() { // column-mean air tracer and mixed-layer tracer as % of their present peak, and the share of the release still there
      if (!tr.on) return null;
      const air = new Float32Array(n), sea = new Float32Array(n); let ma = 0, mo = 0, ta = 0, to = 0;
      for (let j = 0; j < nlat; j++) for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i; let a = 0; for (let l = 0; l < NL; l++) a += trA[l][k]; a /= NL;
        air[k] = a; sea[k] = geo[k] === OCEAN ? trO[k] : NaN; if (a > ma) ma = a; if (trO[k] > mo) mo = trO[k]; ta += a * NL * cosc[j]; to += trO[k] * cosc[j];
      }
      for (let k = 0; k < n; k++) { air[k] *= 100 / (ma || 1); sea[k] *= 100 / (mo || 1); }
      return { air: tr.relA > 0 ? air : null, sea: tr.relO > 0 ? sea : null, keptA: tr.relA > 0 ? ta / tr.relA : NaN, keptO: tr.relO > 0 ? to / tr.relO : NaN, peakA: ma, peakO: mo, kind: tr.kind, src: !!tr.src };
    }
    // ---- one column, and one latitude row of columns, for the grid-cell explorer ---------------------
    function colAir(k, l) { // temperature (K), humidity (kg/kg) and saturation humidity of level l (0 is the top)
      const T = th[l][k] * PI[l], qv = CLASSIC ? (l === NB ? q[k] : 0) : qL[l][k]; return [T, qv, qsat(T, sig[l] * PS)];
    }
    function column(k) {
      if (!(k >= 0 && k < n)) return null;
      const j = Math.floor(k / nlon), i = k % nlon, ip = j * nlon + (i + 1) % nlon, lev = []; let z = 0, pLow = PS, Tlow = NaN;
      for (let l = NL - 1; l >= 0; l--) {
        const [T, qv, qs] = colAir(k, l), pm = sig[l] * PS;
        z += RD * (isFinite(Tlow) ? 0.5 * (T + Tlow) : T) / G * Math.log(pLow / pm); pLow = pm; Tlow = T;
        lev.unshift({ p: pm / 100, z: z / 1000, T: T - 273.15, q: qv * 1000, rh: (CLASSIC && l !== NB) || !(qs > 1e-30) ? NaN : 100 * qv / qs, u: 0.5 * (u[l][k] + u[l][ip]), v: 0.5 * (v[l][k] + v[l][k + nlon]), tr: tr.on && tr.relA > 0 ? trA[l][k] : null });
      }
      const o = { k, j, levels: lev, Ts: Ts[k], Ta: TaC[k], land: geo[k] === LAND };
      if (geo[k] === LAND) o.soil = { top: Tl[k], deep: Td[k], snow: snow[k], water: Wsoil[k] / p.soilMax, ice: iceH[k] };
      else {
        o.ice = E[k] < 0 ? -E[k] / LF : 0; o.ocean = [{ top: 0, bot: ML, T: p.Tf + Math.max(E[k], 0) / Co, S: Ss[k] }];
        for (let l = 0, zt = ML; l < nz[k]; l++) { o.ocean.push({ top: zt, bot: zt + hL[l][k], T: To[l][k], S: So[l][k] }); zt += hL[l][k]; }
      }
      return o;
    }
    function slice(j) { // air temperature of every level and ocean temperature and thickness of every layer along latitude row j
      if (!(j >= 0 && j < nlat)) return null;
      const T = new Float32Array(NL * nlon), oT = new Float32Array(NO * nlon).fill(NaN), oH = new Float32Array(NO * nlon);
      for (let i = 0; i < nlon; i++) {
        const k = j * nlon + i; for (let l = 0; l < NL; l++) T[l * nlon + i] = th[l][k] * PI[l] - 273.15;
        if (geo[k] === LAND) continue;
        oT[i] = p.Tf + Math.max(E[k], 0) / Co; oH[i] = ML; for (let l = 0; l < nz[k]; l++) { oT[(l + 1) * nlon + i] = To[l][k]; oH[(l + 1) * nlon + i] = hL[l][k]; }
      }
      return { j, nl: NL, no: NO, T, oT, oH };
    }
    // ---- save and reload a run: every field the model carries forward, as 32-bit copies ----------------
    const PROG = { u, v, th, eta, qL, E, Tl, Td, Ts, Wsoil, snow, iceH, bedOff, eIce, vTree, vGrass, vegV, vegN, cLand, albL, bT, bT2, bP, biome, uo, vo, ho, To, Ss, So, iceP };
    function dump() {
      const A = {}; for (const [k, a] of Object.entries(PROG)) A[k] = Array.isArray(a) ? a.map(x => Float32Array.from(x)) : Float32Array.from(a);
      return { n, nl: NL, nlo: NLO, time, nstep, bioT, bioLast, vegOn, co2: p.co2, car: Object.assign({}, car), fix: { rate: fix.rate, leak: fix.leak }, A };
    }
    function restore(d) {
      if (!d || d.n !== n || d.nl !== NL || d.nlo !== NLO) return false;
      for (const [k, a] of Object.entries(PROG)) { const b = d.A[k]; if (!b) continue; if (Array.isArray(a)) a.forEach((x, l) => { if (b[l] && b[l].length === x.length) x.set(b[l]); }); else if (b.length === a.length) a.set(b); }
      time = d.time; nstep = d.nstep; bioT = d.bioT; bioLast = d.bioLast; vegOn = d.vegOn; p.co2 = d.co2; Object.assign(car, d.car);
      fix.rate = d.fix.rate; fix.leak = d.fix.leak; fix.deficit = 0; fix.e0 = NaN; fix.lastToa = NaN;
      if (p.iceAccel > 0) elevFromIce();
      stRev++; hydro(); return true;
    }
    return { params: p, geo, step, snapshot, column, slice, tracer, dump, restore, means, resetAcc, setParams, setGeo, perturb, stepsPerDay, dt, diurnal, solarDay, nlev: NL, sigma: sig, state: { u, v, th, eta, q, qL, E, Tl, Td, snow, iceH, bedOff, eIce, vTree, vGrass, cLand, car, uo, vo, ho, D, To, Ss, So, depth, hL, nz }, oceanDeep, oceanMeans, radCRE, totalEnergy, budget: bud, fix,
      gpu: { rot: () => ({ om2: 2 * OMEGA, rev: rotRev }), physParams, pre: gpuPre, post: gpuPost, rev: () => stRev, sfc: { Tl, Wsoil, Ts, precip, evap, cloud, taux, tauy, netSfc, asrF, olrF, TaC, Td, snow }, rad: { on: BAND, every: radEvery, nr: NR, ray: p.rayScale, mw: 287 / RD, pre: gpuRadPre, cpu: { step: radStep, H: radH, sw: radSw, l0: radL0, kl: radKl, wBar }, G, o3: radIn && radIn.o3, sfrac: radIn && radIn.sfrac, aer: radIn && radIn.aer }, fixed: { rAv, rAn, rMu, geo, elev, dzdx, dzdy, sol2, E, albL }, thick: { hC, hU, hV }, albO, hemiW, sig },
      // everything the WebGPU port of the dynamical core (gpu-dyn.js) needs to reproduce dynStep
      dyn: { NL, NQ, CLASSIC, nlat, nlon, RE, OMEGA, NU, CP, EPS, c2: p.cExt * p.cExt, PI, PIh, wLo, wHi, PI1, cosc, cose, fe, capArea, dxe, dxeE, dy, dlam, dphi, wC, wE } };
  }

  const api = { createGCM, GDEFAULTS, BIOMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ClimateGCM = api;
})(typeof self !== 'undefined' ? self : this);
