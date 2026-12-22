'use client';
import {GroupPicker} from './GroupPicker';
import {useState} from 'react';
import {GroupMember,createGroup,joinGroupByInvite,createGroupInvite,removeGroupMember,setGroupMemberRole,leaveGroup,request,chatTool} from '../lib/api';

export function Rooms({id,me,members,close,refresh}:{id?:string;me:string;members:GroupMember[];close:()=>void;refresh:()=>void}){
 const [title,name]=useState(''),[token,code]=useState(''),[busy,wait]=useState(false),[error,warn]=useState('');
 const [adding,setAdding]=useState(false),[chosen,setChosen]=useState<string[]>([]);
 const role=members.find(m=>m.user_id===me)?.role;
 async function run(fn:()=>Promise<void>){
 if(busy)return;wait(true);warn('');
 try{await fn()}catch(e){warn(e instanceof Error&&e.message?e.message:'Не удалось выполнить действие. Проверьте права и доступность групп.')}finally{wait(false)}
 }
 return <section className="toolSheet roomPanel">
 <div className="listTitle"><strong>{id?'Участники · '+members.length+'/10':'Групповые чаты'}</strong><button onClick={close}>Закрыть</button></div>
 <fieldset disabled={busy}>
 {!id?<><label>Название группы<input maxLength={70} placeholder="Например, Семья" value={title} onChange={e=>name(e.target.value)}/></label>
 <button disabled={title.trim().length<3} onClick={()=>run(async()=>{const g=await createGroup({title:title.trim(),description:''});location.assign('/?chat='+g.chat_id)})}>Создать группу</button>
 <label>Код приглашения<input value={token} onChange={e=>code(e.target.value)} maxLength={256}/></label>
 <button disabled={!token.trim()} onClick={()=>run(async()=>{const g=await joinGroupByInvite(token.trim().split('/').filter(Boolean).at(-1)||'');location.assign('/?chat='+g.chat_id)})}>Вступить</button></>:<>
 {role&&role!=='member'&&<>{members.length<10&&<button onClick={()=>setAdding(!adding)}>{adding?'Отмена':'Добавить участников'}</button>}
 {adding&&<><GroupPicker selected={chosen} onChange={setChosen} limit={Math.max(0,10-members.length)} exclude={members.map(m=>m.username)}/><button disabled={!chosen.length} onClick={()=>run(async()=>{await chatTool('groups/'+id+'/members',{members:chosen});setChosen([]);setAdding(false);refresh()})}>Добавить выбранных</button></>}
 <button onClick={()=>run(async()=>code(await createGroupInvite(id,24,1)))}>Создать ссылку на 24 часа</button>
 {token&&<><input readOnly value={location.origin+'/join/'+token} onFocus={e=>e.target.select()}/><button onClick={()=>run(async()=>{await navigator.clipboard.writeText(location.origin+'/join/'+token);warn('Ссылка скопирована')})}>Скопировать</button>
 <button onClick={()=>run(async()=>{const r=await request('/api/v1/groups/'+id+'/invites',{method:'DELETE',body:JSON.stringify({token})});if(!r.ok)throw Error();code('')})}>Отозвать код</button></>}</>}
 {members.map(m=><article key={m.user_id}><strong>{m.display_name} @{m.username}</strong> · {m.role==='owner'?'Владелец':m.role==='admin'?'Администратор':'Участник'}
 {(role==='owner'&&m.role!=='owner'||role==='admin'&&m.role==='member')&&<div>{role==='owner'&&<button onClick={()=>run(async()=>{await setGroupMemberRole(id,m.username,m.role==='admin'?'member':'admin');refresh()})}>{m.role==='admin'?'Снять права':'Назначить администратором'}</button>}
 <button onClick={()=>run(async()=>{if(confirm('Исключить @'+m.username+'?')){await removeGroupMember(id,m.username);refresh()}})}>Исключить</button></div>}</article>)}
 {role&&role!=='owner'&&<button onClick={()=>run(async()=>{if(confirm('Покинуть группу?')){await leaveGroup(id);location.assign('/')}})}>Выйти из группы</button>}
 </>}
 </fieldset><p role="status">{error}</p></section>
}
