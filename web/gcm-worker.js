importScripts('model.js', 'rad-coef.js', 'rad.js', 'gcm.js?v=titan-fix-20261229', 'gpu-dyn.js?v=titan-fix-20261229');
let gcm = null, token = 0, paused = false, stepsPerPost = 30, delay = 0, lastMeanDay = 0, daysDone = 0;
let MEAN_DAYS = 30, lastPreviewDay = -Infinity;
let gpu = null, gpuDevice = null, busy = false, pending = []; // gpu: WebGPU driver for this run, or null to step on the CPU
let cellK = -1; // grid cell selected in the page: its column and its latitude row ride along with every snapshot
function post() {
  const s = gcm.snapshot();
  if (s.bad) { paused = true; self.postMessage({ type: 'unstable' }); return false; }
  if (cellK >= 0) { const c = gcm.column(cellK); if (c) { s.column = c; s.slice = gcm.slice(c.j); } }
  self.postMessage({ type: 'snap', snap: s });
  return true;
}
async function getDevice() {
  if (gpuDevice) return gpuDevice;
  if (!self.navigator || !navigator.gpu) throw new Error('this browser has no WebGPU');
  const a = await navigator.gpu.requestAdapter();
  if (!a) throw new Error('no WebGPU adapter');
  if (a.isFallbackAdapter || (a.info && a.info.isFallbackAdapter)) throw new Error('only a software adapter is available');
  const dev = await a.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: a.limits.maxStorageBufferBindingSize, maxBufferSize: a.limits.maxBufferSize } });
  dev.lost.then(() => { if (gpuDevice === dev) gpuDevice = null; });
  gpuDevice = dev; return dev;
}
function apply(m) { // edits to the model state: held back while a GPU chunk is in flight, so its read-back cannot overwrite them
  if (m.cmd === 'perturb') gcm.perturb(m.lat, m.lon, m.amp, m.width);
  else if (m.cmd === 'tracer') gcm.tracer(m);
  else if (m.cmd === 'geo') gcm.setGeo(m.geo, m.elev, m.bathy);
  else if (m.cmd === 'dump') self.postMessage({ type: 'dump', dump: gcm.dump() });
}
async function loop(my) {
  if (my !== token || !gcm) return;
  if (!paused) {
    if (gpu) {
      const n = Math.ceil(stepsPerPost / gpu.chunk) * gpu.chunk;
      busy = true;
      try { await gpu.advance(n); } catch (err) { self.postMessage({ type: 'gpu-failed', text: 'GPU run failed (' + err.message + ').' }); paused = true; busy = false; return; }
      busy = false;
      if (my !== token) return;
      for (const q of pending.splice(0)) apply(q);
      daysDone += n / gcm.stepsPerDay;
    } else { gcm.step(stepsPerPost); daysDone += stepsPerPost / gcm.stepsPerDay; }
    if (!post()) { setTimeout(() => loop(my), 60); return; }
    if (lastMeanDay === 0 && daysDone < MEAN_DAYS && daysDone - lastPreviewDay >= 0.5) {
      lastPreviewDay = daysDone; self.postMessage({ type: 'preview', means: gcm.means() });
    }
    if (daysDone - lastMeanDay >= MEAN_DAYS) {
      lastMeanDay = daysDone;
      self.postMessage({ type: 'means', means: gcm.means() }); gcm.resetAcc();
    }
  }
  setTimeout(() => loop(my), paused ? 60 : delay);
}
self.onmessage = async (e) => {
  const m = e.data;
  if (m.cmd === 'init') {
    const my = ++token; gcm = null;
    self.postMessage({ type: 'status', text: 'Spinning up the surface with the energy balance model…' });
    let st = null;
    if (m.params.startTa == null) {
      const ebm = ClimateModel.createModel(m.params, m.geo);
      for (let y = 0; y < m.spinYears; y++) ebm.stepYear();
      st = ebm.state();
    }
    gcm = ClimateGCM.createGCM(m.params, m.geo, st, m.elev, m.bathy);
    if (m.restore && !gcm.restore(m.restore)) self.postMessage({ type: 'status', text: 'The saved run does not fit this grid, level count or ocean layer count, so the run starts fresh.' });
    MEAN_DAYS = Math.max((m.params.yearDays || 365) / 12, 3); // a twelfth of the year, so the seasonal cycle has 12 bins
    daysDone = 0; lastMeanDay = 0; lastPreviewDay = -Infinity; paused = !!m.paused; pending = [];
    let compute = 'cpu', note = '';
    if (gpu) gpu.destroy();
    gpu = null;
    if (m.gpu) {
      const g0 = gcm;
      try { const drv = await GPUDyn.createGPUDyn(g0, await getDevice(), { physics: true }); if (my !== token) return; gpu = drv; compute = 'gpu'; }
      catch (err) { if (my !== token) return; note = 'WebGPU unavailable (' + err.message + '): running on the CPU.'; }
    }
    self.postMessage({ type: 'ready', compute, note, meanDays: MEAN_DAYS, stepsPerDay: gcm.stepsPerDay, diurnal: gcm.diurnal, solarDay: gcm.solarDay });
    post(); loop(my);
  } else if (!gcm) { return; }
  else if (m.cmd === 'pause') paused = m.value;
  else if (m.cmd === 'cell') { cellK = m.k; if (!busy) post(); }
  else if (m.cmd === 'speed') { stepsPerPost = m.steps; delay = m.delay; }
  else if (m.cmd === 'params') gcm.setParams(m.params);
  else if (m.cmd === 'perturb' || m.cmd === 'tracer' || m.cmd === 'geo' || m.cmd === 'dump') { if (busy) pending.push(m); else apply(m); }
  else if (m.cmd === 'means') self.postMessage({ type: 'means', means: gcm.means(), partial: true });
};
