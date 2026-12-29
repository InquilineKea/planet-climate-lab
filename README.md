# Planet Climate Lab

A browser-based climate dynamics simulator: a multi-level primitive-equation atmosphere
with moisture, convection and precipitation, coupled to sea ice, soil moisture and a
wind-driven ocean, rendered on a rotatable WebGL globe. Runs entirely client-side in
JavaScript (the model itself lives in a Web Worker).

It is a teaching and exploration tool, **not** a validated research GCM: physics is heavily
simplified, resolution is coarse, and runs are short.

## Features

- **Fluid dynamics**: primitive-equation-style dynamical core on the sphere, selectable
  2–20 vertical sigma levels, horizontal grids from 5° (36×72) up to the CAM4 grid
  (96×144), polar filtering, latitude–height cross-sections of wind, temperature,
  humidity and overturning.
- **Earth continental configurations**: the four Enderton & Marshall (2009) idealized
  geometries (Aqua, Ridge, EqPas, Drake) with the paper's reference values overlaid on
  the diagnostics, plus modern Earth with real ETOPO topography and paleo continental
  masks back to 750 Ma, all rasterised at 0.5 degrees and aggregated natively onto each
  model grid (reconstructed with the Merdith et al. 2021 plate model via GPLately).
- **Mountains in the dynamics**: terrain walls off the lowest part of the air column (the faces
  between grid cells narrow by the share of air mass the terrain displaces), so wind has to rise
  over or turn around mountains. This produces forced ascent on windward slopes and standing
  Rossby wave trains downstream. Two "Mountain-wave lab" worlds (a single mountain, a north-south
  wall) and the layers `Z500 eddy`, `Z500 eddy, 10-day mean` and `OMEGA500` show them. These are
  planetary-scale waves; lee waves behind individual ridges need a grid of a few kilometres.
- **Biomes and albedo**: each land cell is classed from its running climate (ice, tundra, boreal
  forest, temperate forest, grassland, desert, savanna, rainforest; a Köppen-like rule on the
  warmest and coldest months and precipitation). Each biome has a visible and a near-infrared
  albedo, which feeds back on the climate (switchable). Layers `BIOME` and `ALBEDO`.
- **Star type**: F2 to M5. The star's temperature sets how much of its light is visible versus
  near-infrared (blackbody, two bands), which changes the albedo of ice, snow, cloud and
  vegetation and the share of sunlight absorbed in the air. Brightness is set separately.
- **Layered ocean with bathymetry** (Ocean layers: 1, 3, 6, 10 or 16): a mixed layer over layers that
  thicken downward to the deepest sea floor. Only the mixed layer carries currents; the lower layers
  hold heat and exchange it by vertical diffusion (weaker under sea ice), wind-driven Ekman
  upwelling and downwelling that fades with depth, overturning where a layer is colder than the one
  below (polar sinking), and slow lateral mixing. The exchange conserves heat to rounding error.
  Each column keeps the layers above its sea floor, with the last one cut short there, so shelves
  are shallow and sills separate deep basins. Modern Earth uses measured depths (ETOPO cell means);
  generated terrain supplies its own sea floor; other maps get shelves that deepen away from the
  coasts, or a flat floor. Layers: sea-floor depth, thermocline temperature, bottom-water
  temperature, upwelling; the section chart can show ocean temperature against depth.
  **Deep-ocean fast-forward** divides the heat capacity of the lower layers (1 to 200 times) so they
  settle in years instead of centuries. Bathymetry does not steer the currents.
  `tools/ocean3.js` and `tools/bathy.js` print the layer budgets.
- **Terrain specifications**: named settings for the terrain generator (Earth-like, worn-down
  continents, young mountain chains, high plateaus, island arcs, Mars-like, cratered, super-Earth,
  water world, flat), each a set of five values: type, relief multiplier, roughness multiplier,
  land cover and mean ocean depth. All five are also sliders. The values are in `SPECS` in
  `web/terrain.js`.
- **Composition and aerosols in both radiation schemes**: methane, ozone, the water vapour seen by
  the radiation and the aerosol layer act in Banded directly (aerosols now also absorb heat
  radiation, grey across the longwave bands) and in Simple through offsets to the outgoing heat,
  the planetary albedo and the share of sunlight absorbed in the air. The offsets come from the
  banded code run on one reference column (global-mean profile, 35% low cloud) with and without the
  chosen composition, so in Simple they are the same everywhere and do not depend on the local
  cloud or humidity. A stats tile shows them. CO2 keeps its logarithmic formula in Simple.
