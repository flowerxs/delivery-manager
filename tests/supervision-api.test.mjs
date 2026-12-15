import * as assignmentStatus from "../utils/delysoft-assignment-status.ts";
import test from 'node:test';import assert from 'node:assert/strict';import ts from 'typescript';import {readFile} from 'node:fs/promises';
const code=ts.transpileModule(await readFile('app/api/supervision/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function invoke({user=true,allowed=true,permissionError=false,readError=false}={}){
 const reads=[],rpcs=[],tokens=[];const mod={};
 const db={auth:{getClaims:async()=>({data:{claims:{sub:user?'personal-owner':undefined}}})},rpc:async(name)=>{rpcs.push(name);assert.equal(name,'can_view_supervision','only the read-only permission function may run');return {data:allowed,error:permissionError?{code:'missing'}:null};},from(table){reads.push(table);return {select(columns){assert.ok(!columns.includes('customer_phone'));if(table==='orders'){assert.ok(columns.includes('ready_at'));assert.ok(columns.includes('dispatch_assigned_at'));}const result={data:table==='delysoft_sync_state'?{enabled:true}:[],error:readError&&table==='orders'?{code:'network'}:null};const q={is(){return q},eq(){return q},order(){return q},in(){return q},gt(){return q},maybeSingle:async()=>result,then(resolve,reject){return Promise.resolve(result).then(resolve,reject);}};return q;}}}};
 new Function('require','exports',code)(name=>name.endsWith('delysoft-assignment-status')?assignmentStatus:name.includes('supabase/server')?{createClient:async token=>{tokens.push(token);return db;}}:{SUPABASE_JWKS:{}},mod);
 const response=await mod.GET(new Request('https://example.test/api/supervision',{headers:{Authorization:'Bearer personal-session'}}));return {status:response.status,headers:response.headers,body:await response.json(),reads,rpcs,tokens};
}
test('only the registered personal owner can read supervision; shared local and anonymous sessions are denied',async()=>{
 for(const options of [{user:false},{allowed:false},{permissionError:true}]){const x=await invoke(options);assert.ok([401,403,503].includes(x.status));assert.equal(x.reads.length,0);}
 const x=await invoke();assert.equal(x.status,200);assert.equal(x.headers.get('cache-control'),'private, no-store');assert.deepEqual(x.rpcs,['can_view_supervision']);assert.deepEqual(x.tokens,['personal-session']);assert.equal(x.reads.length,8);assert.ok(x.body.observedAt);
});
test('a failed table read never produces a partial success response',async()=>{const x=await invoke({readError:true});assert.equal(x.status,503);assert.ok(x.body.error);assert.equal(x.body.orders,undefined);});
