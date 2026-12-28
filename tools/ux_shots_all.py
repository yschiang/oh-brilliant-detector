# 每一頁第一個畫面，加上每頁要滑幾個螢幕。用法：python3 shots4.py <輸出資料夾>
import asyncio, sys, subprocess, time, json
from playwright.async_api import async_playwright
out = sys.argv[1]
async def main():
    srv = subprocess.Popen(['python3', '-m', 'http.server', '8802'], cwd=__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)), '..', 'site'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            for name, vp, dsf, mob, scheme in [('phone', {'width': 390, 'height': 844}, 2, True, 'light'), ('desk', {'width': 1280, 'height': 900}, 1, False, 'light'), ('phonedark', {'width': 390, 'height': 844}, 2, True, 'dark')]:
                ctx = await b.new_context(viewport=vp, device_scale_factor=dsf, is_mobile=mob, has_touch=mob, color_scheme=scheme); errs = []; res = {}
                for h in ['understand', 'play-rules', 'play-redteam', 'play-score', 'play-tune', 'try', 'use']:
                    pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
                    await pg.goto('http://localhost:8802/index.html#' + h); await pg.wait_for_timeout(2500)
                    if h == 'play-redteam': await pg.wait_for_function("document.querySelector('#rt-prog[data-done=\"1\"]') !== null", timeout=120000)
                    if h == 'play-score': await pg.wait_for_function("/結論/.test(document.getElementById('rep-main').textContent) && !/計算中/.test(document.getElementById('report-table').textContent)", timeout=120000)
                    await pg.wait_for_timeout(400); await pg.screenshot(path=f'{out}/{name}_{h}.png')
                    if name == 'phone' and h in ('play-redteam', 'play-tune'):
                        await pg.evaluate('scrollTo(0, 1100)'); await pg.wait_for_timeout(400); await pg.screenshot(path=f'{out}/{name}_{h}_mid.png'); await pg.evaluate('scrollTo(0, 0)')
                    res[h] = await pg.evaluate("[+(document.documentElement.scrollHeight/innerHeight).toFixed(1), document.documentElement.scrollWidth]"); await pg.close()
                print(name, json.dumps(res), 'errors', errs); await ctx.close()
            await b.close()
    finally: srv.terminate()
asyncio.run(main())
