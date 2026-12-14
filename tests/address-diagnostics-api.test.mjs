import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import ts from 'typescript';
const code=ts.transpileModule(await readFile('app/api/supervision/addresses/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function invoke({user=true,allowed=true,permissionError=false,tableError=false}={}){
 const mod={},reads=[],calls=[];const row={id:'attempt',input_address:'Test Street 123 /102',trace:{parsedQuery:'Test Street 123, Montevideo',searches:[],quotes:[]}};
 const db={auth:{getClaims:async()=>({data:{claims:{sub:user?'owner':undefined}}})},rpc:async name=>{calls.push(name);assert.equal(name,'can_view_supervision');return {data:allowed,error:permissionError?{code:'error'}:null};},from(table){reads.push(table);return {select(fields){assert.equal(table,'delivery_address_attempts');assert.equal(fields.includes('claimed_by'),false);return {order(){return {limit:async count=>{assert.equal(count,30);return {data:[row],error:tableError?{code:'42P01'}:null};}}}};}}}};
 new Function('require','exports',code)(name=>name.includes('supabase/server')?{createClient:async()=>db}:{SUPABASE_JWKS:{}},mod);const r=await mod.GET(new Request('https://example.test/api/supervision/addresses',{headers:{Authorization:'Bearer personal'}}));return {status:r.status,body:await r.json(),headers:r.headers,reads,calls};
}
test('address diagnostics are a personal read-only endpoint and never call search, import or write RPCs',async()=>{
 const valid=await invoke();assert.equal(valid.status,200);assert.equal(valid.headers.get('cache-control'),'private, no-store');assert.equal(valid.body.attempts.length,1);assert.deepEqual(valid.calls,['can_view_supervision']);
 for(const options of [{user:false},{allowed:false},{permissionError:true}]){const denied=await invoke(options);assert.ok([401,403,503].includes(denied.status));assert.equal(denied.reads.length,0);}
 const missing=await invoke({tableError:true});assert.equal(missing.status,503);assert.match(missing.body.error,/activar/);
});
