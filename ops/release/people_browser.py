"""Browser interaction regression using API fixtures (database tests separate)."""
import os, sys
from playwright.sync_api import sync_playwright
base=f"http://127.0.0.1:{sys.argv[1]}"
group_id='11111111-1111-4111-8111-111111111111'
peer_id='22222222-2222-4222-8222-222222222222'
session={'user_id':'me','session_id':'s1','auth_method':'password','access_token':'fixture','access_expires_at':'2099-01-01T00:00:00Z','admin_entry':True,'admin_password_login':True}
profile={'user_id':'me','username':'owner','display_name':'Мой аккаунт','completed':True,'bio':'','interests':[]}
chat={'chat_id':peer_id,'kind':'direct','peer_username':'friend','peer_display_name':'Александр Друг с очень длинным именем','unread_count':0,'last_read_sequence':0,'updated_at':'2026-12-20T09:00:00Z'}
group={'chat_id':group_id,'title':'Семья','role':'owner','members_count':2,'description':'','banned':False}
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--no-sandbox'])
 for width,height in [(320,640),(390,844),(1440,900)]:
  page=browser.new_page(viewport={'width':width,'height':height},is_mobile=width<500,has_touch=width<500,service_workers='block')
  authenticated=False
  created=False
  banned=False
  errors=[]
  timeline=[{'id':'m1','chat_id':peer_id,'sender_id':'peer','client_message_id':'c1','sequence':1,'type':'text','body':'Привет! Теперь можем общаться в AIOSAY.','created_at':'2026-12-20T09:00:00Z'}]
  page.on('pageerror',lambda e:errors.append(str(e)))
  def api(route):
   global authenticated,created,banned
   path=route.request.url.split('?')[0].split('/api/v1/')[-1];status=200;data={'items':[]}
   try: body=route.request.post_data_json or {}
   except: body={}
   if path in ['auth/session','auth/refresh']:
    if authenticated:data=session
    else:status=401;data={'error':{'message':'unauthenticated'}}
   elif path=='me/profile':data=profile
   elif path=='auth/phone':data={'enabled':False}
   elif path=='legal':data={'active':False,'documents':[]}
   elif path=='auth/password/login':authenticated=True;data=session
   elif path=='contacts/profile/friend':data={'username':'friend','name':chat['peer_display_name']}
   elif path=='contacts/search':
    assert body['query'] in ['+79123456789','friend']
    data={'items':[{'username':'friend','name':chat['peer_display_name']}]}
   elif path=='chats':data={'items':([{'chat_id':group_id,'kind':'group','title':'Семья','updated_at':chat['updated_at'],'unread_count':0,'last_read_sequence':0}] if created else [])+[chat]}
   elif path=='chats/direct':assert body['username']=='friend';data=chat
   elif path==f'chats/{peer_id}/messages':
    if route.request.method=='POST':
     msg={'id':'m2','chat_id':peer_id,'sender_id':'me','client_message_id':body['client_message_id'],'sequence':2,'type':'text','body':body['text'],'created_at':'2026-12-20T09:01:00Z'}
     timeline.append(msg);data={'message':msg,'duplicate':False}
    else:data={'items':timeline}

   elif path=='me/group-policy':data={'enabled':True}
   elif path=='groups' and route.request.method=='POST':
    assert body['members']==['friend'],body
    created=True;data=group
   elif path==f'groups/{group_id}':data={**group,'banned':banned}
   elif path==f'groups/{group_id}/members':data={'items':[{'user_id':'me','username':'owner','display_name':'Мой аккаунт','role':'owner'},{'user_id':'peer','username':'friend','display_name':'Друг','role':'member'}]}
   elif path=='admin/me':data={'user_id':'me','roles':['owner']}
   elif path=='admin/control':
    action=body.get('action')
    if action=='banGroup':assert body['target']==group_id;banned=True;data=[]
    elif action=='unbanGroup':banned=False;data=[]
    elif action=='groups':data=[{'id':group_id,'title':'Семья','members_count':2,'members':'owner, friend','status':'banned' if banned else 'active'}]
    else:data=[]
   elif path=='me/marks':data={}
   elif path=='me/preferences':data={}
   route.fulfill(status=status,json=data)
  page.route('**/api/**',api)
  def layout(label):
   page.wait_for_timeout(150)
   sizes=page.evaluate("({width:innerWidth,scroll:document.documentElement.scrollWidth})")
   assert sizes['scroll']<=sizes['width']+1,(label,width,sizes)
   page.screenshot(path=f'/tmp/aio-{label}-{width}.png')
  page.goto(base+'/u/friend')
  page.get_by_role('button',name='Написать сообщение').wait_for()
  layout('preview')
  page.get_by_role('button',name='Написать сообщение').click()
  page.wait_for_url('**/login?next=**')
  assert 'write%3D1' in page.url,page.url
  # Return from sign-in: the verified session opens the intended conversation.
  authenticated=True
  page.goto(base+'/u/friend?write=1')
  page.wait_for_url('**/?chat='+peer_id)
  page.locator('.peerDetailsTrigger').wait_for()
  page.get_by_text('Привет! Теперь можем общаться в AIOSAY.').wait_for()
  page.get_by_role('textbox',name='Сообщение',exact=True).fill('Привет! Рад тебя видеть.')
  page.get_by_role('button',name='Отправить',exact=True).click()
  page.get_by_text('Привет! Рад тебя видеть.',exact=True).wait_for()
  page.wait_for_function("!document.querySelector('.messageBubble.isFailed')")
  layout('conversation')
  page.goto(base+'/contacts')
  page.get_by_role('searchbox',name='Имя, ник или номер телефона').fill('+79123456789')
  page.get_by_role('button',name='Найти',exact=True).click()
  page.get_by_role('button',name='Написать '+chat['peer_display_name']).wait_for()
  layout('contacts')
  page.get_by_role('button',name='Написать '+chat['peer_display_name']).click()
  page.wait_for_url('**/?chat='+peer_id)
  page.goto(base+'/groups/new')
  page.get_by_placeholder('Например, Семья').fill('Семья')
  page.get_by_role('checkbox').first.check()
  layout('group')
  page.get_by_role('button',name='Создать группу',exact=True).click()
  page.wait_for_url('**/?chat='+group_id)
  page.locator('.peerDetailsTrigger').get_by_text('Семья').wait_for()
  page.goto(base+'/admin/control')
  page.get_by_role('button',name='Группы',exact=True).click()
  page.get_by_placeholder('Например, обращение №123').fill('Тест модерации')
  page.get_by_role('button',name='Открыть результаты').click()
  page.get_by_role('button',name='Заблокировать группу',exact=True).wait_for()
  page.on('dialog',lambda dialog:dialog.accept())
  page.get_by_role('button',name='Заблокировать группу',exact=True).click()
  page.get_by_role('button',name='Разблокировать группу',exact=True).wait_for()
  page.goto(base+'/?chat='+group_id)
  page.get_by_text('Группа заблокирована администрацией.',exact=False).wait_for()
  assert not errors,errors
  print(f'PASS {width}px: profile, sign-in return, phone search, direct chat, group creation, admin ban',flush=True)
  page.close()
 browser.close()