- **Baroclinic-wave and Ekman diagnostics**: layers for jet-level eddy kinetic energy (storm
  tracks), the heat the eddies carry poleward near the surface (v'T'), and the Eady growth rate
  0.31 f |dU/dz| / N between the lowest level and the jet level; an "Ekman drift" flow mode (the
  wind-driven drift of the mixed layer, whose divergence is the Ocean upwelling layer); and the
  eddy heat flux and jet-level meridional wind in the Hovmöller chart. The waves themselves are
  not prescribed: they grow from the equator-to-pole temperature contrast in the dynamical core.
- **Two-layer land and snow**: land has a thin top layer (about 0.4 m of soil, `ClTop`) that follows
  weather and the daily cycle, over a deep layer that holds the seasonal heat, joined by conduction
  (`landK`). Precipitation falling below freezing builds a snow pack (layer "Snow depth on land",
  shown at 300 kg/m3). Snow whitens the ground (half covered at 15 kg/m2, reaching 70% of the way to the ice albedo), sublimates, and has to
  melt before the soil can warm past 0 °C; meltwater feeds the soil. Its freezing and melting heat
  are exchanged with the ground, so the energy budget still closes. Limits: one snow layer with no
  ageing, insulation or drifting; snow deeper than 3,000 kg/m2 is discarded unless ice sheets are on;
  no snow on sea ice; rain or snow is decided by the surface air temperature alone.
- **Explore the grid**: scroll zooms the globe and the map up to 40x (the map also pans north-south).
  "Blocks" shows every grid cell as a box raised by its terrain height and coloured by the chosen
  layer, with the wind streaks and coasts on top: drag moves, Shift-drag or right-drag turns and
  tilts, scroll zooms. A click on any view selects a cell: it is outlined, and a panel lists its
  position, area, height or depth, winds, and the value of every layer that has data there. Block
  heights show land elevation only and the sea is flat.
- **Tracers**: with a cell selected, release a dye into the air or (from a sea cell) into the sea and
  watch where it goes; the layers "Tracer in the air" and "Tracer in the sea surface layer" show it
  as a share of its present peak. The air tracer rides the winds of every level, moves up and down
  with the rising and sinking air, and mixes between levels (in half a day near the ground, slower
  aloft, faster where it rains). "Dye" is never lost; "Smoke or dust" settles in about 20 days and
  is washed out by rain. The sea tracer floats: it stays in the mixed layer and rides the surface
  currents plus the wind's Ekman drift, so it gathers where surface water converges. Those flows
  are a few cm/s, so it needs model years to cross a basin. A steady source adds one
  puff a day. The tracer changes nothing in the model, is moved on the CPU (also in GPU runs) with a
  simple upwind scheme that smears it, and is not kept by Save run.
- **Heat transport**: the map layer "Net radiation at the top of the atmosphere" shows, cell by
  cell, sunlight absorbed minus heat radiated to space, averaged over the run so far (up to a
  year). Where it is positive the column gains heat that winds and currents must carry away. The
  heat-transport chart adds a dashed line: that net radiation summed from the south pole to each
  latitude, which is the northward transport the radiation budget needs. It matches the model's
  total transport (atmosphere plus ocean) only when the climate is steady.
- **Mars, Titan and TRAPPIST-1 d, e, f, g presets.** Mars: a thin CO₂ atmosphere, all land, its real size,
  gravity, day, year, orbit and tilt, on the measured MOLA elevation map (`marsdata.js`, built by
  `tools/make_marsdata.py`), raised 5 km because the model has no negative heights, which clips
  the floor of Hellas; no dust, no CO₂ ice caps. Titan: its
  size, gravity, 16-day rotation, 1.5 bar and 1.1% of Earth's sunlight, with none of its methane
  weather, haze or greenhouse, and a year capped at 1,024 days. The TRAPPIST-1 planets are tidally
  locked ocean worlds under a 2,570 K star with assumed air. Surface pressure now goes down to
  0.004 bar, and temperature maps refit their colour scale on worlds far outside −40 to 40 °C.
  Titan uses the actual preset control values (0.404 Earth radii, 0.138 g, 1.1% solar flux and 26.7° tilt). The zonal charts show clearly labelled provisional means from the first integration chunk rather than waiting 85 model days. These previews do not enter completed seasonal bins or exports. If a GPU calculation fails on Titan, the app restarts once on the CPU reference core and reports the switch; cold-water saturation and humidity ratios have guards for cryogenic numerical limits. The model is an illustrative cold circulation experiment, not a validated simulation of Titan's methane atmosphere. A regression check is available as `node tools/titan-regression.js`.
