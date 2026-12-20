"""Real Chromium UI + service-worker checks with HTTP fixtures, no paid provider calls."""
import os,sys,json,signal
signal.alarm(90)
from playwright.sync_api import sync_playwright
port=int(sys.argv[1]);user='11111111-1111-4111-8111-111111111111';chat='22222222-2222-4222-8222-222222222222'
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'],args=['--disable-dev-shm-usage','--disable-gpu'])
 ctx=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,permissions=['notifications'])
 p=ctx.new_page();errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.on('crash',lambda:print('CHROMIUM CRASH',flush=True))
 items=[{'provider':'email','value':'owner@example.org'}];pending=[True]
 def api(r):
  path=r.request.url.split('?')[0];body=r.request.post_data_json if r.request.method=='POST' else {};data={'items':[]};status=200
  if '/auth/' in path:data={'user_id':user,'session_id':'s1','access_token':'test','auth_method':'email','items':[]}
  if path.endswith('/auth/phone'):data={'enabled':True}
  if path.endswith('/me/profile'):data={'user_id':user,'completed':True,'username':'owner','display_name':'Owner','interests':[]}
  if path.endswith('/me/identities'):data={'items':items[:]}
  if '/identities/' in path:
   if path.endswith('/email/start'):data={'status':'ok'}
   elif path.endswith('/email/complete'):
    assert body['code']=='0123';items.append({'provider':'email','value':body['email']});data={'status':'ok'}
   elif path.endswith('/phone/start'):data={'challenge':'a'*64,'call_phone':'+78005008275','call_phone2':'+74955008275','expires_in':300}
   elif pending[0]:status=202;data={'status':'pending'};pending[0]=False
   else:items.append({'provider':'phone','value':'79991112233'});data={'status':'ok'}
  if path.endswith('/chats/'+chat+'/read'):status=204;data=None
  r.fulfill(status=status,json=data) if data is not None else r.fulfill(status=status)
 p.route('**/api/**',api)
 p.goto(f'http://127.0.0.1:{port}/settings/security')
 section=p.locator('.linkedIdentities');section.wait_for()
 section.locator('input[type=email]').fill('backup@example.org');section.get_by_role('button',name='Получить подтверждение').click()
 section.get_by_label('Код из письма').fill('0123');section.get_by_role('button',name='Подтвердить почту').click();section.get_by_text('backup@example.org',exact=True).wait_for()
 section.locator('select').select_option('phone');section.locator('input[type=tel]').fill('+7 999 111-22-33');section.get_by_role('button',name='Получить подтверждение').click()
 section.locator('a[href="tel:+78005008275"]').wait_for();section.locator('a[href="tel:+74955008275"]').wait_for()
 section.get_by_role('button',name='Проверить звонок').click();section.get_by_text('Звонок ещё не подтверждён.',exact=False).wait_for()
 section.get_by_role('button',name='Проверить звонок').click();section.get_by_text('79991112233',exact=True).wait_for()
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),'mobile horizontal overflow'
 print('PASS mobile linking forms, pending call, backup number, no overflow',flush=True)
 # Desktop context permits notification tests when supported by the browser build.
 ctx.close();ctx=b.new_context(permissions=['notifications']);p=ctx.new_page();p.route('**/api/**',api)
 p.goto(f'http://127.0.0.1:{port}/login')
 ctx.grant_permissions(['notifications'],origin=f'http://127.0.0.1:{port}')
 p.evaluate("Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('worker not ready')),15000))])")
 p.wait_for_function('navigator.serviceWorker.controller !== null')
 p.evaluate("""async ({user,chat})=>{const r=await navigator.serviceWorker.ready;r.active.postMessage({type:'account',user_id:user});r.active.postMessage({type:'read',user_id:user,chat_id:chat,sequence:2})}""",{'user':user,'chat':chat})
 p.wait_for_function("""async ({chat})=>await new Promise(resolve=>{const q=indexedDB.open('aiosay-notifications',1);q.onsuccess=()=>{const db=q.result;if(!db.objectStoreNames.contains('state')){db.close();resolve(false);return}const read=db.transaction('state').objectStore('state').get('current');read.onsuccess=()=>{const ok=read.result?.reads?.[chat]===2;db.close();resolve(ok)}};q.onerror=()=>resolve(false)})""",arg={'chat':chat})
 print('PASS real service worker persists read cursor in IndexedDB',flush=True)
 if p.evaluate('Notification.permission')=='granted':
  p.evaluate("""async ({user,chat})=>{const r=await navigator.serviceWorker.ready;await r.showNotification('AIOSAY',{body:'Новое сообщение',tag:'aiosay:'+chat,data:{user_id:user,chat_id:chat,sequence:3}})}""",{'user':user,'chat':chat})
  p.wait_for_function('(async()=> (await (await navigator.serviceWorker.ready).getNotifications()).length===1)()')
  p.evaluate("""async ({user,chat})=>{const r=await navigator.serviceWorker.ready;r.active.postMessage({type:'read',user_id:user,chat_id:chat,sequence:3})}""",{'user':user,'chat':chat})
  p.wait_for_function('(async()=> (await (await navigator.serviceWorker.ready).getNotifications()).length===0)()')
  print('PASS real browser notification closes on read',flush=True)
 else:print('SKIP OS notification display: this Chromium denies permission; requires device test',flush=True)
 manifest=p.evaluate("async()=>await(await fetch('/manifest.webmanifest')).json()")
 assert manifest['short_name']=='AIOSAY' and len(manifest['icons'])==2
 assert not errors,errors
 print('PASS AIOSAY install manifest',flush=True)
 ctx.close();b.close()
