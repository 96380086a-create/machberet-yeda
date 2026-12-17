import subprocess, time, sys, json, os
from playwright.sync_api import sync_playwright
os.makedirs('/tmp/shots', exist_ok=True)
srv = subprocess.Popen(['node', 'test/server.js'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
print(srv.stdout.readline().strip())
errors = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--lang=he'])
        pg = b.new_page(viewport={'width': 1400, 'height': 860}, locale='he-IL')
        pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.add_init_script(path='test/mock-api.js')
        pg.goto('http://localhost:8765/index.html')
        pg.wait_for_timeout(800)
        pg.screenshot(path='/tmp/shots/01_start.png')
        res = pg.evaluate('window.runSelfTest()')
        print(json.dumps(res, ensure_ascii=False, indent=1))
        pg.wait_for_timeout(400)
        pg.screenshot(path='/tmp/shots/02_note_from_search.png')
        # back to results
        pg.click('#btn-back-results'); pg.wait_for_timeout(300)
        pg.screenshot(path='/tmp/shots/03_results.png')
        # add a category via the modal
        pg.click('[data-add="category"]'); pg.wait_for_timeout(200)
        pg.screenshot(path='/tmp/shots/04_prompt.png')
        pg.keyboard.type('הלכות ומנהגים'); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
        print('cat added:', pg.locator('#list-category li.selected .name').inner_text())
        # context menu on a topic
        pg.locator('#list-category li', has_text='תוספי תזונה').click(); pg.wait_for_timeout(200)
        pg.locator('#list-subcategory li', has_text='ויטמינים').click(); pg.wait_for_timeout(200)
        pg.locator('#list-topic li', has_text='D').first.click(button='right'); pg.wait_for_timeout(200)
        pg.screenshot(path='/tmp/shots/05_menu.png')
        pg.keyboard.press('Escape'); pg.mouse.click(700, 500); pg.wait_for_timeout(100)
        # open B12 note, edit, check versions
        pg.locator('#list-topic li', has_text='B12').click(); pg.wait_for_timeout(200)
        pg.locator('#list-notes li').first.click(); pg.wait_for_timeout(300)
        pg.click('.ql-editor'); pg.keyboard.press('Control+End'); pg.keyboard.type(' Vitamin B12 is found in animal foods.'); pg.keyboard.press('Enter'); pg.keyboard.type('שורה בעברית אחרי שורה באנגלית.')
        pg.wait_for_timeout(1200)
        print('status:', pg.inner_text('#save-status'))
        pg.click('#btn-versions'); pg.wait_for_timeout(500)
        pg.screenshot(path='/tmp/shots/06_versions.png')
        n = pg.locator('.versions-list li').count(); print('versions:', n)
        if n > 1:
            pg.locator('.versions-list li').nth(1).click(); pg.wait_for_timeout(200)
            pg.click('text=שחזור הגרסה הזו'); pg.wait_for_timeout(800)
            print('after restore text:', pg.evaluate("document.querySelector('.ql-editor').innerText.slice(0,120)"))
            pg.screenshot(path='/tmp/shots/07_restored.png')
        else:
            pg.keyboard.press('Escape')
        # update dialog
        pg.click('#btn-update'); pg.wait_for_timeout(300)
        pg.screenshot(path='/tmp/shots/08_update.png')
        pg.click('text=הורד והתקן'); pg.wait_for_timeout(700)
        pg.screenshot(path='/tmp/shots/09_update_done.png')
        pg.click('.modal-buttons button.primary-btn'); pg.wait_for_timeout(400)
        print('installed:', pg.evaluate('window.__installed'))
        pg.keyboard.press('Escape')
        pg.evaluate("window.__updateMode='error'"); pg.click('#btn-update'); pg.wait_for_timeout(300)
        pg.screenshot(path='/tmp/shots/10_update_error.png'); pg.keyboard.press('Escape')
        # delete category with content
        pg.locator('#list-category li', has_text='תוספי תזונה').click(button='right'); pg.wait_for_timeout(150)
        pg.click('.ctx-menu button.danger'); pg.wait_for_timeout(300)
        pg.screenshot(path='/tmp/shots/11_delete_confirm.png')
        pg.keyboard.press('Escape')
        b.close()
finally:
    srv.terminate()
print('console errors:', errors)