- **Rain belt check** (stats tile): the rain-weighted latitude of the tropical rain belt next to the latitude where the atmosphere's north-south energy flow is zero, with the first-order estimate of Bischoff and Schneider (2014) from the flow across the equator. With a mixed-layer-only ocean and no ocean heat transport (their setup) the aquaplanet's rain belt sits within about 2° of that latitude out to 13°; with ocean currents on, the belt is broader and moves about half as far.
- **Cloud radiative effect** (Banded radiation only): three map layers (on sunlight, on outgoing
  heat, net) and a stats tile with the global means. At each picture one column in 24 is run again
  without its clouds and compared with the model's last radiation call, and each cell keeps the
  mean of its last 20 samples, so the maps take a few model weeks to fill in and mix day and night
  samples. Simple radiation has no separate clouds in its radiation, so nothing is shown there.
- **Tile view** (`tile.js`): double-click a cell, or "Open tile view" in the cell panel, to see it
  and its eight neighbours as a small blocky landscape, 20 x 20 columns per cell. On Modern Earth
  the relief is the 1-degree elevation data (coast at 0.5 degrees) with generated ridges on top; on
  every other world the relief inside a cell is generated from the cell heights. Trees, grass, bare
  ground, snow and ice are scattered in the proportions the model holds for the cell (tree and grass
  cover if plants are grown, otherwise the vegetation zone), trees thin out and snow appears up the
  slopes, and cloud blocks, rain or snow and wind streaks follow the cell's current values. Click a
  neighbour or use the arrow keys to move to it. "Walk" puts you on the ground in first person
  (W A S D or the arrow keys, drag to look, Shift to run): the ground near you is redrawn eight
  times finer (about 3.5 km blocks on the 5-degree grid) with trees tall enough to walk under,
  heights are stretched less, and walking off the edge of a cell carries you into the next one.
  The climate is still one value per cell: this is a picture of the cell, not a finer simulation.
- **A cell over time**: the cell panel charts the selected cell's history (air or surface
  temperature, rain, wind, cloud, humidity, pressure, sea ice, snow) from the moment it is selected.
  "Pin this cell to compare" keeps recording it while another cell is selected, and the chart shows
  both; "Download CSV" saves every recorded quantity for both cells. The values are instants, one
  per picture the model sends, thinned to keep at most 1,600 points per cell.
- **Column under a cell**: the cell panel lists every air level (pressure, height, temperature,
  humidity, wind) and every ocean layer (depth range, temperature, salt) or the ground (two soil
  layers, snow, ice sheet), with temperature and humidity curves. In Blocks, "Layers" draws them as
  stacked blocks coloured by temperature: "Selected cell" lifts the cell's column out of the map,
  "Slice along its row" cuts the map along the cell's latitude and shows every cell of that row
  with its air levels above and its ocean layers below, down to the sea floor. Air levels are drawn
  equally thick (they hold equal mass, not equal height) and ocean layers by the square root of
  their thickness, so the stack is a diagram, not to scale.
- **Save, share, compare** (left panel): "Copy settings link" gives an address that reopens every
  control as it is (a fresh run; a hand-painted map is not in it). "Save run" downloads the settings,
  the map and the model state as one JSON file and "Load run" continues it on the same grid and level
  count (state is stored in 32 bits, and the radiation and running averages restart, so the
  continuation is close but not bit-identical). "Hold as reference" keeps the current maps and zonal
  means through restarts: the charts show them dashed, a stats tile gives the temperature difference,
  and the map can show the difference for the chosen layer (one instant against one instant, so it
  includes weather). "Guided experiment" sets up eight ready-made cases with a note on what to watch.
