"""Browser regression: public legal pages, mobile consent gates, admin drafts."""
import json, os
from playwright.sync_api import sync_playwright
BASE=os.environ.get('BROWSER_BASE_URL','http://127.0.0.1:3120')
items=[dict(slug=s,revision=i+1,title=t,body=('Текст документа для проверки.\n\n'*8),published=True,created_at='2026-12-20T12:00:00Z') for i,(s,t) in enumerate([('offer','Публичная оферта'),('terms','Пользовательское соглашение'),('privacy','Политика обработки данных'),('consent','Согласие на обработку данных')])]
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/browser/chrome-headless-shell-linux64/chrome-headless-shell'),args=['--no-sandbox'])
 for width in (320,390,1440):
  ctx=browser.new_context(viewport={'width':width,'height':844})
  page=ctx.new_page();seen=[]
  def api(route):
   req=route.request;path=req.url.split('/api/v1/')[-1];seen.append((path,req.method))
   status=200;out={}
   if path in ('legal','admin/legal'):out={'items':items,'active':True}
   elif path=='legal/prepare':out={'ok':True}
   elif path=='admin/legal/profile':out={}
   elif path.startswith('admin/legal/') and req.method=='PUT':out={**items[0],**req.post_data_json,'revision':5,'published':False}
   elif path=='auth/phone':out={'enabled':False}
   elif path=='auth/password/login':status=401;out={'error':{'message':'Неверный пароль'}}
   else:status=401;out={'error':{'message':'Authentication required'}}
   route.fulfill(status=status,content_type='application/json',body=json.dumps(out))
  page.route('**/api/v1/**',api)
  page.goto(BASE+'/login');page.locator('.legalAcceptance input').nth(1).wait_for()
  terms=page.locator('.legalAcceptance input').nth(0);consent=page.locator('.legalAcceptance input').nth(1);submit=page.locator('button[type=submit]')
  assert terms.is_checked() and not consent.is_checked() and submit.is_disabled()
  consent.check();assert submit.is_enabled();terms.uncheck();assert submit.is_disabled();terms.check()
  page.get_by_placeholder('name@example.com').fill('test@example.org');page.locator('input[type=password]').fill('test-password-123')
  submit.click();page.get_by_role('alert').filter(has_text='Неверный пароль').wait_for()
  assert ('legal/prepare','POST') in seen and ('auth/password/login','POST') in seen
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'login overflow {width}'
  for slug in ['offer','terms','privacy','consent']:
   page.goto(BASE+'/legal/'+slug);page.locator('article').wait_for();assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'legal overflow {width}'
  page.goto(BASE+'/admin/legal');page.get_by_label('ФИО самозанятого (НПД)').wait_for()
  page.get_by_label('ФИО самозанятого (НПД)').fill('Тестовый оператор НПД')
  page.get_by_role('button',name='Сохранить реквизиты').click();page.get_by_role('status').filter(has_text='Реквизиты сохранены').wait_for()
  page.get_by_role('button',name='Сохранить черновик').click();page.get_by_role('status').filter(has_text='Черновик сохранён').wait_for()
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),f'admin overflow {width}'
  print('PASS legal/login/admin browser',width)
  ctx.close()
 browser.close()
