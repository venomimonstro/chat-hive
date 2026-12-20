"""Real Chromium layout checks with isolated API fixtures. No production accounts."""
import os,sys,json
from pathlib import Path
from playwright.sync_api import sync_playwright
port=int(sys.argv[1]); out=Path('/tmp/aiosay-responsive');out.mkdir(exist_ok=True)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
 p=b.new_page(service_workers='block',viewport=dict(width=390,height=844),is_mobile=True,has_touch=True)
 p.add_init_script("new MutationObserver(()=>{document.querySelectorAll('nextjs-portal').forEach(e=>e.remove())}).observe(document,{childList:true,subtree:true})")
 errors=[];p.on('pageerror',lambda e: errors.append(str(e)))
 now='2026-12-20T09:00:00Z'
 msgs=[dict(id=str(i),chat_id='abc',sender_id='me' if i%2 else 'peer',client_message_id=str(i),sequence=i,created_at=now,body=['Привет!','Проверяем длинное сообщение. '*12,'https://example.org/'+('long'*40)][i%3]) for i in range(1,15)]
 def route(r):
  path=r.request.url.split('?')[0]; d={'items':[]}
  if '/auth/' in path:d=dict(user_id='me',session_id='s1',current_session_id='s1',items=[],access_token='test',auth_method='password',admin_entry=True,admin_password_login=True)
  if path.endswith('/chats'):d={'items':[dict(chat_id='abc',kind='direct',peer_username='anna',peer_display_name='Анна Александровна Длинная Фамилия',last_message=msgs[-1],unread_count=2,last_read_sequence=0,updated_at=now)]}
  if path.endswith('/messages'):d={'items':msgs}
  if path.endswith('/me/profile'):d=dict(user_id='me',display_name='Александр Александрович',username='alexander',bio='Информация о себе '*12,completed=True,interests=[])
  if path.endswith('/me/library') or path.endswith('/receipts'):d=[]
  r.fulfill(json=d)
 p.route('**/api/**',route)
 def bounds(label):
  result=p.evaluate("""() => {
   const w=innerWidth,h=innerHeight;
   const bad=[...document.querySelectorAll('input,textarea,button,.appNav,.messageComposer,.conversationHeader,.hiveMenu,.peerDetails')].filter(e=>{
    const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return r.width&&r.height&&s.display!=='none'&&s.visibility!=='hidden'&&!e.closest('.folders')&&
      (r.left < -1 || r.right>w+1);
   }).map(e=>e.className||e.tagName);
   return {overflow:document.documentElement.scrollWidth>w,bad};
  }""")
  assert not result['overflow'] and not result['bad'],(label,result)
  if p.locator('.peerDetailsTrigger').is_visible():
   assert p.locator('.peerDetailsTrigger').evaluate('e=>{const r=e.getBoundingClientRect(),s=e.querySelector("strong").getBoundingClientRect();return s.right<=r.right+1&&s.left>=r.left-1}'), ('peer name overlaps controls',label)

 for width in [320,390,430]:
  p.set_viewport_size(dict(width=width,height=844))
  for path in ['/','/me','/contacts','/settings','/settings/profile','/settings/security']:
   p.goto(f'http://127.0.0.1:{port}'+path);p.wait_for_timeout(350)
   bounds(f'{width} {path}')
   if path=='/':p.locator('.chatRow').first.wait_for()
   if width==390:p.screenshot(path=str(out/(path.strip('/').replace('/','-') or 'chats'))+'.png')
  if width==390:
   p.goto(f'http://127.0.0.1:{port}/')
   for target in ['/settings','/me','/contacts','/']:
    p.locator('.appNav a[href="'+target+'"]').click()
    p.wait_for_url(f'**{target}')
    bounds('bottom navigation '+target)
   p.locator('.workspaceSections').get_by_role('button',name='Избранное').click()
   p.locator('.favoritesView').wait_for()
   assert not p.locator('.appNav').is_visible()
   p.get_by_role('button',name='К чатам',exact=True).click()
   assert p.locator('.appNav').is_visible()
  p.goto(f'http://127.0.0.1:{port}/?chat=abc');p.locator('.messageBubble').last.wait_for()
  p.locator('.messageComposer textarea').fill('Многострочный\nчерновик\nсообщения\nдля проверки')
  bounds(f'{width} conversation')
  assert not p.locator('.appNav').is_visible()
  composer=p.locator('.messageComposer').bounding_box()
  assert composer['y']+composer['height']<=844
  if width==390:p.screenshot(path=str(out/'conversation.png'))
  p.set_viewport_size(dict(width=width,height=440));p.wait_for_timeout(100)
  bounds(f'{width} keyboard viewport')
  assert p.locator('.messageComposer').evaluate('e=>e.getBoundingClientRect().bottom<=innerHeight+1')
  p.set_viewport_size(dict(width=width,height=844))
  p.get_by_role('button',name='Прикрепить файл').click()
  p.locator('.filePanel').wait_for()
  assert p.locator('.filePanel').evaluate('e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight}')
  p.get_by_role('button',name='Закрыть',exact=True).click()
  p.locator('.peerDetailsTrigger').click();bounds(f'{width} details');p.get_by_role('button',name='Закрыть информацию').click()
  p.locator('.conversationBack').click();p.get_by_role('button',name='Меню',exact=True).click();bounds(f'{width} menu')
  p.set_viewport_size(dict(width=width,height=440));bounds(f'{width} short menu')
  assert p.locator('.hiveMenu').evaluate('e=>e.getBoundingClientRect().bottom<=innerHeight')
  p.set_viewport_size(dict(width=width,height=844))
  print('PASS mobile pages, chat, short viewport, details, menu',width,flush=True)
 p.emulate_media(color_scheme='dark')
 p.goto(f'http://127.0.0.1:{port}/?chat=abc');p.locator('.messageBubble').last.wait_for();bounds('dark conversation')
 p.screenshot(path=str(out/'dark-conversation.png'))
 p.emulate_media(color_scheme='light')
 for width in [1280,1920]:
  p.set_viewport_size(dict(width=width,height=900));p.goto(f'http://127.0.0.1:{port}/?chat=abc');p.locator('.messageBubble').last.wait_for();bounds(f'{width} desktop')
  assert p.locator('.conversationListPane').is_visible()
  p.screenshot(path=str(out/f'desktop-{width}.png'))
  p.locator('.peerDetailsTrigger').click();bounds(f'{width} desktop details')
  print('PASS desktop columns and details',width,flush=True)
 assert not errors, errors
 b.close()
 print('Screenshots:',out)
