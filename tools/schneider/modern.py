import sys, time, json, urllib.parse, numpy as np
from playwright.sync_api import sync_playwright
np.set_printoptions(linewidth=220, suppress=True)
tag, spin, key = sys.argv[1], int(sys.argv[2]), sys.argv[3]; gp = {}; sets = []
for a in sys.argv[4:]:
    if a.startswith('gp='): gp.update(json.loads(a[3:]))
    else: sets.append(a.split('='))
with sync_playwright() as p:
    b = p.chromium.connect_over_cdp('http://localhost:29333'); c = b.contexts[0]; page = c.new_page()
    cd = c.new_cdp_session(page); cd.send('Network.enable'); cd.send('Network.setCacheDisabled', {'cacheDisabled': True})
    page.goto('http://localhost:8792/index.html?lev=8&preset=' + key + '&gp=' + urllib.parse.quote(json.dumps(gp))); time.sleep(3)
    for k, v in sets:
        page.evaluate("([k,v]) => { const e = document.getElementById(k); if (e.type === 'checkbox') e.checked = v === '1'; else e.value = v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); }", [k, v])
    time.sleep(1); page.evaluate("document.getElementById('restart').click()"); time.sleep(1)
    page.evaluate("(() => { const e = document.getElementById('speed'); e.value = e.max; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); })()")
    time.sleep(spin)
    r = page.evaluate("""(() => { const L = window.__lab, s = L.score, R = L.ring, n = Math.min(12, R.length), f = (q) => { const o = new Array(R[0][q].length).fill(0); for (const m of R.slice(-n)) for (let j = 0; j < o.length; j++) o[j] += m[q][j] / n; return o; };
      return { months: R.length, g: L.snap.global, T: s && { bias: s.T.bias, rmse: s.T.rmse, corr: s.T.corr }, P: s && { bias: s.P.bias, rmse: s.P.rmse, corr: s.P.corr }, U: s && s.U && { rmse: s.U.rmse, corr: s.U.corr }, ice: s && s.ice, jet: s && s.jet,
        zU0: f('zU0'), zU1: f('zU1'), zTa: f('zTa'), zP: f('zP'), HA: f('HA'), HO: f('HO'), psi: f('psi'), ul: Array.from(L.avg && L.avg.ul || L.snap.ul) }; })()""")
    json.dump(r, open('/home/ubuntu/me_' + tag + '.json', 'w')); rd = lambda d: {k: (round(v, 2) if isinstance(v, (int, float)) else rd(v) if isinstance(v, dict) else v) for k, v in d.items()} if d else d
    print(tag, 'months', r['months'], rd({k: v for k, v in r['g'].items() if k in ('Ta', 'ice', 'imbalance', 'P')}))
    for k in ('T', 'P', 'U', 'ice', 'jet'): print(' ', k, rd(r[k]))
    for k in ('zU0', 'zU1', 'zTa', 'zP'): print(' %-4s' % k, np.round(np.array(r[k])[::2], 1 if k == 'zP' else 0))
    print(' HA  ', np.round(np.array(r['HA'])[::2], 1)); print(' psi ', np.round(np.array(r['psi'])[::2], 0))
    page.close()
