export type LegalDocument={slug:string;revision:number;title:string;body:string;published:boolean;created_at:string};
export type LegalBundle={items:LegalDocument[];active:boolean};
const base=process.env.NEXT_PUBLIC_API_BASE_URL??'';
export async function loadLegal():Promise<LegalBundle>{
 const r=await fetch(base+'/api/v1/legal',{credentials:'include',cache:'no-store'});
 if(!r.ok)throw new Error('Не удалось загрузить документы. Обновите страницу.');
 return r.json();
}
export async function prepareLegal(b:LegalBundle){
 if(!b.active)return;
 const r=await fetch(base+'/api/v1/legal/prepare',{method:'POST',credentials:'include',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({terms:true,consent:true,versions:Object.fromEntries(b.items.map(d=>[d.slug,d.revision]))})});
 if(!r.ok){const data=await r.json().catch(()=>null);throw new Error(data?.error?.message??'Не удалось подтвердить условия');}
}
