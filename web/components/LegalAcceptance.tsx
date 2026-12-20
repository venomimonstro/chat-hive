'use client';
import type {LegalBundle} from '../lib/legal';
export function LegalAcceptance({bundle,terms,consent,onTerms,onConsent,error}:{bundle?:LegalBundle;terms:boolean;consent:boolean;onTerms:(v:boolean)=>void;onConsent:(v:boolean)=>void;error:string}){
 return <section className="legalAcceptance" aria-label="Документы и согласия">
 <label><input type="checkbox" checked={terms} onChange={e=>onTerms(e.target.checked)}/><span>Принимаю <a href="/legal/offer" target="_blank" rel="noopener">публичную оферту</a> и <a href="/legal/terms" target="_blank" rel="noopener">пользовательское соглашение</a>.</span></label>
 <p><a href="/legal/privacy" target="_blank" rel="noopener">Политика обработки персональных данных</a></p>
 {bundle?.active&&<label><input type="checkbox" checked={consent} onChange={e=>onConsent(e.target.checked)}/><span>Даю отдельное <a href="/legal/consent" target="_blank" rel="noopener">согласие на обработку персональных данных</a> для регистрации и входа.</span></label>}
 {!bundle&&!error&&<small role="status">Загружаем документы…</small>}
 {bundle&&!bundle.active&&<small>Документы готовятся к публикации оператором. Сейчас доступны проекты документов.</small>}
 {error&&<p role="alert">{error}</p>}
 </section>;
}