- **This device** (left panel): "Speed and compatibility report" lists the browser, the WebGPU
  adapter, whether the model runs on GPU or CPU (and why, if it fell back), the run's settings and its
  measured speed, and copies it as text. Only an NVIDIA T4 under Linux Chrome has been measured.
- **Slow components** (all off by default, all computed on the CPU between GPU chunks):
  - *Ice sheets* (`iceAccel`): snow above 1,500 kg/m2 turns to ice; ice moves to lower neighbouring
    land at a rate set by the surface slope (`iceTau`) times the cube of the thickness (thick ice
    deforms far more easily; `iceH0`, `iceExp`), leaves four times faster where it meets the sea
    (`iceSea`, standing in for ice streams and shelves), and feeds the snow pack where that melts.
    The surface rises by 70% of the thickness (the bed sinks by the rest), which changes temperature
    and winds. Land that starts cold and high starts as ice. The faster settings multiply every
    thickness change. `iceTau` was set so Modern Earth's ice holds near the real 30 M km3: on GPU at
    1,000x it starts at 29, falls to 23 in the first 1,000 ice-years while the starting shape
    relaxes, and is back at 29.5 and nearly level (+0.4 per 1,000 years) by 9,000. Limits: a
    simplified flow rule, not a full ice model; no explicit ice shelves, no basal sliding, no delayed
    bed response; sea level and ocean salt do not change; Greenland ends about a third too thin; the
    snowfall that feeds the ice depends on the model's own climate, so other grids, level counts or
    radiation settings will balance at a different volume.
  - *Plant cover* (`vegDyn`): each land cell has a tree share and a grass share that grow toward
    what its vegetation zone supports (grass about 3 years, trees about 30 and only with seed from
    the cell or a neighbour) and die back three times faster. The mix sets the land albedo.
    Limits: albedo only; plants do not change evaporation or roughness; no fire or competition.
  - *Carbon cycle* (`carbon`): four stores (air, plants and soil per cell, surface ocean, deep
    ocean). Plant growth rises with cover, warmth, rain and CO2; decay doubles per 10 °C. The sea
    takes up CO2 with a buffer factor of 10 and a 4% per °C solubility loss, and passes it to the
    deep ocean over centuries. Volcanoes add CO2 and rock weathering on warm, wet, ice-free land
    removes it, so continents decide where CO2 settles over millions of years. Emissions are a
    control. It starts in balance with the CO2 slider after the first model year. Limits: global
    ocean boxes that ignore the model's own circulation; weathering is scaled so Modern Earth
    balances 0.1 Gt of carbon a year; no methane, permafrost or carbonate chemistry.
- **Weather and climate runs**: "Day-night cycle" resolves the Sun crossing the sky on fast rotators
  too (otherwise sunlight is averaged over the day; tidally locked and slow rotators always resolve
  it). The thin top soil layer follows the daily cycle,
  giving a day-to-night range of about 10 K over land, and the GPU hands back to the CPU every model
  hour. `tools/daynight.js` measures the range. "Run length" pauses the run after 1 to 1,000 model
  years; the charts can average the last 1, 10 or 30 years; and the long-run record keeps the
  global numbers of every averaging period (CSV) and the zonal means of every decade (JSON).
- **Radiation sublayers**: the banded scheme works on at least 16 layers. Each model level is split
  into sublayers (4 levels: 4 each, 8 and 12 levels: 2 each) with temperature linear and humidity
  log-linear between level centres, on CPU and GPU. Thick layers otherwise emit from too high and
  too cold: outgoing heat was 15 W/m2 too low with 4 levels and 5 with 8 on a reference column.
  `tools/energy.js` compares the change in stored energy with the net radiation at the top of the
  atmosphere, and `tools/cre.js` prints the cloud radiative effect.
- **Global energy fixer**: the dynamical core does not conserve energy exactly (it creates 1 to 3
  W/m2 with 4 or more levels and loses about 1.6 with 2; the cause is not identified). As CAM does,
  the model measures what it gains or loses beyond the radiation at the top of the atmosphere and
  removes it as uniform heating of the air, on CPU and GPU. With it the stored energy follows the
  radiation to within 0.1 W/m2 over 60 days. `energyFix: 0` turns it off; `tools/leak.js` shows
  which part of the time step the energy comes from, and `web/gpu-energy-test.html` checks the GPU.
