import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={'width': 1440, 'height': 900})
        await page.goto('http://localhost:8010/output/poster_hk_identity_compare.html', wait_until='networkidle')
        await asyncio.sleep(1.5)
        await page.screenshot(path='D:/Videocut/tool/output/poster_hk_identity_compare.png', full_page=False)
        await browser.close()
        print('saved')

asyncio.run(main())
