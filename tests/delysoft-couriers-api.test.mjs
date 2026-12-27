import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import ts from 'typescript';import {isDelysoftCourier} from '../utils/delysoft-assignment-target.ts';
const code=ts.transpileModule(await readFile('app/api/delysoft/cadetes/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
async function invoke({user=true,role='operations',fail=false}={}){
 let calls=0;const db={auth:{getClaims:async()=>({data:{claims:{sub:user?'staff':undefined}}})},from(){return {select(){return {eq(){return {maybeSingle:async()=>({data:{role}})}}}}}}};
 const mod={};new Function('require','exports',code)(name=>name.includes('supabase/server')?{createClient:async()=>db}:name.includes('jwks')?{SUPABASE_JWKS:{}}:name.includes('assignment-target')?{isDelysoftCourier}:{callMisushiTool:async(name,args)=>{calls++;assert.equal(name,'listar_cadetes_delysoft');assert.deepEqual(args,{local:'MISUSHI_MVD'});if(fail)throw new Error('unavailable');return {local:'MISUSHI_MVD',cadetes:[{id:1,nombre:'Cadete Prueba'},{id:2,nombre:'QR'},{id:3,nombre:'POS1'},{id:4,nombre:'PLOCAL'}]};}},mod);
 const response=await mod.GET(new Request('https://example.test/api/delysoft/cadetes'));return {status:response.status,data:await response.json(),calls};
}
test('the courier directory is staff-only and exposes only people, using the read-only tool',async()=>{
 for(const options of [{user:false},{role:'courier'}]){const x=await invoke(options);assert.ok([401,403].includes(x.status));assert.equal(x.calls,0);}
 const x=await invoke();assert.equal(x.status,200);assert.deepEqual(x.data.cadetes,[{id:1,nombre:'Cadete Prueba'}]);
 const failed=await invoke({fail:true});assert.equal(failed.status,503);
});
