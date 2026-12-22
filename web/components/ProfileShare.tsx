'use client';
import {useState} from 'react';
import {shareProfile,profileLink} from '../lib/people';
export function ProfileShare({username}:{username:string}){
 const [notice,setNotice]=useState('');
 return <div className="shareProfile"><label>Ссылка на профиль<input readOnly aria-label="Ссылка на профиль" value={typeof window==='undefined'?'':profileLink(username)} onFocus={e=>e.target.select()}/></label>
 <button className="uiButton uiButton--secondary" type="button" onClick={()=>void shareProfile(username).then(setNotice).catch(e=>{if(e?.name!=='AbortError')setNotice('Выделите ссылку и скопируйте её вручную.')})}>Поделиться профилем</button>
 <small role="status">{notice}</small></div>
}
