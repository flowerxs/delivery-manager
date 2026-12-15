import * as assignmentStatus from "../utils/delysoft-assignment-status.ts";
import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import ts from 'typescript';
const code=ts.transpileModule(await readFile('app/api/delysoft/pos/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function invoke({user=true,role='operations',sandbox=false}={}){
 let writes=0;const tokens=[];const db={auth:{getClaims:async()=>({data:{claims:{sub:user?'staff':undefined}}})},from(){return {select(){const q={eq(){return q},order(){return q},limit:async()=>({data:[],error:null}),maybeSingle:async()=>({data:{role},error:null}),in:async()=>({data:[],error:null})};return q;}}}};
 const mod={};new Function('require','exports',code)(name=>name.endsWith('delysoft-assignment-status')?assignmentStatus:name.includes('supabase/server')?{createClient:async t=>{tokens.push(t);return db;}}:name.includes('jwks')?{SUPABASE_JWKS:{}}:name.endsWith('delysoft-pos')?{deliverDelysoftPos:async()=>{writes++;}}:{},mod);
 const previous=[process.env.NODE_ENV,process.env.NEXT_PUBLIC_LOCAL_SANDBOX];process.env.NODE_ENV=sandbox?'development':'production';process.env.NEXT_PUBLIC_LOCAL_SANDBOX=sandbox?'1':'0';
 try{const response=await mod.POST(new Request('https://example.test/api/delysoft/pos',{method:'POST',headers:{Authorization:'Bearer scoped'},body:JSON.stringify({cadete_id:999,pedidos:[999]})}));return {status:response.status,data:await response.json(),writes,tokens};}
 finally{for(const [i,key] of ['NODE_ENV','NEXT_PUBLIC_LOCAL_SANDBOX'].entries()){if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];}}
}
test('only staff can run the committed queue, never browser-supplied assignments',async()=>{
 for(const opts of [{user:false},{role:'courier'}]){const x=await invoke(opts);assert.ok([401,403].includes(x.status));assert.equal(x.writes,0);}
 const x=await invoke();assert.equal(x.status,200);assert.equal(x.writes,1);assert.deepEqual(x.tokens,['scoped']);
});
test('local sandbox cannot send real POS assignments even if its endpoint is invoked directly',async()=>{
 const x=await invoke({sandbox:true});assert.equal(x.status,200);assert.equal(x.data.sandbox,true);assert.equal(x.writes,0);
});
