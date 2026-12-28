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
    for i, v in sets: page.evaluate("([i, v]) => { const e = document.getElementById(i); if (e.type === 'checkbox') { if (e.checked !== (v === '1')) e.click(); } else { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } }", [i, v])
    time.sleep(1); page.click('text=Restart'); time.sleep(2); page.click('#speed button[data-v="3"]'); time.sleep(spin)
    K = ['Ts', 'Ta', 'precip', 'evap', 'uu', 'vu', 'ul', 'vl', 'sol', 'ice', 't500']; acc = {}; n = 0
    for it in range(30):
        s = page.evaluate("(() => { const s = window.__lab.snap, o = { g: s.global, time: s.time }; for (const k of %s) o[k] = Array.from(k === 'evap' ? (s.lev ? s.lev.ev : s.precip) : s[k]); return o; })()" % json.dumps(K))
        for k in K: acc[k] = acc.get(k, 0) + np.array(s[k], dtype=float).reshape(36, 72)
        n += 1; time.sleep(2)
    for k in K: acc[k] /= n
    lat = -87.5 + 5 * np.arange(36); w = np.cos(np.radians(lat))[:, None] * np.ones((1, 72)); w /= w.sum(); sol = acc['sol']
    j0, i0 = np.unravel_index(np.argmax(sol), sol.shape); lon = (np.arange(72) - i0) * 5; lon = (lon + 180) % 360 - 180
    cosz = np.cos(np.radians(lat))[:, None] * np.cos(np.radians(lon))[None, :]; day = cosz > 0; near = cosz > np.cos(np.radians(30))
    Ts, P = acc['Ts'], acc['precip']; np.set_printoptions(linewidth=250)
    print(tag, 'days', round(s['time'] if isinstance(s['time'], (int, float)) else 0), {k: round(v, 2) for k, v in s['g'].items() if isinstance(v, (int, float))})
    print(' Ts max %.0f (substellar %.0f)  night side min %.0f mean %.0f  day mean %.0f | ice %.2f' % (Ts.max(), Ts[j0, i0], Ts[~day].min(), (Ts * w)[~day].sum() / w[~day].sum(), (Ts * w)[day].sum() / w[day].sum(), (acc['ice'] * w).sum()))
    print(' rain: global %.2f mm/day; share within 30 deg of substellar point %.0f%% (area share %.0f%%); night-side share %.0f%%; max %.0f' % ((P * w).sum(), 100 * (P * w)[near].sum() / (P * w).sum(), 100 * w[near].sum(), 100 * (P * w)[~day].sum() / (P * w).sum(), P.max()))
    print(' upper-level zonal-mean wind by latitude (N half):', np.round(acc['uu'].mean(1)[18:]).astype(int)); print(' lower-level zonal-mean wind:', np.round(acc['ul'].mean(1)[18:]).astype(int))
    o = np.argsort(lon); eq = slice(17, 19)
    print(' along equator, lon from substellar', lon[o][::6]); 
    for k in ['Ts', 'precip', 'uu', 'ul', 't500']: print('  %-6s' % k, np.round(acc[k][eq].mean(0)[o][::6]).astype(int))
    spd_u = np.hypot(acc['uu'], acc['vu']); print(' upper wind: zonal KE share %.2f' % ((acc['uu']**2 * w).sum() / ((acc['uu']**2 + acc['vu']**2) * w).sum()), ' t500 range', round(acc['t500'].min()), round(acc['t500'].max()))
    print(' window around substellar point (rows lat -15..15, cols lon -20..20):')
    ii=[(i0+d)%72 for d in range(-4,5)]
    for k in ['Ts','precip','evap','ul','vl']:
        if k in acc: print('  '+k); print(np.round(acc[k][j0-3:j0+4][:,ii],1))
    page.evaluate("k => window.__lab.select(k)", int(j0*72+i0)); time.sleep(4)
    c = page.evaluate("window.__lab.snap.column")
    if c:
        print(' substellar column Ts %.1f Ta %.1f' % (c['Ts'], c['Ta']))
        for l in c['levels']: print('   p %4.0f T %6.1f q %6.1f rh %4.0f u %5.1f v %5.1f' % (l['p'], l['T'], l['q'], l['rh'], l['u'], l['v']))
    page.evaluate("k => window.__lab.select(k)", int(j0*72+(i0+36)%72)); time.sleep(4)
    c = page.evaluate("window.__lab.snap.column")
    if c:
        print(' antistellar column Ts %.1f Ta %.1f' % (c['Ts'], c['Ta']))
        for l in c['levels']: print('   p %4.0f T %6.1f q %6.1f rh %4.0f' % (l['p'], l['T'], l['q'], l['rh']))
    page.close()
