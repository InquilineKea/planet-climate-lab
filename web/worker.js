importScripts('model.js');
let token = 0;
self.onmessage = (e) => {
  const msg = e.data;
  if (msg.cmd === 'stop') { token++; return; }
  if (msg.cmd !== 'run') return;
  const my = ++token;
  const model = ClimateModel.createModel(msg.params, msg.geo);
  let y = 0;
  const tick = () => {
    if (my !== token) { self.postMessage({ type: 'stopped' }); return; }
    const d = model.stepYear(); y++;
    self.postMessage({ type: y >= msg.years ? 'done' : 'progress', years: msg.years, diag: d });
    if (y < msg.years) setTimeout(tick, 0);
  };
  tick();
};
