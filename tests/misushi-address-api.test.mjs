import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import {createHash} from "node:crypto";
import { delysoftAddressContext, withDelysoftAddressContext, cleanProviderAddressLabel, delysoftAddressParts, locateDelysoftAddress, sameDelysoftDoor } from "../utils/delysoft-address.ts";

const memory={};new Function("require","exports",ts.transpileModule(await readFile('utils/delysoft-address-memory.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(name=>name==='node:crypto'?{createHash}:{delysoftAddressContext,withDelysoftAddressContext,delysoftAddressParts,locateDelysoftAddress,sameDelysoftDoor},memory);
const compileSupport=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const catalogue=JSON.parse(await readFile('data/montevideo-streets.json','utf8'));
const catalogueModule={};new Function('require','exports',compileSupport(await readFile('utils/street-catalog-experiment.ts','utf8')))(()=>({delysoftAddressParts}),catalogueModule);
const addressSupport={};new Function('require','exports',compileSupport(await readFile('utils/delysoft-address-support.ts','utf8')))(name=>name.endsWith('delysoft-address')?{delysoftAddressContext,withDelysoftAddressContext,cleanProviderAddressLabel,delysoftAddressParts,sameDelysoftDoor}:name.includes('street-catalog-experiment')?catalogueModule:name.includes('montevideo-streets')?{default:catalogue}:{lookupIdeAddress:async()=>[]},addressSupport);
const orderId='00000000-0000-0000-0000-000000000002';
const code=ts.transpileModule(await readFile(new URL('../app/api/misushi-address/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function api({authorized=true,covered=true,quoteUnavailable=false,role="operations",orderStatus="ready",orderAddress="Gabriel Pereira 3121 /805",saveFailure=false}={}){
  const calls=[],writes=[];const exports={};
  const db={auth:{getClaims:async()=>({data:authorized?{claims:{sub:"staff"}}:null})},from(table){return {select(){const q={eq(){return q},maybeSingle:async()=>({data:table==="profiles"?{role}:table==="orders"?{id:orderId,delivery_address:orderAddress,status:orderStatus,fulfillment_type:"delivery",deleted_at:null}:null,error:null})};return q;}}},rpc:async(name,args)=>{writes.push({name,args});return {error:saveFailure?{code:"changed"}:null};}};
  new Function("require","exports",code)((path)=>{
    if(path.endsWith("supabase/server"))return {createClient:async()=>db};
    if(path.endsWith("supabase/jwks"))return {SUPABASE_JWKS:{}};
    if(path.endsWith("delysoft-address-memory"))return memory;
    if(path.endsWith("delysoft-address-support"))return addressSupport;
    if(path.endsWith("delysoft-address"))return {delysoftAddressContext,withDelysoftAddressContext,delysoftAddressParts,locateDelysoftAddress,sameDelysoftDoor};
    if(path.endsWith("misushi-mcp"))return {callMisushiTool:async(name,args)=>{calls.push({name,args});if (quoteUnavailable && name==="cotizar_direccion_envios") throw new Error("Proveedor no disponible");return name==="buscar_direccion_envios"?{sesion_id:"s",busqueda_id:"b",sugerencias:[{placeId:"p",label:"Gabriel Pereira 3121"}]}:{direccion:{label:"Gabriel Pereira 3121",latitude:-34.91,longitude:-56.16,approximate:false,quoteable:covered,zone:covered?{id:"z",name:"Zona",fee:95}:null}};}};
    throw Error(path);
  },exports);
  return {calls,writes,post:(body)=>exports.POST(new Request('https://app.invalid/api/misushi-address',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}))};
}
test("automatic API resolution preserves apartment text and returns official coverage",async()=>{
  const a=api();const r=await a.post({action:"resolve",query:"Gabriel Pereira 3121 apt102"});
  assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");
  const data=await r.json();assert.equal(data.resolved,true);assert.equal(data.address,"Gabriel Pereira 3121 apt102");assert.equal(data.zone.fee,95);
  assert.equal(a.calls[0].args.direccion.toLowerCase(),"gabriel pereira 3121, montevideo");
});
test("outside coverage returns manual suggestions without running the same search twice",async()=>{
  const a=api({covered:false});const r=await a.post({action:"resolve",query:"Gabriel Pereira 3121"});const data=await r.json();
  assert.equal(data.resolved,false);assert.equal(data.suggestions.length,1);const searches=a.calls.filter(c=>c.name==="buscar_direccion_envios");assert.ok(searches.length>=1&&searches.length<=3);assert.equal(new Set(searches.map(c=>c.args.direccion.toLowerCase())).size,searches.length);
});
test("authentication and query limits apply to automatic resolution",async()=>{
  const a=api({authorized:false});assert.equal((await a.post({action:"resolve",query:"Gabriel Pereira 3121"})).status,401);assert.equal(a.calls.length,0);
  const b=api();assert.equal((await b.post({action:"resolve",query:"a"})).status,400);assert.equal(b.calls.length,0);
});

test("manual verification rejects another door, a BIS mismatch, or another street", async () => {
  const a = api();
  const quote = { action: "quote", sessionId: "s", searchId: "b", placeId: "p" };
  for (const expectedQuery of ["Gabriel Pereira 3122", "Gabriel Pereira 3121 bis", "Gabriel Otero 3121"]) {
    assert.equal((await a.post({ ...quote, expectedQuery })).status, 422);
  }
  assert.equal((await a.post({ ...quote, expectedQuery: "Gabriel Pereira 3121 apt102" })).status, 200);
  assert.equal((await a.post({ ...quote, expectedQuery: 3121 })).status, 400);
});

test("an unavailable quote explains that coverage and fee could not be confirmed", async () => {
  const a = api({ quoteUnavailable: true });
  const response = await a.post({ action: "quote", sessionId: "s", searchId: "b", placeId: "p" });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /cobertura y la tarifa/);
});

test("manual selection saves once and learns a verified same-door correction, retaining original apartment text",async()=>{
 const original="Gabriel Pereyra 3121 apt. 805";const a=api({orderAddress:original});
 const response=await a.post({action:"quote",orderId,expectedAddress:original,expectedQuery:"Gabriel Pereira 3121",sessionId:"s",searchId:"b",placeId:"p"});
 assert.equal(response.status,200);assert.equal((await response.json()).saved,true);assert.equal(a.writes.length,1);assert.equal(a.writes[0].name,"locate_delysoft_order_with_memory");assert.equal(a.writes[0].args.p_expected_address,original);assert.ok(a.writes[0].args.p_memory_key);assert.equal(a.writes[0].args.p_canonical_query,"Gabriel Pereira 3121, Montevideo");
});
test("a manual door correction is not learned as an equivalent address and resolve remains read-only",async()=>{
 const a=api({orderAddress:"Gabriel Pereira 3122 /805"});const response=await a.post({action:"quote",orderId,expectedAddress:"Gabriel Pereira 3122 /805",expectedQuery:"Gabriel Pereira 3121",sessionId:"s",searchId:"b",placeId:"p"});assert.equal(response.status,200);assert.equal(a.writes[0].args.p_memory_key,null);
 const lookup=api();const resolved=await lookup.post({action:"resolve",orderId,expectedAddress:"Gabriel Pereira 3121 /805",query:"Gabriel Pereira 3121 /805"});assert.equal(resolved.status,200);assert.equal(lookup.writes.length,0);
});
test("couriers, a changed ticket or an already assigned order cannot persist corrections",async()=>{
 const body={action:"quote",orderId,expectedAddress:"Gabriel Pereira 3121 /805",expectedQuery:"Gabriel Pereira 3121",sessionId:"s",searchId:"b",placeId:"p"};
 for(const options of [{role:"courier"},{orderStatus:"assigned"},{orderAddress:"Changed 123"}]){const a=api(options);const result=await a.post(body);assert.ok([403,409].includes(result.status));assert.equal(a.calls.length,0);assert.equal(a.writes.length,0);}
 const uncovered=api({covered:false});const outside=await uncovered.post(body);assert.equal(outside.status,422);assert.equal(uncovered.writes.length,0);
 const failure=api({saveFailure:true});const result=await failure.post(body);assert.equal(result.status,502);assert.notEqual((await result.json()).saved,true);
});

test("the personal supervision account cannot call operational address lookups or writes",async()=>{
 const a=api({role:"supervisor"});for(const action of ["resolve","search","quote"]){const result=await a.post({action,query:"Gabriel Pereira 3121",sessionId:"s",searchId:"b",placeId:"p"});assert.equal(result.status,403);}assert.equal(a.calls.length,0);assert.equal(a.writes.length,0);
});

test("a coverage outage preserves the address suggestions without saving a quote", async () => {
  const a = api({ quoteUnavailable: true });
  const response = await a.post({ action: "resolve", query: "Gabriel Pereira 3121" });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.resolved, false);
  assert.equal(result.quoteUnavailable, true);
  assert.equal(result.suggestions[0].label, "Gabriel Pereira 3121");
  assert.equal(a.writes.length, 0);
});

test("manual verification cannot remove bis from the recorded door", async () => {
  const original = "Gabriel Pereira 3121 bis /805";
  const a = api({ orderAddress: original });
  const response = await a.post({ action: "quote", orderId, expectedAddress: original, expectedQuery: "Gabriel Pereira 3121", sessionId: "s", searchId: "b", placeId: "p" });
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /Conservá el número bis/);
  assert.equal(a.calls.length, 0);
  assert.equal(a.writes.length, 0);
});
