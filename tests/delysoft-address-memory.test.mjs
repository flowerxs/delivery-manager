import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import ts from 'typescript';import {createHash} from 'node:crypto';import * as address from '../utils/delysoft-address.ts';
const mod={};new Function('require','exports',ts.transpileModule(await readFile('utils/delysoft-address-memory.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(name=>name==='node:crypto'?{createHash}:address,mod);
const {addressMemoryKey,addressMemoryRecord,resolveRememberedDelysoftAddress,saveVerifiedDelysoftAddress}=mod;
const original='Calle Escrita Mal 123 /805';const canonical='Calle Correcta 123, Montevideo';
function provider(){let price=95;const searches=[];return {searches,setPrice:value=>{price=value},call:async(name,args)=>{if(name==='buscar_direccion_envios'){searches.push(args.direccion);return {sesion_id:'s',busqueda_id:'b',sugerencias:[{placeId:'p',label:canonical}]};}return {direccion:{label:canonical,latitude:-34.91,longitude:-56.16,approximate:false,quoteable:true,zone:{id:'z',name:'Zone',fee:price}}};}};}
function database(row,error=null){return {from(){return {select(){return {eq(){return {maybeSingle:async()=>({data:row,error})}}}}}}};}
test('memory is specific to street, door and BIS, and ignores apartment/client details',()=>{
 assert.equal(addressMemoryKey(original),addressMemoryKey('calle escrita mal 123 apt. 302'));
 for(const other of ['Calle Escrita Mal 124','Calle Escrita Mal 123 bis','Rambla Escrita Mal 123'])assert.notEqual(addressMemoryKey(original),addressMemoryKey(other));
 assert.equal(addressMemoryKey('Calle Escrita Mal s/n'),null);
 assert.equal(addressMemoryRecord(original,'Calle Correcta 124'),null);assert.equal(addressMemoryRecord('Calle Escrita Mal 123 bis','Calle Correcta 123'),null);
 assert.equal(addressMemoryRecord(original,canonical).door,'123');
});
test('a verified correction reuses the canonical search and always gets a fresh current quote',async()=>{
 const p=provider(),db=database({canonical_query:canonical,door:'123',conflicted:false});
 const first=await resolveRememberedDelysoftAddress(db,original,p.call);assert.equal(first.memoryUsed,true);assert.equal(first.point.zone.fee,95);assert.equal(first.canonicalQuery,canonical);
 p.setPrice(120);const next=await resolveRememberedDelysoftAddress(db,'Calle Escrita Mal 123 apt. 999',p.call);assert.equal(next.point.zone.fee,120);assert.deepEqual(p.searches,[canonical,canonical]);
});
test('conflicts, missing migration and another door never apply a remembered correction',async()=>{
 for(const [row,error] of [[{canonical_query:canonical,door:'123',conflicted:true},null],[null,{code:'42P01'}],[{canonical_query:'Calle Correcta 124, Montevideo',door:'123'},null]]){
  const p=provider();const result=await resolveRememberedDelysoftAddress(database(row,error),original,p.call);assert.equal(result.point,null);assert.equal(p.searches[0],'Calle Escrita Mal 123, Montevideo');
 }
});
test('manual save learns only a same-door correction and sends original apartment text to the guarded RPC',async()=>{
 const writes=[];const db={rpc:async(name,args)=>{writes.push({name,args});return {error:null};}};const point={latitude:-34.91,longitude:-56.16,zone:{id:'z',name:'Zone',fee:95}};
 await saveVerifiedDelysoftAddress(db,'order',original,point,canonical);assert.equal(writes[0].name,'locate_delysoft_order_with_memory');assert.equal(writes[0].args.p_expected_address,original);assert.equal(writes[0].args.p_memory_key,addressMemoryKey(original));
 await saveVerifiedDelysoftAddress(db,'order',original,point,'Calle Correcta 124');assert.equal(writes[1].args.p_memory_key,null);
});

test('memory canonical and original attempts do not repeat an identical failed provider search',async()=>{
 const searches=[];const call=async(name,args)=>{searches.push({name,args});return {sesion_id:'s',busqueda_id:'b',sugerencias:[]};};
 const text='Gabriel Pereira 3121 /2';await resolveRememberedDelysoftAddress(database({canonical_query:'Gabriel Pereira 3121, Montevideo',door:'3121',conflicted:false}),text,call);
 assert.equal(searches.length,1);
});

test('municipality-specific memory stays separate and a remembered street retains ticket crossing context',async()=>{
 assert.notEqual(addressMemoryKey('Calle Escrita Mal 123, Municipio CH'),addressMemoryKey('Calle Escrita Mal 123, Municipio A'));
 const queries=[];const point={latitude:-34.91,longitude:-56.16,zone:{id:'z',name:'Zone',fee:95}};
 const result=await resolveRememberedDelysoftAddress(database({canonical_query:canonical,door:'123',conflicted:false}),'Calle Escrita Mal 123 /805, esq. Libertad, Municipio CH',async()=>null,async(query)=>{queries.push(query);return point;});
 assert.equal(result.point,point);assert.match(queries[0],/Calle Correcta 123, esquina Libertad, Municipio CH, Montevideo$/);
});
