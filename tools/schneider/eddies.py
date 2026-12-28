import time, sys, json, numpy as np
from playwright.sync_api import sync_playwright
tag, spin, key = sys.argv[1], int(sys.argv[2]), sys.argv[3]; gp = ''; sets = []
for a in sys.argv[4:]:
    if a.startswith('gp='): gp = '&gp=' + a[3:]
    else: sets.append(a.split('='))
with sync_playwright() as p:
    b = p.chromium.connect_over_cdp('http://localhost:29333'); c = b.contexts[0]; page = c.new_page()
    cd = c.new_cdp_session(page); cd.send('Network.enable'); cd.send('Network.setCacheDisabled', {'cacheDisabled': True})
    page.goto('http://localhost:8791/index.html?lev=8&preset=' + key + gp); time.sleep(3)
    if tag == 'keys': print(page.evaluate("Object.keys(window.__lab.snap).join(' ')")); sys.exit()
    for i, v in sets: page.evaluate("([i, v]) => { const e = document.getElementById(i); if (e.type === 'checkbox') e.checked = v === '1'; else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }", [i, v])
    time.sleep(1); page.click('text=Restart'); time.sleep(2); page.click('#speed button[data-v="3"]'); time.sleep(spin)
    acc = None; n = 0
    for it in range(60):
        s = page.evaluate("(() => { const s = window.__lab.snap; return { u: Array.from(s.uu), v: Array.from(s.vu), e: Array.from(s.eady), ul: Array.from(s.ul), t5: Array.from(s.t500), ts: Array.from(s.Ta), t: s.t || s.day || 0 }; })()")
        u = np.array(s['u']).reshape(36, 72); v = np.array(s['v']).reshape(36, 72); ue = u - u.mean(1, keepdims=True); ve = v - v.mean(1, keepdims=True)
        d = np.stack([u.mean(1), (ue * ve).mean(1), (ve ** 2).mean(1), np.array(s['e']).reshape(36,72).mean(1)*100, np.array(s['ul']).reshape(36,72).mean(1), np.array(s['t5']).reshape(36,72).mean(1), np.array(s['ts']).reshape(36,72).mean(1)]); acc = d if acc is None else acc + d; n += 1; time.sleep(1.5)
    acc /= n; R = page.evaluate("(() => { const R = window.__lab.ring, m = R[R.length - 1] || { psi: [0], zU1: [0] }; return { psi: Array.from(m.psi), zU1: Array.from(m.zU1) }; })()")
    np.set_printoptions(linewidth=250); lat = -87.5 + 5 * np.arange(36)
    print(tag); print(' lat  ', lat[18:].astype(int)); print(' U    ', np.round(acc[0][18:]).astype(int)); print(" u'v' ", np.round(acc[1][18:]).astype(int)); print(" v'v' ", np.round(acc[2][18:]).astype(int)); print(' eady*100', np.round(acc[3][18:]).astype(int)); print(' ulow ', np.round(acc[4][18:]).astype(int)); print(' t500 ', np.round(acc[5][18:]).astype(int)); print(' Ta   ', np.round(acc[6][18:]).astype(int)); print(' S: U', np.round(acc[0][:18][::-1]).astype(int), "u'v'", np.round(-acc[1][:18][::-1]).astype(int), "v'v'", np.round(acc[2][:18][::-1]).astype(int), 'ulow', np.round(acc[4][:18][::-1]).astype(int)); print(' psi  ', np.round(R['psi'][17:]).astype(int)); print(' Usfc ', np.round(R['zU1'][18:]).astype(int)); page.close()
