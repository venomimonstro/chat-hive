import {chatTool, type ChatSummary} from './api';

export type Person = {username:string;name:string};

export function conversationPeople(chats:ChatSummary[],acceptedOnly=false):Person[]{
 const rows=new Map<string,Person>();
 for(const c of chats){
  if(c.kind==='direct'&&c.peer_username&&(!acceptedOnly||!c.request_pending)){
   rows.set(c.peer_username,{username:c.peer_username,name:c.peer_display_name||c.peer_username});
  }
 }
 return [...rows.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru'));
}
export function matchesPerson(person:Person,query:string){
 const needle=query.trim().replace(/^@/,'').toLocaleLowerCase().replace(/ё/g,'е');
 return (person.username+' '+person.name).toLocaleLowerCase().replace(/ё/g,'е').includes(needle);
}
export function searchPeople(query:string){
 return chatTool<{items:Person[]}>('contacts/search',{query:query.trim()});
}
export function profileLink(username:string){
 return location.origin+'/u/'+encodeURIComponent(username);
}
export async function shareProfile(username:string){
 const url=profileLink(username);
 if(navigator.share){await navigator.share({title:'AIOSAY · @'+username,url});return 'Ссылка отправлена'}
 await navigator.clipboard.writeText(url);
 return 'Ссылка скопирована';
}
export type ContactPicker={select:(properties:string[],options:{multiple:boolean})=>Promise<{tel?:string[]}[]>};
export function contactPicker(){
 return (navigator as Navigator & {contacts?:ContactPicker}).contacts;
}
export async function pickPhone(){
 const picker=contactPicker();
 if(!picker)throw Error('Этот браузер не поддерживает выбор контактов. Введите номер вручную.');
 const rows=await picker.select(['tel'],{multiple:false});
 return rows.flatMap(c=>c.tel||[])[0]||'';
}
