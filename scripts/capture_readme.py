"""Capture actual 3D Lite Fast viewer UI with CC0 demo models."""
import argparse
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from urllib.request import urlretrieve
from playwright.sync_api import sync_playwright, expect
from PIL import Image, ImageStat

ROOT = Path(__file__).resolve().parents[1]
MODELS = ('AntiqueCamera', 'ToyCar')
BASE = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/'
OUT = ROOT / 'docs' / 'screenshots'


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--channel', default='msedge')
    channel = args.parse_args().channel
    OUT.mkdir(parents=True, exist_ok=True)
    models = ROOT / 'readme-demo'
    models.mkdir(exist_ok=True)
    for name in MODELS:
        urlretrieve(f'{BASE}{name}/glTF-Binary/{name}.glb', models / f'{name}.glb')
    ThreadingHTTPServer.request_queue_size = 100
    http = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=ROOT / 'web'))
    Thread(target=http.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel=channel, headless=True, args=[
                '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
                '--disable-background-timer-throttling',
            ])
            page = browser.new_page(viewport={'width': 1600, 'height': 900}, device_scale_factor=1)
            page.set_default_timeout(60000)
            page.on('pageerror', lambda e: print('Page error:', e, flush=True))
            page.on('requestfailed', lambda r: print('Request failed:', r.url, r.failure, flush=True))
            page.on('console', lambda m: print('Console error:', m.text, flush=True) if m.type == 'error' else None)
            page.add_init_script("""localStorage.setItem('3dlitefast.prefs2', JSON.stringify({
               blackBg:true,bgMode:'gradient',hdri:'studio',hdri4k:false,grid:false,
               hq:true,autoUpdate:false,view:'aces709',lookdev:false
            }));""")
            page.goto(f'http://127.0.0.1:{http.server_port}/', wait_until='domcontentloaded')
            expect(page.locator('#frame > canvas:not(#burncv)').first).to_be_visible(timeout=60000)
            for name, shot, turntable in (
                ('AntiqueCamera', '3d-viewer', False),
                ('ToyCar', 'lookdev-turntable', True),
            ):
                page.locator('#file-input').set_input_files(str(models / f'{name}.glb'))
                expect(page.locator('#fname')).to_have_text(f'{name}.glb', timeout=120000)
                if turntable:
                    page.locator('#turntable').click()
                    expect(page.locator('#turntable')).to_have_attribute('aria-pressed', 'true')
                page.mouse.move(0, 0)
                page.wait_for_timeout(12000)
                file = OUT / f'{shot}.jpg'
                page.screenshot(path=str(file), type='jpeg', quality=95, timeout=120000, animations='disabled')
                with Image.open(file) as img:
                    if min(img.size) < 800 or max(ImageStat.Stat(img).stddev) < 12:
                        raise RuntimeError('Screenshot blank or too small')
                print('Captured', name, shot, page.locator('#stats').inner_text(), flush=True)
            page.close()
            browser.close()
    finally:
        http.shutdown()


if __name__ == '__main__':
    main()
