# 成績單那一頁的前後對照。用法：python3 shots2.py <輸出資料夾>
import asyncio, sys, subprocess, time
from playwright.async_api import async_playwright
out = sys.argv[1]
async def main():
    srv = subprocess.Popen(['python3', '-m', 'http.server', '8798'], cwd=__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)), '..', 'site'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            for name, vp, dsf, mob in [('phone', {'width': 390, 'height': 844}, 2, True), ('desk', {'width': 1280, 'height': 900}, 1, False)]:
                ctx = await b.new_context(viewport=vp, device_scale_factor=dsf, is_mobile=mob, has_touch=mob); errs = []
                pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
                await pg.goto('http://localhost:8798/index.html#play-score')
                await pg.wait_for_function("document.querySelectorAll('#score-table tbody tr').length >= 5", timeout=120000); await pg.wait_for_timeout(600)
                await pg.screenshot(path=f'{out}/score_{name}_top.png'); await pg.screenshot(path=f'{out}/score_{name}_full.png', full_page=True)
                print(name, await pg.evaluate("({screens:+(document.documentElement.scrollHeight/innerHeight).toFixed(1), sw:document.documentElement.scrollWidth})"), 'errors', errs)
                await ctx.close()
            await b.close()
    finally: srv.terminate()
asyncio.run(main())
