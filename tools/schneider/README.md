# Checks against Tapio Schneider's papers

Scripts that drive the page in a browser (Playwright, connecting to Chrome's debugging port; serve `web/` on port 8791) and
print the diagnostics used for each check. All runs: aquaplanet, 5 degrees, 8 levels, Simple radiation, GPU.

- `run.py tag seconds preset id=value ...` sets controls, runs, saves the monthly zonal means to `~/sch_<tag>.json`.
- `rainbelt.py tags...` rain-belt latitude against the energy-flux equator (Bischoff and Schneider 2014).
- `hydro.py tags...` global rain against surface temperature (O'Gorman and Schneider 2008).
- `hadley.py tags...` Hadley cell edge and strength (Walker and Schneider 2006); `eddies.py` eddy momentum flux and variance.
- `levels.py tag seconds preset [gp={...}]` per-level zonal means, eddy heat and momentum flux and wavenumber spectra (needs a no-cache server on port 8792); `levels_summary.py tags...` prints them. `modern.py` scores a Modern Earth run.
- `locked.py tag seconds preset id=value ... [gp={"dbgLev":1}]` day and night side temperature, rain, winds, the cells around the point under the star and the columns there and opposite (Merlis and Schneider 2010).

Mixed-layer ocean without transport, as in the papers: `oht=0 ocLayers=1 ocMoc=0`.
