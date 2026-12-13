import sys, asyncio
from playwright.async_api import async_playwright
preset = sys.argv[1] if len(sys.argv) > 1 else 'aqua'; out = sys.argv[2] if len(sys.argv) > 2 else 'refs/shot.png'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.connect_over_cdp('http://localhost:29229')
        ctx = b.contexts[0]; page = await ctx.new_page()
        errs = []
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.set_viewport_size({'width': 1400, 'height': 1500})
        await page.goto('http://localhost:8765/index.html?x=' + preset)
        await page.select_option('#preset', preset)
        await page.click('#run')
        await page.wait_for_function("document.getElementById('run').disabled === false", timeout=120000)
        print(await page.inner_text('#status')); print(await page.inner_text('#stats')); print('errors:', errs)
        await page.screenshot(path=out, full_page=True)
        await page.close()
asyncio.run(main())
