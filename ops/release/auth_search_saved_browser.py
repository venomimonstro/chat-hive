"""Chromium interaction regression with HTTP fixtures; DB flows tested separately."""
import os,sys,json
from playwright.sync_api import sync_playwright
port=int(sys.argv[1])
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'])
 p=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block')
 p.add_init_script("new MutationObserver(()=>{document.querySelectorAll('nextjs-portal').forEach(e=>e.remove())}).observe(document,{childList:true,subtree:true})")
 notes=[];sent=[];errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 def api(r):
  path=r.request.url.split('?')[0];data={'items':[]};status=200
  body={}
  try:body=r.request.post_data_json or {}
  except:pass
  if '/auth/' in path:data={'user_id':'me','session_id':'s1','auth_method':'password','access_token':'test','admin_entry':True,'admin_password_login':True,'items':[]}
  if path.endswith('/email/start'):status=202;data={}
  if path.endswith('/email/complete'):sent.append(body)
  if path.endswith('/contacts/search'):data={'items':[{'username':'second_user','name':'Второй пользователь'}]}
  if path.endswith('/chats'):data={'items':[]}
  if path.endswith('/chats/direct'):data={'chat_id':'abc','kind':'direct','peer_username':'second_user','peer_display_name':'Второй пользователь','unread_count':0,'last_read_sequence':0}
  if path.endswith('/me/profile'):data={'completed':True,'username':'owner','display_name':'Владелец','interests':[],'bio':''}
  if path.endswith('/me/library'):
   if body.get('action')=='note':notes.insert(0,{'id':body['id'],'chat':'','body':body['body'],'position':str(len(notes)+1),'created':'2026-12-20T09:00:00Z'})
   data=notes
  if path.endswith('/smsru'):data={'enabled':False,'configured':False,'vault_ready':True,'daily_limit':50,'today':0,'failures':0}
  if path.endswith('/admin/me'):data={'user_id':'me','roles':['owner']}
  if path.endswith('/admin/group-policy') or path.endswith('/me/group-policy'):data={'enabled':False}
  if path.endswith('/admin/integrations/email'):data={'code':True}
  r.fulfill(status=status,json=data)
 p.route('**/api/**',api)
 p.goto(f'http://127.0.0.1:{port}/')
 p.locator('.savedChatRow').click()
 p.get_by_role('textbox',name='Написать себе заметку').fill('Первая заметка для себя')
 p.get_by_role('button',name='Отправить заметку',exact=True).click()
 p.locator('.savedMessage').get_by_text('Первая заметка для себя').wait_for()
 assert notes[0]['body']=='Первая заметка для себя'
 p.screenshot(path='/tmp/aiosay-saved-conversation.png')
 p.get_by_role('button',name='К чатам',exact=True).click()
 p.get_by_role('searchbox',name='Поиск чатов',exact=True).fill('second')
 p.locator('.userSearchResults button').click()
 p.locator('.peerDetailsTrigger').get_by_text('Второй пользователь').wait_for()
 print('PASS global user search opens second account conversation',flush=True)
 p.goto(f'http://127.0.0.1:{port}/')
 p.get_by_role('button',name='Админка',exact=True).click()
 p.wait_for_url('**/admin/integrations')
 p.get_by_text('SMS.ru · Звонок со своего номера',exact=True).wait_for()
 print('PASS password owner enters admin integrations without passkey',flush=True)
 p.goto(f'http://127.0.0.1:{port}/login')
 p.get_by_role('button',name='Войти по коду из письма',exact=True).click()
 p.get_by_label('Электронная почта',exact=True).fill('fixture@example.org')
 p.get_by_role('button',name='Получить код',exact=True).click()
 box=p.get_by_label('Код из письма',exact=True)
 box.fill('0123')
 assert box.get_attribute('maxlength')=='4'
 p.get_by_role('button',name='Войти по коду',exact=True).click()
 p.wait_for_url(f'http://127.0.0.1:{port}/')
 assert sent[-1]=={'token':'0123','email':'fixture@example.org'},sent
 assert not errors,errors
 print('PASS four-digit input, leading zero and email binding; saved note persists',flush=True)
 p.screenshot(path='/tmp/aiosay-search-saved-check.png')
 b.close()