- **Humidity above the boundary layer** (multi-level atmosphere, CPU and GPU): convection used to heat
  the air aloft without drying it, so the middle and upper troposphere sat at 60 to 98% relative
  humidity and clear skies lost about 15 W/m2 too little heat. Now (1) the air that sinks between
  convective clouds carries each layer's drier air downward (`convDry`), (2) a cell rains out at 90% of
  saturation (`rhCrit`), over ice below freezing (`iceSat`), and (3) the topmost air is dried as if it
  had passed a colder tropopause than the model resolves (`stratRH`). Tropical and subtropical air
  at 450 to 700 hPa is now at 33 to 55%, and aquaplanet clear-sky outgoing heat rose from 252 to
  268 W/m2 near 19 C. `tools/prof.js` prints the profiles.
- **Ocean heat uptake**: Modern Earth used to gain 8 to 12 W/m2 for decades while its surface cooled,
  because the ocean drew heat down in three ways that are now limited: the heat and salt of the deep
  currents are carried by their overturning part only (`ocMocGyre`), sinking water leaves its heat in
  the layer above when it crosses a density step (`ocSinkDrho`), and upwelling draws water from just
  under the mixed layer, not from the middle of a thick layer (`ocEntrain`). With the surface no
  longer cooled from below, the Simple radiation's outgoing heat was raised (`A` 191.7 to 197.2).
  Modern Earth at 5 degrees and 8 levels on GPU: Simple radiation settles at 14.2 C with the top of
  the atmosphere within 0.1 W/m2 by year 8; Banded is at 14.3 C and about +2 W/m2 at year 5. The
  price: the overturning is weaker (about 10 Sv and 1.3 PW on Modern Earth, from 20 Sv and 2.2 PW),
  it still sinks in the subtropics, not near the poles, and the aquaplanet and Pangaea now lose 3 to
  6 W/m2 at their starting temperature, so they settle cooler than before. `tools/ocheat.js` shows where the heat goes.
- **Surface drag and evaporation**: the surface drag used to reach up to sigma 0.6, so it took the
  westerly momentum out of the air at 700 to 800 hPa and left easterlies at the surface in the
  mid-latitudes of both hemispheres. It now stops at sigma 0.8 (`dragTop`). Northern mid-latitude
  surface westerlies returned (about +1 to +2 m/s zonal mean) and the northern high latitudes went
  from 5 to 9 C too cold to within 2 C (Simple radiation). The near-surface humidity floor over the
  sea dropped from 82 to 77% (`blRH`), which raises evaporation: global rain is 2.0 to 2.4 mm/day
  against 2.7 observed (was 1.6 to 1.7). Not fixed: the Southern Ocean is 4 to 10 C too warm with
  little sea ice (it absorbs 15 to 20 W/m2 too much sunlight, a cloud bias full models share), the
  southern surface westerlies are still near zero, and both jets peak near 25 degrees.
- **Southern Ocean (Simple radiation)**: the south was warm because the model's southern hemisphere
  absorbed about 6 W/m2 more sunlight than the northern one, while Earth's two hemispheres reflect
  the same share. Snow-free land was brighter than the sea around it; in the Simple scheme the sea
  now stands for its cloudier sky and the two are equal (`albLand` 0). Reflectivity also rises
  faster toward the poles (`albLatK`), deep lasting snow takes an ice-sheet albedo (`snowDeep`,
  `albSheet`), mixing under the surface layer is cut to a fifth across latitudes where the sea
  circles the planet unbroken (`ocKhOpen`), and the outgoing-heat constant was retuned (`A` 200).
  Modern Earth at year 10 on GPU: temperature RMS error 3.2 C (was 3.8), the Southern Ocean 1.5 to
  2 C too warm (was 4 to 6), Antarctica about 3 C too warm (was 9), Antarctic sea ice 13 to 17
  million km2 against 18.6 observed (was 5), southern surface westerlies up to 4.7 m/s zonal mean.
  Not fixed: the north is still 4 to 5 C too cold poleward of 55N with too much sea ice, both jets
  still peak near 27 degrees, and the Banded scheme keeps its warm south (it does not use these
  albedos). The split of ocean heat transport into its four parts is in the averaged output
  (`HOd`, `HOl`, `HOm`, `HOa`). `?gp={"name":value}` in the address sets any model constant.
