import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { delysoftAddressParts, locateDelysoftAddress } from "../utils/delysoft-address.ts";

const code=ts.transpileModule(await readFile(new URL('../app/api/misushi-address/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function api({authorized=true,covered=true}={}){
  const calls=[];const exports={};
  new Function("require","exports",code)((path)=>{
    if(path.endsWith("supabase/server"))return {createClient:async()=>({auth:{getClaims:async()=>({data:authorized?{claims:{sub:"staff"}}:null})}})};
    if(path.endsWith("supabase/jwks"))return {SUPABASE_JWKS:{}};
    if(path.endsWith("delysoft-address"))return {delysoftAddressParts,locateDelysoftAddress};
    if(path.endsWith("misushi-mcp"))return {callMisushiTool:async(name,args)=>{calls.push({name,args});return name==="buscar_direccion_envios"?{sesion_id:"s",busqueda_id:"b",sugerencias:[{placeId:"p",label:"Gabriel Pereira 3121"}]}:{direccion:{label:"Gabriel Pereira 3121",latitude:-34.91,longitude:-56.16,approximate:false,quoteable:covered,zone:covered?{id:"z",name:"Zona",fee:95}:null}};}};
    throw Error(path);
  },exports);
  return {calls,post:(body)=>exports.POST(new Request('https://app.invalid/api/misushi-address',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}))};
}
test("automatic API resolution preserves apartment text and returns official coverage",async()=>{
  const a=api();const r=await a.post({action:"resolve",query:"Gabriel Pereira 3121 apt102"});
  assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");
  const data=await r.json();assert.equal(data.resolved,true);assert.equal(data.address,"Gabriel Pereira 3121 apt102");assert.equal(data.zone.fee,95);
  assert.equal(a.calls[0].args.direccion,"Gabriel Pereira 3121, Montevideo");
});
test("outside coverage returns manual suggestions without running the same search twice",async()=>{
  const a=api({covered:false});const r=await a.post({action:"resolve",query:"Gabriel Pereira 3121"});const data=await r.json();
  assert.equal(data.resolved,false);assert.equal(data.suggestions.length,1);assert.equal(a.calls.filter(c=>c.name==="buscar_direccion_envios").length,1);
});
test("authentication and query limits apply to automatic resolution",async()=>{
  const a=api({authorized:false});assert.equal((await a.post({action:"resolve",query:"Gabriel Pereira 3121"})).status,401);assert.equal(a.calls.length,0);
  const b=api();assert.equal((await b.post({action:"resolve",query:"a"})).status,400);assert.equal(b.calls.length,0);
});
