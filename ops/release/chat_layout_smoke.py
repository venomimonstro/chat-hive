"""Run against local Next.js with python chat_layout_smoke.py PORT. API fixtures only."""
from playwright.sync_api import sync_playwright
import os, sys
pw = sync_playwright().start()
b = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
p = b.new_page(service_workers='block', viewport=dict(width=320, height=610))
errors = []
p.on('pageerror', lambda e: errors.append(str(e)))
msgs = [dict(chat_id='abc', sender_id='me' if i % 2 else 'b', body=['Привет!', 'Посмотри, пожалуйста, этот документ', 'https://example.org/' + 's' * 90, 'Спасибо!'][i % 4], id=str(i), client_message_id=str(i), sequence=i, created_at='2026-12-15T10:11:00Z') for i in range(1, 21)]

def route(r):
    u = r.request.url.split('?')[0]
    d = {'items': []}
    if '/auth/' in u:
        d = dict(user_id='me', session_id='a', access_token='test')
    if u.endswith('/chats'):
        d = dict(items=[dict(chat_id=id, kind='direct', peer_display_name='Александр Александрович Петров', peer_username='alex', unread_count=0, last_message=msgs[-1]) for id in ['abc', 'def']])
    if u.endswith('/messages') or u.endswith('/search'):
        d = dict(items=msgs)
    if u.endswith('/receipts'):
        d = []
    r.fulfill(json=d)
p.route('**/api/**', route)
p.goto('http://127.0.0.1:' + str(int(sys.argv[1])) + '/?chat=abc')
p.locator('.messageBubble').last.wait_for()
for w in (320, 390, 1280):
    p.set_viewport_size(dict(width=w, height=610))
    p.locator('textarea').first.fill('Один\nДва\nТри\nЧетыре\nПять\nШесть', timeout=2000)
    p.locator('.messageList').evaluate('e=>e.scrollTop=100')
    p.locator('.toLatest').wait_for()
    assert p.locator('.messageList').evaluate('e=>e.scrollWidth<=e.clientWidth')
    assert p.locator('.toLatest').evaluate("e=>e.getBoundingClientRect().bottom<=document.querySelector('.messageComposer').getBoundingClientRect().top")
    assert p.locator('.messageComposer').evaluate('e=>e.scrollWidth<=e.clientWidth')
    print('PASS composer and timeline', w)
p.set_viewport_size(dict(width=320, height=610))
p.locator('[aria-label="Поиск по чату"]').click(timeout=1500)
p.locator('.historyQuery').wait_for()
assert p.locator('.toolSheet').evaluate('e=>e.scrollWidth<=e.clientWidth')
p.set_default_timeout(2500)
p.keyboard.press('Escape')
p.keyboard.press('Control+f')
p.locator('.historyQuery').fill('Привет')
p.keyboard.press('Enter')
p.locator('.toolSheet article').first.wait_for()
p.keyboard.press('Escape')
p.locator('textarea').fill('Мой черновик')
p.locator('.isMine .messageBubble p').last.click()
p.locator('.messageActions').get_by_text('Изменить').click()
p.locator('textarea').fill('Незаконченное изменение')
p.locator('.messageBubble p').last.click()
p.locator('.messageActions').get_by_text('Ответить').click()
assert p.locator('textarea').input_value() == 'Мой черновик'
assert not errors, errors
print('PASS search and edit to reply')
b.close()
pw.stop()