- **Storm position** (from the check against Walker and Schneider 2006): on the aquaplanet the surface
  westerlies peaked near 68 degrees with easterlies reaching 40 degrees, and the storms were two to
  three times too long (4 waves around a latitude circle at 45 degrees). Cause: the floor on the
  air's stratification, 26 K between 250 and 750 hPa, carried over from the two-level core. With
  more levels the floor is now 3 K (`dthMinLev`), so convection and the storms set the
  stratification; the limit on inversions keeps its old value (`dthInv`). Aquaplanet with a
  mixed-layer ocean and no tilt, after: westerlies peak at 48 to 52 degrees and start at 35 to 38
  degrees, polar easterlies appear, 5 to 6 waves at 45 degrees, and the eddies carry momentum into
  45 to 55 degrees from both sides. Modern Earth (GPU, 5 degrees, Simple radiation, about 13 model
  years, one run each): the air carries 5.6 PW at its peak (was 4.9), the poles are 4 to 5 C warmer,
  temperature RMS error 3.3 C (was 3.1) after raising `A` from 200 to 200.3. Runs that differ only
  slightly in `A` differ by about 1 C in the global mean, so that tuning is not resolved. Not fixed:
  Modern Earth's high-altitude wind still peaks at 27 to 37 degrees in both hemispheres and its
  surface westerlies stay weak (1 to 2 m/s zonal mean). Not rerun: Banded radiation, the other
  worlds, finer grids. `?gp={"dbgLev":1}` adds per-level zonal means and eddy fluxes to each
  snapshot (`tools/schneider/levels.py`).
- **Rain under the star on a slow tidally locked aquaplanet** (check against Merlis and Schneider
  2010): no fault found, nothing changed. At full sunlight the model's world is about 25 C warmer
  than theirs (night side +8 C against about -20 C), so its air holds several times more water and
  the rain peaks at 240 to 280 mm/day, spread smoothly over about 15 degrees around the point under
  the star. With sunlight at 82%, which gives their temperatures (night side -23 C, 40 C under the
  star), the peak is 55 to 77 mm/day with 30 to 40 mm/day at 10 degrees (theirs: 40 mm/day or more),
  and rain exceeds evaporation out to about 30 degrees (theirs: 15). The night side freezes over in
  that run; their model has no sea ice. Left as is: the one cell under the star where the winds meet
  is 5 to 9 C warmer than its neighbours, because the calm there slows evaporation.
- **Energy over terrain**: terrain narrows the faces between cells (thin walls), but the wind at a
  narrowed face was still turned by the Coriolis force, slowed by drag and counted as kinetic energy
  as if the whole face were open. Slowing it then released heat that had never been taken from the
  air: about 20 to 26 W/m2 on the Desert planet and 3 to 5 on Modern Earth, which the energy fixer
  had to cancel with uniform cooling. The Coriolis term, the frictional heating and the energy sum
  now use the open share of each face (CPU and GPU). The leak on the Desert planet is 2.8 W/m2 at 8
  levels and 5.5 at 2, close to flat worlds; the fixer on GPU went from -19.7 to -1.0 W/m2 there
  and from about -5 to -2 on Modern Earth. `tools/leak.js` and `tools/energy.js` now take exoplanet names.
- **Starless planet**: it failed at the first step (a division by its zero sunlight in the gas and
  aerosol offsets); fixed.
- **Deep currents (overturning)**: with more than one ocean layer, the density of every layer (from
  its temperature) sets the pressure at depth, and currents follow from a balance of pressure
  gradient, Coriolis force and friction (frictional-geostrophic, as in GOLDSTEIN-type models). Only
  the depth-varying part is kept, so each column exchanges equal volumes sideways, the vertical flow
  follows from continuity, and heat is conserved to round-off. The currents carry heat through all
  layers including the mixed layer; with them on, the parameterised mixed-layer heat transport is
  halved (`ocMocOht`). `ocMoc` (default 0.3) scales their strength and was set so Modern Earth's
  overturning is about 20 Sv and its ocean heat transport about 2.5 PW. Views: flow mode "Deep
  currents", section "Ocean overturning against depth", and a stats tile. There is no salinity yet,
  so the overturning is symmetric about the equator (no Atlantic-style cross-equatorial cell), there
  is no depth-mean (barotropic) flow, and the currents are switched off while the deep-ocean
  fast-forward is above 1x (they run away near the equator there). `tools/moc.js` checks them.
