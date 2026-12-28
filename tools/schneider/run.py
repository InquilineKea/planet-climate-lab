import time, sys, json
from playwright.sync_api import sync_playwright
# usage: tag secs preset id=value ...   (controls set after load, then the run restarts)
tag, secs, key = sys.argv[1], int(sys.argv[2]), sys.argv[3]; sets = [a.split('=') for a in sys.argv[4:]]
with sync_playwright() as p:
    b = p.chromium.connect_over_cdp('http://localhost:29333'); c = b.contexts[0]; page = c.new_page()
    msgs = []; page.on('pageerror', lambda e: msgs.append(str(e)[:200]))
    cd = c.new_cdp_session(page); cd.send('Network.enable'); cd.send('Network.setCacheDisabled', {'cacheDisabled': True})
    page.goto('http://localhost:8791/index.html?lev=8&preset=' + key); time.sleep(3)
    for i, v in sets: page.evaluate("([i, v]) => { const e = document.getElementById(i); if (e.type === 'checkbox') e.checked = v === '1'; else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }", [i, v])
    time.sleep(1); page.click('text=Restart'); time.sleep(2); page.click('#speed button[data-v="3"]'); time.sleep(secs)
    r = page.evaluate("(() => { const L = window.__lab, R = L.ring; return { lat: Array.from(R[0].lat), latE: Array.from(R[0].latE), months: R.map(m => ({ zP: Array.from(m.zP), zE: Array.from(m.zE), HA: Array.from(m.HA), HO: Array.from(m.HO), zASR: Array.from(m.zASR), zOLR: Array.from(m.zOLR), zTs: Array.from(m.zTs), zTa: Array.from(m.zTa), psi: Array.from(m.psi), zU1: Array.from(m.zU1), zU0: Array.from(m.zU0) })), g: L.snap.global }; })()")
    json.dump(r, open(f'/home/ubuntu/sch_{tag}.json', 'w')); print(tag, len(r['months']), 'months', {k: round(v, 2) for k, v in r['g'].items() if isinstance(v, (int, float))}, msgs[:2]); page.close()
