import sys, time
from playwright.sync_api import sync_playwright
url, out, wait = sys.argv[1], sys.argv[2], float(sys.argv[3])
js = sys.argv[4] if len(sys.argv) > 4 else None
with sync_playwright() as p:
    b = p.chromium.connect_over_cdp('http://localhost:' + __import__('os').environ.get('CDP', '29229'))
    ctx = b.contexts[0]; page = ctx.new_page()
    page.set_viewport_size({'width': 1500, 'height': 950})
    logs = []
    page.on('console', lambda m: logs.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
    page.on('pageerror', lambda e: logs.append('pageerror: ' + str(e)))
    page.goto(url); time.sleep(wait)
    if js: print(page.evaluate(js))
    page.screenshot(path=out)
    print('\n'.join(logs[:20])); page.close()