- **Salinity**: every ocean layer carries salt (`ocSalt`, default 35 g/kg; 0 is fresh water). At the
  surface, evaporation concentrates it and rain dilutes it; growing sea ice leaves salt behind and
  melting ice freshens the water. Salt is mixed, upwelled, convected and carried by the deep
  currents exactly like heat. Density is `rho(T, S)` (quadratic in temperature, linear in salt,
  `ocSaltBeta`), and it replaces temperature alone in three places: the pressure that drives the
  deep currents, sinking from the mixed layer (now also under ice), and overturning between deeper
  layers. Rivers are not followed: the ocean's total salt is held constant by adding or removing
  fresh water near the coasts. Views: layer "Sea-surface salinity", section "Ocean salinity against
  depth", and a stats tile. Not included: salt carried by the wind-driven mixed-layer currents, the
  effect of salt on the freezing point, and sea-ice drift (which is what exports fresh water in the
  real ocean).
- **Score against observations** (Modern Earth only): the stats tiles show the bias, RMS error and
  pattern correlation of annual-mean surface air temperature and precipitation, sea-ice extent by
  hemisphere and the jets, against 1991-2020 climatologies (NCEP/NCAR Reanalysis 1 temperature and
  250 hPa wind, GPCP v2.3 precipitation, NOAA OI SST v2 sea ice, all via NOAA PSL), and three
  "Model minus observed" layers map the errors. `tools/make_obs.py` builds `web/obs.js` (2.5
  degrees); `web/score.js` does the scoring. The model is not tuned to these observations.
- **Background gas**: air, N2, CO2, H2 or H2/He. It sets the heat capacity and gas constant used
  throughout (Exner function, lapse rate, terrain blocking, saturation humidity, wave speeds and the
  time step) and the Rayleigh scattering in the banded radiation. The background gas's own
  greenhouse absorption (for example H2 collision-induced absorption) is not modelled.
- **Banded radiation with adjustable composition** (experimental, CPU and GPU, 4 or more levels):
  choose Radiation = Banded to replace the fitted formulas with a two-stream calculation through
  every layer, in 6 shortwave and 11 longwave bands. H2O, CO2, CH4 and O3 absorb; air
  (Rayleigh), clouds and an aerosol layer scatter; the star's blackbody sets the light in each
  shortwave band. Sliders set CO2, methane, ozone and the water vapour the radiation sees, and
  an aerosol layer (sulfate, dust, soot, volcanic, organic haze) with its optical depth. The band
  coefficients are fitted to clear-sky RRTMG fluxes (`tools/rad/`, needs `climlab`); on independent
  columns the fit is within about 1 to 3 W/m2 clear-sky and 6 to 17 W/m2 in shortwave under
  cloud. It is not RRTMG or a Fu-Liou scheme: clouds are diagnosed from humidity and ascent
  (cloud cover rises as 1 - sqrt(1 - x) of the humidity above `cldRH`, after Sundqvist; low cloud follows
  lower-tropospheric stability, theta near 700 hPa minus surface temperature, after Klein & Hartmann,
  so cool subsiding oceans and polar inversions are cloudier than warm unstable ones; convective cloud
  follows rain). The shortwave cloud effect is about -56 to -63 W/m2 and the longwave about +24 to +28,
  against roughly -47 and +28 for Earth,
  aerosols act on sunlight only, and gas amounts far outside the fitted range (CO2 35 ppm to
  1.8%) are extrapolated. `node tools/rad/check.js tools/rad/ref_check.json` compares against the reference columns,
  `node tools/rad/forcing.js` prints single-column forcings, `node tools/radrun.js aqua 90`
  runs the model with it.
- **Changing spin and tilt**: the rotation period can drift from one value to another over a set
  number of planet years (Coriolis force and day length follow, on CPU and GPU), and the obliquity
  can swing around its set value on a chosen period, Milankovitch-style. An inset beside the globe
  shows the axis and spin. `node tools/spin.js` checks both.
