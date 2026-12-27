import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import ts from 'typescript';
const code=ts.transpileModule(await readFile('app/api/delysoft/cashbox/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const eventId='00000000-0000-4000-8000-000000000001',activityToken='a'.repeat(32);
async function invoke({role='operations',user=true,body={eventId,activityToken},missing=false,unknown=false,changed=false,rpcError=false,sandbox=false}={}){
 const calls=[],writes=[],tokens=[];const box={state:'cerrada',turn:null},cashbox={available:true,eventId,eventStatus:'pending'};
 const db={auth:{getClaims:async()=>({data:{claims:{sub:user?'staff':undefined}}})},from(){return {select(){return {eq(){return {maybeSingle:async()=>({data:{role},error:null})}}}}}},rpc:async(name,args)=>{writes.push({name,args});return {data:{available:true,eventStatus:null,changed:true},error:rpcError?{message:'Los pedidos cambiaron.'}:null};}};
 const mod={};new Function('require','exports',code)(name=>name.endsWith('supabase/server')?{createClient:async token=>{tokens.push(token);return db;}}:name.endsWith('supabase/jwks')?{SUPABASE_JWKS:{}}:name.endsWith('misushi-mcp')?{callMisushiTool:async()=>{throw Error('The source is stubbed');}}:name.endsWith('delysoft-live')?{readDelysoftLive:async(...args)=>{calls.push({read:args.slice(1)});return {version:'b'.repeat(64),cashbox:unknown?{state:'sin_datos',turn:null}:box};}}:name.endsWith('delysoft-cashbox-server')?{loadCashboxState:async()=>missing?null:{revision:7,source_version:'a'.repeat(64)},observeCashbox:async(_db,source,version,row)=>{calls.push({source,version,revision:row.revision});return changed?{...cashbox,eventId:null}:cashbox;}}:{},mod);
 const before=[process.env.NODE_ENV,process.env.NEXT_PUBLIC_LOCAL_SANDBOX];process.env.NODE_ENV=sandbox?'development':'production';process.env.NEXT_PUBLIC_LOCAL_SANDBOX=sandbox?'1':'0';
 try{const response=await mod.POST(new Request('https://example.test/api/delysoft/cashbox',{method:'POST',headers:{Authorization:'Bearer staff-token','Content-Type':'application/json'},body:JSON.stringify(body)}));return {status:response.status,result:await response.json(),calls,writes,tokens};}
 finally{for(const [i,key]of ['NODE_ENV','NEXT_PUBLIC_LOCAL_SANDBOX'].entries()){if(before[i]===undefined)delete process.env[key];else process.env[key]=before[i];}}
}
test('only staff with an explicit event and preview token can confirm',async()=>{
 for(const options of [{user:false},{role:'courier'},{role:'supervisor'},{body:{}},{body:{eventId,activityToken:'bad'}}]){const r=await invoke(options);assert.ok([400,401,403].includes(r.status));assert.equal(r.writes.length,0);assert.equal(r.calls.length,0);}
});
test('the source box is re-read and browser-supplied state or turn is ignored',async()=>{
 const r=await invoke({body:{eventId,activityToken,state:'abierta',turn:'mediodia',p_confirm_pending:true}});assert.equal(r.status,200);assert.deepEqual(r.tokens,['staff-token']);assert.deepEqual(r.calls[1].source,{state:'cerrada',turn:null});assert.deepEqual(r.writes,[{name:'confirm_delysoft_cashbox',args:{p_event_id:eventId,p_activity_token:activityToken}}]);
});
test('missing migration, unknown box, changed event and changed activity never report successful closure',async()=>{
 for(const options of [{missing:true},{unknown:true},{changed:true},{rpcError:true}]){const r=await invoke(options);assert.ok([409,503].includes(r.status));assert.ok(r.result.error);if(!options.rpcError)assert.equal(r.writes.length,0);}
});
test('sandbox cannot close the real cashbox even when invoked directly',async()=>{const r=await invoke({sandbox:true});assert.equal(r.status,409);assert.equal(r.result.sandbox,true);assert.equal(r.writes.length+r.calls.length,0);});
