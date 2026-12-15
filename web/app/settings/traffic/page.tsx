'use client';
import '../../traffic.css';
import { useEffect, useState } from 'react';
import { AppShell } from '../../../components/AppShell';
import { DataSaverPreference, getDataSaverPreference, setDataSaverPreference, subscribeDataMode } from '../../../lib/dataSaver';
import { useLanguage } from '../../../lib/language';

export default function TrafficSettingsPage(){
  const {language,t}=useLanguage();
  const en=language==='en';
  const [choice,choose]=useState<DataSaverPreference>('auto');
  const [error,fail]=useState(false);
  useEffect(()=>{
    const sync=()=>choose(getDataSaverPreference());
    sync();
    return subscribeDataMode(sync);
  },[]);
  const options=[
    ['auto',en?'Automatic':'Автоматически',en?'Load 40 messages or 24 on slow networks.':'По 40 сообщений, на медленной сети по 24.'],
    ['save',en?'Save data':'Экономия',en?'Load 24 messages at a time.':'Загружать историю по 24 сообщения.'],
    ['maximum',en?'Maximum savings':'Максимальная экономия',en?'Load 24 messages. Tap to download photos.':'По 24 сообщения. Скачивать фото только по нажатию.']
  ] as const;
  return <AppShell active="Я"><section className="coreSettings">
    <a href="/me" className="coreBack">← {t.account}</a>
    <h1>{en?'Data usage':'Экономия трафика'}</h1>
    <p>{en?'Applies to this browser only.':'Настройка действует только в этом браузере.'}</p>
    <div className="trafficOptions">{options.map(([value,title,detail])=>
      <button key={value} type="button" aria-pressed={choice===value} className={choice===value?'isSelected':''}
        onClick={()=>{try{setDataSaverPreference(value);fail(false)}catch{fail(true)}}}>
        <span aria-hidden="true" className="trafficRadio">{choice===value?'●':'○'}</span>
        <span><strong>{title}</strong><small>{detail}</small></span>
      </button>)}</div>
    {error&&<p role="alert">{en?'Browser storage unavailable':'Браузер запретил сохранение настроек'}</p>}
  </section></AppShell>;
}
