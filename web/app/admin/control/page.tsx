'use client';
import {useState,useEffect} from 'react';
import {AdminNav} from '../AdminNav';
import {chatTool} from '../../../lib/api';
import './style.css';
type Row=Record<string,string>;
const names:Record<string,string>={users:'Аккаунты',groups:'Группы',messages:'Поиск сообщений',dialogs:'Диалоги',thread:'Переписка',terms:'Стоп-слова',alerts:'На проверку',audit:'Журнал доступа'};
export default function Control(){
 const [view,show]=useState('users'),[rows,list]=useState<Row[]>([]),[target,select]=useState(''),[query,search]=useState(''),[reason,why]=useState(''),[offset,page]=useState(0),[busy,wait]=useState(false),[notice,note]=useState(''),[account,edit]=useState<Row>();
 const restricted=!['users','audit','terms'].includes(view);
 async function run(action=view,id=target,q=query,start=0){
 if(busy)return;
 const read=!!names[action];
 if(!['users','audit','terms'].includes(action)&&reason.trim().length<5){note('Укажите причину действия или проверки, минимум 5 символов');return}
 if(action==='deleted'&&prompt('Для логического удаления введите УДАЛИТЬ')!=='УДАЛИТЬ')return;
 if(action==='contacts'&&!confirm('Подтверждаете владение новыми контактами? Пароль будет сброшен, все сессии завершены.'))return;
 if(['suspended','active','removeTerm','resetPassword','revokeSessions','banGroup','unbanGroup'].includes(action)&&!confirm('Подтвердить действие?'))return;
 wait(true);note('');
 try{
 const result=await chatTool<Row[]>('admin/control',{action,target:id,query:q,reason,offset:start,...(action==='create'||action==='edit'?{name:account?.name,username:account?.username,email:account?.email}: action==='contacts'?{email:account?.newEmail||'',phone:account?.newPhone||'',confirmContacts:true}: {})});
 if(read){show(action);list(result);page(start);select(id);search(q)}
 else{
 edit(undefined);note('Изменение сохранено');
 const mode=['banGroup','unbanGroup'].includes(action)?'groups':action==='close'?'alerts':action.endsWith('Term')?'terms':'users';
 const fresh=await chatTool<Row[]>('admin/control',{action:mode,query:'',reason});
 show(mode);list(fresh);page(0);select('');search('')
 }
 }catch{list([]);note('Запрос отклонён. Проверьте данные и вход с ключом владельца.')}
 finally{wait(false)}
 }
 useEffect(()=>{void run('users')},[]);
 return <main className="adminShell"><AdminNav roles={['owner']}/><section className="adminContent ctl">
 <h1>Пользователи и безопасность</h1>
 <p>Доступ только владельцу с ключом. Просмотры и изменения записываются в журнал. Не указывайте текст переписки в причине.</p>
 <fieldset disabled={busy}>
 <div>{['users','groups','messages','alerts','terms','audit'].map(k=><button key={k} aria-pressed={k===view} onClick={()=>{show(k);list([]);page(0);search('');select('');edit(undefined);note('');if(['users','terms','audit'].includes(k))void run(k,'','')}}>{names[k]}</button>)}</div>
 <label>Основание проверки или изменения<input maxLength={160} placeholder="Например, обращение №123" value={reason} onChange={e=>why(e.target.value)}/></label>
 <h2>{names[view]}</h2>
 <form onSubmit={e=>{e.preventDefault();void run()}}>
 {['users','groups','messages','terms'].includes(view)&&<input placeholder={view==='users'?'Имя, ник, ID, почта или телефон':view==='groups'?'Название или ID группы':view==='terms'?'Слово или фраза от 3 символов':'Слово или фраза от 3 символов'} value={query} onChange={e=>search(e.target.value)} maxLength={100}/>}
 {view==='terms'?<button type="button" onClick={()=>run('addTerm')}>Добавить правило</button>:<button type="submit">{restricted?'Открыть результаты':'Найти'}</button>}
 {view==='users'&&<button type="button" onClick={()=>edit({})}>Добавить аккаунт</button>}
 </form>
 {view==='terms'&&<p>Правила действуют на новые и изменённые сообщения. Совпадение направляется на ручную проверку.</p>}
 {account&&<article><h3>{account.id?'Изменить профиль':'Новый пользователь'}</h3>
 {(['name','username',...(account.id?[]:['email'])]).map(k=><label key={k}>{k==='name'?'Имя':k==='username'?'Ник без @':'Почта для первого входа'}<input value={account[k]||''} onChange={e=>edit({...account,[k]:e.target.value})}/></label>)}
 <button onClick={()=>run(account.id?'edit':'create',account.id||'')}>Сохранить профиль</button>
 {account.id&&<><h3>Контакты и доступ</h3><p>Почта: {account.email||'Не указана'} · Телефон: {account.phone||'Не указан'}</p><label>Новая почта (пусто — без изменений)<input type="email" value={account.newEmail||''} onChange={e=>edit({...account,newEmail:e.target.value})}/></label><label>Новый телефон (пусто — без изменений)<input type="tel" value={account.newPhone||''} onChange={e=>edit({...account,newPhone:e.target.value})}/></label><p>Меняйте контакты только после проверки владельца. Смена сбрасывает пароль и завершает сессии.</p><button disabled={!account.newEmail&&!account.newPhone} onClick={()=>run('contacts',account.id)}>Подтвердить и заменить контакты</button><button onClick={()=>run('resetPassword',account.id)}>Сбросить пароль</button><button onClick={()=>run('revokeSessions',account.id)}>Завершить все сессии</button></>}<button onClick={()=>edit(undefined)}>Отмена</button></article>}
 <p role="status">{busy?'Загрузка…':notice||(!rows.length?'Нет открытых результатов':'')}</p>
 {rows.map((r,i)=><article key={i}>
 {view==='users'?<><strong>{r.name||'Без профиля'} {r.username&&'@'+r.username}</strong><small>{r.status} · {r.id}</small><small>{r.email||'Без почты'} · {r.phone||'Без телефона'}</small>
 <button onClick={()=>run('dialogs',r.id,'')}>Диалоги</button>
 {!r.protected&&r.status!=='deleted'&&<><button onClick={()=>{edit(r);window.scrollTo(0,0)}}>Изменить</button><button onClick={()=>run(r.status==='active'?'suspended':'active',r.id)}>{r.status==='active'?'Заблокировать':'Разблокировать'}</button><button onClick={()=>run('deleted',r.id)}>Удалить</button></>}</>:
 view==='terms'?<>{r.term} <button onClick={()=>run('removeTerm','',r.term)}>Убрать</button></>:
 view==='groups'?<><strong>{r.title}</strong><small>{r.members_count}/10 · {r.status==='banned'?'Заблокирована':'Активна'}</small><p>{r.members||'Нет участников'}</p><button onClick={()=>run('thread',r.id,'')}>История</button><button onClick={()=>run(r.status==='banned'?'unbanGroup':'banGroup',r.id,'')}>{r.status==='banned'?'Разблокировать группу':'Заблокировать группу'}</button></>:
 view==='dialogs'?<><strong>{r.title||r.members||'Личный диалог'}</strong><button onClick={()=>run('thread',r.id,'')}>История</button></>:
 view==='audit'?<><strong>{r.action} · {r.reason}</strong><small>{r.actor_user_id} → {r.target_id}</small></>:
 <><strong>{r.name} @{r.username}</strong>{r.term&&<mark>{r.term}</mark>}<p>{r.body}</p>
 {view!=='thread'&&<button onClick={()=>run('thread',r.chat_id,'')}>Контекст</button>}
 {r.sender_id&&<button onClick={()=>run('users','',r.sender_id)}>Профиль</button>}
 {view==='alerts'&&<button onClick={()=>run('close',r.id)}>Проверено</button>}</>}
 {r.created_at&&<small>{new Date(r.created_at).toLocaleString('ru')}</small>}</article>)}
 {offset>0&&<button onClick={()=>run(view,target,query,offset-30)}>Назад</button>}
 {rows.length===30&&<button onClick={()=>run(view,target,query,offset+30)}>Далее</button>}
 </fieldset></section></main>
}