- **Waves**: a Wave brush drops a warm anomaly anywhere on the planet, and a Hovmöller
  (longitude-time) chart of surface pressure, precipitation or zonal wind at a chosen
  latitude band shows the response radiating away: equatorial Kelvin waves slant
  eastward, Rossby waves slant westward.
- **Exoplanets**: adjustable radius, gravity, rotation, tidal locking, orbital year and
  eccentricity, obliquity, stellar flux, surface pressure, CO₂ and geothermal heat;
  generated terrain with elevation. Presets include tidally locked ocean/continent
  worlds, desert, fast/slow rotators, high-obliquity and eccentric-orbit planets,
  Snowball Earth, a starless Steppenwolf planet, and super-Earths modelled on
  Kepler-452b, LHS 1140 b, Kepler-62f, Kepler-442b and Gliese 667 Cc.
- **SimEarth-style interaction**: paint continents/ocean/ridges/mountains while the
  model runs continuously; live sliders for forcing; seasonal cycles with latitude ×
  time-of-year charts and held-equinox/solstice modes.
- **Diagnostics and export**: zonal-mean charts, heat transport compared with
  Enderton & Marshall's values, CSV/JSON/PNG export.
- An older energy-balance model version is at `ebm.html`.

## Running

Serve the `web/` directory with any static file server, e.g.:

    cd web && python3 -m http.server 8765

then open http://localhost:8765/ . No build step and no dependencies.

## Repository layout

- `web/` — the simulator (HTML/JS/CSS, no framework)
- `tools/` — Node.js test/benchmark scripts (`node tools/res.js aqua 36 60 nlev=8`,
  `node tools/world.js superearth 120`, `node tools/wavetest.js` for the equatorial
  warm-pulse experiment, `node tools/modern.js` for modern-Earth topography runs,
  `node tools/gcmrun.js ...`)
- `tools/make_earthdata.py` — regenerates `web/earthdata.js` (0.5-degree land masks and
  1-degree ETOPO elevation) from the GMT `earth_relief_05m.grd` grid and the plate model
- `refs/` — validation notes and the scripts used to build the paleo masks
  (`make_masks.py`, which needs `gplately`). The Enderton & Marshall paper itself is
  not included for copyright reasons: D. Enderton & J. Marshall (2009),
  *Explorations of Atmosphere–Ocean–Ice Climates on an Aquaplanet and Their
  Meridional Energy Transports*, J. Atmos. Sci. 66, 1593–1611,
  doi:10.1175/2008JAS2680.1

## References

- Enderton, D., and J. Marshall, 2009: Explorations of Atmosphere–Ocean–Ice Climates
  on an Aquaplanet and Their Meridional Energy Transports. *J. Atmos. Sci.*, **66**,
  1593–1611, https://doi.org/10.1175/2008JAS2680.1
- Merdith, A. S., et al., 2021: Extending full-plate tectonic models into deep time:
  Linking the Neoproterozoic and the Phanerozoic. *Earth-Science Reviews*, **214**,
  103477.

Built by Devin (Cognition AI).

## WebGPU

Where the browser has WebGPU (Chrome, Edge), the simulator runs on the GPU by default; the
**Compute** selector in the top bar switches back to the 64-bit CPU core. `web/gpu-dyn.js` holds
WGSL compute-shader ports of the dynamical core (tendencies, polar filter, Adams-Bashforth step),
the column physics (radiation, surface fluxes, rain, convection, land, sea-ice surface budget) and
the surface drag, all in 32-bit floats. The ocean, the orbit and the diagnostics stay in `gcm.js`:
the GPU runs 16 to 48 steps, hands the state back, and the CPU does its part once per chunk.

Measured on an NVIDIA T4 at 8 levels, full model: 5 degrees 12 model days/s (CPU 0.5),
1.9x2.5 degrees 3.6 days/s, 1 degree (180x360, GPU only) 0.29 days/s. After 30 model days from
the same start the GPU and CPU aquaplanets agree to 0.05 C in global mean temperature.
The banded radiation is ported too (`web/gpu-rad-test.html` runs one radiation call on the same
state on both back-ends: fluxes agree to 0.002 W/m², heating to 0.0001 K/day; the 5-degree,
8-level aquaplanet with Banded runs 82 ms per model day on the T4 against 4 s on the CPU).
`web/gpu-bench.html` compares the dry dynamical core on the two back-ends step for step.
