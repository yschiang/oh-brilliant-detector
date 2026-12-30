# 用法：python3 shots.py <輸出資料夾>。每次都在同樣的位置拍，才能前後對照。
import asyncio, os, sys, subprocess, time
from playwright.async_api import async_playwright
out = sys.argv[1]; PORT = 8795; B = f'http://localhost:{PORT}/index.html'
async def main():
    srv = subprocess.Popen(['python3', '-m', 'http.server', str(PORT)], cwd=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
            ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
            errs = []
            async def page(h, wait_done=False):
                pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(h + ': ' + str(e)))
                await pg.goto(B + '#' + h); await pg.wait_for_timeout(2500)
                if wait_done: await pg.wait_for_function("document.querySelector('#rt-prog[data-done=\"1\"]') !== null", timeout=120000)
                return pg
            pg = await page('play-tune'); await pg.screenshot(path=f'{out}/tune_top.png')
            await pg.evaluate("document.querySelector('#lab-rules .rl-b[aria-expanded=true]') || document.querySelector('#lab-rules .rl-b').click()"); await pg.wait_for_selector('#lab-params input[type=range]') # 先打開一條規則，才有拉桿
            await pg.evaluate("document.querySelector('#lab-params input[type=range]').scrollIntoView({block:'center'})"); await pg.wait_for_timeout(400)
            await pg.screenshot(path=f'{out}/tune_slider.png')
            print('tune', await pg.evaluate("({screens:+(document.documentElement.scrollHeight/innerHeight).toFixed(1), sw:document.documentElement.scrollWidth})")); await pg.close()
            pg = await page('play-rules'); await pg.screenshot(path=f'{out}/rules_top.png')
            await pg.locator('#pats .pat').first.screenshot(path=f'{out}/rules_card.png')
            print('rules', await pg.evaluate("({screens:+(document.documentElement.scrollHeight/innerHeight).toFixed(1), sw:document.documentElement.scrollWidth})")); await pg.close()
            pg = await page('play-redteam', True); await pg.screenshot(path=f'{out}/redteam_top.png'); await pg.screenshot(path=f'{out}/redteam_full.png', full_page=True)
            print('redteam', await pg.evaluate("""(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }; return {screens:+(document.documentElement.scrollHeight/innerHeight).toFixed(1), sw:document.documentElement.scrollWidth, taps:[...document.querySelectorAll('main button, main select, main a, main .cell')].filter(vis).length, chars:document.querySelector('main').innerText.replace(/\\s/g,'').length}; })()""")); await pg.close()
            for h in ['understand', 'play-score', 'use']:
                pg = await page(h); print(h, await pg.evaluate("({screens:+(document.documentElement.scrollHeight/innerHeight).toFixed(1), sw:document.documentElement.scrollWidth})")); await pg.close()
            print('errors', errs)
            await b.close()
    finally:
        srv.terminate()
asyncio.run(main())
