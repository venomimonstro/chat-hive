'use client';
import {useEffect,useState} from 'react';
import {useParams} from 'next/navigation';
import {loadLegal,LegalDocument} from '../../../lib/legal';
export default function LegalPage(){
 const {slug}=useParams<{slug:string}>();const [doc,setDoc]=useState<LegalDocument>();const [error,setError]=useState('');
 useEffect(()=>{let live=true;loadLegal().then(b=>{if(!live)return;const d=b.items.find(d=>d.slug===slug);if(d)setDoc(d);else setError('Документ не найден')}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[slug]);
 return <main className="legalPage"><nav><a href="/login">← Ко входу</a><a href="/">В AIOSAY</a></nav>{error?<p role="alert">{error}</p>:!doc?<p>Загрузка…</p>:<><h1>{doc.title}</h1><p>Редакция №{doc.revision} · {new Date(doc.created_at).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'})}</p>{!doc.published&&<p role="status" className="legalDraft">Проект документа. Оператор ещё не заполнил реквизиты и не опубликовал эту редакцию.</p>}<article>{doc.body.split('\n\n').map((s,i)=><p key={i}>{s}</p>)}</article></>}</main>;
}
