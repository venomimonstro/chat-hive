// Deterministic client regression: real API module, mocked HTTP transport.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ts=require('../../web/node_modules/typescript');
const source=ts.transpileModule(fs.readFileSync('web/lib/api.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function client({outage=false,expireFirst=false}={}){
 let refreshes=0,calls=0;
 const context={exports:{},process:{env:{}},Headers,Response,AbortSignal,FormData,console,URLSearchParams,setTimeout,clearTimeout,
 fetch:async(url,init)=>{
  if(url.endsWith('/auth/refresh')){
   refreshes++;
   await new Promise(r=>setTimeout(r,10));
   return Response.json(outage?{error:'outage'}:{access_token:'restored',user_id:'owner'},{status:outage?503:200});
  }
  calls++;
  if(expireFirst&&calls===1)return Response.json({error:'stale'},{status:401});
  assert.equal(init.headers.get('Authorization'),'Bearer restored','protected request sent before cookie restoration');
  return Response.json({user_id:'owner',session_id:'s1'});
 }};
 vm.runInNewContext(source,context);
 return {api:context.exports,counts:()=>({refreshes,calls})};
}
(async()=>{
 const tab=client();
 const results=await Promise.all([tab.api.getCurrentSession(),tab.api.request('/api/v1/chats'),tab.api.request('/api/v1/me/profile')]);
 assert.equal(results[0].user_id,'owner');
 assert.deepEqual(tab.counts(),{refreshes:1,calls:3});
 const reopened=client();
 assert.equal((await reopened.api.getCurrentSession()).user_id,'owner');
 assert.equal(reopened.counts().refreshes,1);
 const stale=client({expireFirst:true});
 assert.equal((await stale.api.getCurrentSession()).user_id,'owner');
 assert.deepEqual(stale.counts(),{refreshes:2,calls:2});
 const failed=client({outage:true});
 await assert.rejects(failed.api.getCurrentSession(),/временно недоступен/);
 assert.equal(failed.counts().calls,0);
 console.log('PASS: concurrent cold start, reopened tab, stale restored access token, transient outage');
})().catch(e=>{console.error(e);process.exit(1)});
