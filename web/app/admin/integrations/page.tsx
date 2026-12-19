'use client';
import {FormEvent,useEffect,useState} from 'react';
import {chatTool} from '../../../lib/api';
import {AdminNav} from '../AdminNav';
import {smsSettings, SMSSettings} from '../../../lib/admin';

export default function Integrations(){
  const [rooms,toggle]=useState<boolean>();
  async function groups(value?:boolean){
    try{toggle((await chatTool<{enabled:boolean}>('admin/group-policy',value===undefined?undefined:{enabled:value},value===undefined?'GET':'PUT')).enabled)}
    catch{setError('Не удалось обновить режим групп')}
  }
  useEffect(()=>{void groups()},[]);
  const [code,mode]=useState<boolean>();
  async function mail(change?:boolean){
    try{const r=await chatTool<{code:boolean}>('admin/integrations/email',change===undefined?undefined:{code:change},change===undefined?'GET':'PUT');mode(r.code)}
    catch{setError('Не удалось получить или изменить способ входа')}
  }
  useEffect(()=>{void mail()},[]);
  const [settings,setSettings]=useState<SMSSettings>();
  const [key,setKey]=useState('');
  const [enabled,setEnabled]=useState(false);
  const [limit,setLimit]=useState('50');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [saved,setSaved]=useState(false);
  function show(s:SMSSettings){
    setSettings(s);setEnabled(s.enabled);setLimit(String(s.daily_limit));setKey('');
  }
  useEffect(()=>{
    smsSettings().then(show).catch(e=>{
      if(e.message==='Authentication required') window.location.replace('/login?next=/admin/integrations');
      else setError(e.message);
    });
  },[]);
  async function save(e:FormEvent,remove=false){
    e.preventDefault();
    if(busy || (remove && !confirm('Отключить звонки и удалить API ID?'))) return;
    if(!remove && enabled && (!settings?.enabled || key) && !confirm('Разрешить проверку номера звонком через SMS.ru? Тариф определяется SMS.ru.')) return;
    setBusy(true);setError('');setSaved(false);
    try {
      show(await smsSettings({enabled:enabled&&!remove,daily_limit:Number(limit),api_id:remove?'':key.trim(),remove}));
      setSaved(true);
    } catch(e){setError(e instanceof Error?e.message:'Ошибка сохранения');}
    finally{setBusy(false);}
  }
  return <main className="adminShell">
    <AdminNav roles={settings?['owner']:[]}/>
    <section className="adminContent">
    {rooms!==undefined&&<section className="uiSurface smsPanel"><h2>Групповые чаты</h2><label><input type="checkbox" checked={rooms} onChange={e=>groups(e.target.checked)}/> Разрешить группы</label><p>При отключении история сохраняется. Доступ к группам и приглашениям приостанавливается.</p></section>}
    {code!==undefined&&<section><h2>Вход и регистрация по почте</h2><label>По умолчанию <select value={code?'code':'link'} onChange={e=>mail(e.target.value==='code')}><option value="link">Одноразовая ссылка</option><option value="code">Код из письма</option></select></label></section>}

      <header className="adminHeader"><div><span>ВХОД И РЕГИСТРАЦИЯ</span><h1>Интеграции</h1></div></header>
      {error && <p role="alert" className="adminError">{error}</p>}
      {!settings&&!error && <p>Загружаем настройки…</p>}
      {settings && <form className="uiSurface smsPanel" onChange={()=>setSaved(false)} onSubmit={e=>save(e)}>
        <h2>SMS.ru · Звонок со своего номера</h2>
        <strong>{settings.enabled && settings.configured?'Включено':'Выключено'} · {settings.today} из {settings.daily_limit} запросов сегодня · Ошибок {settings.failures}</strong>
        <p>Пользователь сам звонит на номер, выданный SMS.ru. Время проверки — 5 минут. Сайт проверяет звонок на сервере. Стоимость определяется текущим тарифом SMS.ru.</p>
        {!settings.vault_ready && <p role="alert">Задайте CHAT_INTEGRATION_KEY на сервере и перезапустите API. Нужны 32 случайных байта в формате hex.</p>}
        <label>API ID SMS.ru
          <input type="password" autoComplete="new-password" value={key} minLength={12} maxLength={256} placeholder={settings.configured?'Ключ сохранён. Оставьте пустым для сохранения':'Введите API ID'} disabled={!settings.vault_ready||busy} onChange={e=>setKey(e.target.value)}/>
        </label>
        <label>Лимит запросов в сутки по Москве
          <input type="number" min="1" max="10000" required value={limit} disabled={busy} onChange={e=>setLimit(e.target.value)}/>
        </label>
        <label><input type="checkbox" checked={enabled} disabled={busy||(!settings.vault_ready&&!enabled)} onChange={e=>setEnabled(e.target.checked)}/> Разрешить вход и регистрацию по звонку</label>
        <small>Лимит учитывает ошибки. Изменение настроек аннулирует незавершённые проверки.</small>
        <button className="uiButton uiButton--primary" disabled={busy||(enabled&&!settings.configured&&!key.trim())}>{busy?'Сохраняем…':'Сохранить'}</button>
        {settings.configured && <button className="uiButton uiButton--danger" type="button" disabled={busy} onClick={e=>save(e,true)}>Удалить ключ</button>}
        {saved && <span role="status">Настройки сохранены</span>}
        <a href="https://sms.ru/api/call" target="_blank" rel="noreferrer">Документация SMS.ru ↗</a>
      </form>}
    </section>
  </main>;
}
