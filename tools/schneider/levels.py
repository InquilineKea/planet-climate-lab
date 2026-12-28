import sys, time, json, numpy as np
from playwright.sync_api import sync_playwright
NLA = 36
tag, spin, key = sys.argv[1], int(sys.argv[2]), sys.argv[3]; gp = {'dbgLev': 1}; sets = []
for a in sys.argv[4:]:
    if a.startswith('gp='): gp.update(json.loads(a[3:]))
    elif a.startswith('res='): NLA = int(a[4:])
    else: sets.append(a.split('='))
import urllib.parse
with sync_playwright() as p:
    b = p.chromium.connect_over_cdp('http://localhost:29333'); c = b.contexts[0]; page = c.new_page()
    cd = c.new_cdp_session(page); cd.send('Network.enable'); cd.send('Network.setCacheDisabled', {'cacheDisabled': True})
    page.goto('http://localhost:8792/index.html?lev=8&res=' + str(NLA) + '&preset=' + key + '&gp=' + urllib.parse.quote(json.dumps(gp))); time.sleep(3)
    for k, v in sets:
        page.evaluate("([k,v]) => { const e = document.getElementById(k); if (e.type === 'checkbox') e.checked = v === '1'; else e.value = v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }", [k, v])
    time.sleep(1); page.evaluate("document.getElementById('restart').click()"); time.sleep(1)
    page.evaluate("(() => { const e = document.getElementById('speed'); e.value = e.max; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); })()")
    time.sleep(spin); acc = None; n = 0; t0 = time.time(); extra = None
    while time.time() - t0 < 60:
        s = page.evaluate("(() => { const s = window.__lab.snap; return { lev: s.lev, ul: Array.from(s.ul), Ta: Array.from(s.Ta), ice: Array.from(s.ice), yr: s.year + s.time, g: s.global }; })()")
        L = s['lev']; d = np.array([L['th'], L['vT'], L['uv'], L['vv'], L['u']]); e = np.array([np.array(s['ul']).reshape(NLA, -1).mean(1), np.array(s['Ta']).reshape(NLA, -1).mean(1), np.array(s['ice']).reshape(NLA, -1).mean(1)])
        v2 = np.abs(np.fft.rfft(np.array(L['v2']).reshape(NLA, -1), axis=1))[:, :13] ** 2; t6 = np.abs(np.fft.rfft(np.array(L['t6']).reshape(NLA, -1), axis=1))[:, :13] ** 2; sp = np.array([v2, t6]) if n == 0 else sp + np.array([v2, t6]); acc = d if acc is None else acc + d; extra = e if extra is None else extra + e; n += 1; time.sleep(0.4)
    acc /= n; extra /= n; np.save('/home/ubuntu/lev_' + tag + '.npy', acc); np.save('/home/ubuntu/levs_' + tag + '.npy', sp / n); np.save('/home/ubuntu/levx_' + tag + '.npy', extra)
    print(tag, 'year', round(s['yr'], 2), {k: round(v, 2) for k, v in s['g'].items() if k in ('Ta', 'ice', 'imbalance')}); page.close()
