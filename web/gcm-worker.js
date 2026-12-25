importScripts('model.js', 'gcm.js');
let gcm = null, token = 0, paused = false, stepsPerPost = 30, delay = 0, lastMeanDay = 0, daysDone = 0;
let MEAN_DAYS = 30;
function post() {
  const s = gcm.snapshot();
  self.postMessage({ type: 'snap', snap: s });
  if (s.bad) { paused = true; self.postMessage({ type: 'unstable' }); }
}
function loop(my) {
  if (my !== token || !gcm) return;
  if (!paused) {
    gcm.step(stepsPerPost); daysDone += stepsPerPost / gcm.stepsPerDay;
    post();
    if (daysDone - lastMeanDay >= MEAN_DAYS) {
      lastMeanDay = daysDone;
      self.postMessage({ type: 'means', means: gcm.means() }); gcm.resetAcc();
    }
  }
  setTimeout(() => loop(my), paused ? 60 : delay);
}
self.onmessage = (e) => {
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
    gcm = ClimateGCM.createGCM(m.params, m.geo, st, m.elev);
    MEAN_DAYS = Math.max((m.params.yearDays || 365) / 12, 3); // a twelfth of the year, so the seasonal cycle has 12 bins
    daysDone = 0; lastMeanDay = 0; paused = !!m.paused;
    self.postMessage({ type: 'ready', meanDays: MEAN_DAYS, stepsPerDay: gcm.stepsPerDay, diurnal: gcm.diurnal, solarDay: gcm.solarDay });
    post(); loop(my);
  } else if (!gcm) { return; }
  else if (m.cmd === 'pause') paused = m.value;
  else if (m.cmd === 'speed') { stepsPerPost = m.steps; delay = m.delay; }
  else if (m.cmd === 'params') gcm.setParams(m.params);
  else if (m.cmd === 'perturb') gcm.perturb(m.lat, m.lon, m.amp, m.width);
  else if (m.cmd === 'geo') gcm.setGeo(m.geo, m.elev);
  else if (m.cmd === 'means') self.postMessage({ type: 'means', means: gcm.means(), partial: true });
};
