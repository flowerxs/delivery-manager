import test from 'node:test';import assert from 'node:assert/strict';import ts from 'typescript';import {readFile} from 'node:fs/promises';
import * as address from '../utils/delysoft-address.ts';
const traceMod={};new Function('require','exports',ts.transpileModule(await readFile('utils/address-attempt-trace.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(()=>address,traceMod);
const code=ts.transpileModule(await readFile('utils/delysoft-location-queue.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const mod={};new Function('require','exports',code)(name=>name.includes('address-attempt-trace')?traceMod:address,mod);const {processDelysoftLocations}=mod;
function setup({size=9,markError=false,saveError=false,lookupError=false,unmatchableFirst=false,exhausted=false}={}){
 const rows=Array.from({length:size},(_,i)=>({source_id:i+1,attempted:null,located:false,orders:{id:'o'+i,delysoft_order_number:i+1,delivery_address:i===0&&unmatchableFirst?'Sin dirección':'Test Street '+(100+i),status:'preparing'}}));
 const saved=[],calls=[],filters=[],traces=[];
 const db={from(){return {select(){let due=false,limit=100,conditions=[];const q={eq(k,v){conditions.push([k,v]);return q},is(k,v){conditions.push([k,v]);return q},in(k,v){conditions.push([k,v]);return q},or(value,options){if(!options)due=true;filters.push([value,options]);return q},order(){return q},limit(n){limit=n;return q},then(resolve,reject){
  const eligible=rows.filter(row=>!row.located&&(!due||!row.attempted)&&(!conditions.some(([key,value])=>key==="delysoft_location_retry_allowed"&&value===true)||!exhausted));
  assert.ok(conditions.some(([k,v])=>k==='disposition'&&v==='imported'));assert.ok(conditions.some(([k,v])=>k==='orders.status'&&v.includes('ready')&&!v.includes('assigned')));
  return Promise.resolve({data:eligible.slice(0,limit),count:eligible.length,error:null}).then(resolve,reject);
 }};return q;}}},rpc:async(name,args)=>{
  if(name==='claim_delysoft_location_attempts'){if(markError)return {error:{code:'denied'}};const claimed=rows.filter(r=>args.p_source_ids.includes(r.source_id)&&!r.attempted);claimed.forEach(r=>r.attempted=Date.now());return {data:claimed.map(r=>({source_id:r.source_id,attempt_id:'attempt-'+r.source_id,order_id:r.orders.id,order_number:r.orders.delysoft_order_number,input_address:r.orders.delivery_address,order_status:r.orders.status})),error:null};}
  if(name==='record_delivery_address_attempt'){traces.push(args);return {error:null};}
  assert.equal(name,'locate_delysoft_order');if(saveError)return {error:{code:'changed'}};
  rows.find(r=>r.orders.id===args.p_order_id).located=true;saved.push(args);return {error:null};
 }};
 const call=async(name,args)=>{calls.push(name);if(lookupError)throw new Error('network');return name==='buscar_direccion_envios'?{sesion_id:'s',busqueda_id:'b',sugerencias:[{placeId:'p',label:args.direccion}]}:{direccion:{latitude:-34.91,longitude:-56.16,label:undefined,approximate:false,quoteable:true,zone:{id:'z',name:'Zone',fee:95}}};};
 return {db,call,rows,saved,calls,filters,traces};
}
test('an initial backlog drains beyond the first three without new source versions or source API calls',async()=>{
 const x=setup();for(let i=0;i<3;i++){const result=await processDelysoftLocations(x.db,x.call);assert.equal(result.located,3);assert.equal(result.pending,6-i*3);assert.equal(result.hasMore,i<2);}
 assert.equal(x.saved.length,9);assert.ok(x.calls.every(name=>['buscar_direccion_envios','cotizar_direccion_envios'].includes(name)));
 assert.ok(x.filters.some(([value,options])=>!options&&value.includes('location_attempted_at.lt.')),'failed addresses have a cooldown');
});
test('one unresolved address or a lookup failure cannot block later orders',async()=>{
 const x=setup({size:7,unmatchableFirst:true});const first=await processDelysoftLocations(x.db,x.call);assert.equal(first.located,2);assert.equal(first.hasMore,true);
 await processDelysoftLocations(x.db,x.call);const last=await processDelysoftLocations(x.db,x.call);assert.equal(last.located,1);assert.equal(last.pending,1);assert.equal(last.hasMore,false);
 const failed=setup({size:2,lookupError:true});const result=await processDelysoftLocations(failed.db,failed.call);assert.equal(result.failed,2);assert.equal(result.located,0);assert.equal(result.pending,2);assert.equal(result.hasMore,false);
});
test('no success is reported if a changed/closed order rejects the write, and a failed attempt marker stops external lookups',async()=>{
 const x=setup({size:1,saveError:true});const result=await processDelysoftLocations(x.db,x.call);assert.equal(result.located,0);assert.equal(result.pending,1);assert.equal(result.failed,1);
 const failed=setup({markError:true});await assert.rejects(processDelysoftLocations(failed.db,failed.call),/registrar/);assert.equal(failed.calls.length,0);
});

test('two racing screens share one database claim: only one searches and quotes the order',async()=>{
 const x=setup({size:1});const results=await Promise.all([processDelysoftLocations(x.db,x.call),processDelysoftLocations(x.db,x.call)]);assert.equal(results.reduce((n,r)=>n+r.located,0),1);assert.equal(x.calls.filter(n=>n==='buscar_direccion_envios').length,1);assert.equal(x.calls.filter(n=>n==='cotizar_direccion_envios').length,1);assert.equal(x.traces.length,1);assert.equal(x.traces[0].p_outcome,'located');assert.equal(x.traces[0].p_trace.searches.length,1);assert.equal(x.traces[0].p_trace.quotes.length,1);
});
test('lookup, matching and save failures remain distinguishable in the recorded steps',async()=>{
 for(const [options,outcome]of [[{size:1,lookupError:true},'provider_error'],[{size:1,unmatchableFirst:true},'no_match'],[{size:1,saveError:true},'save_rejected']]){const x=setup(options);await processDelysoftLocations(x.db,x.call);assert.equal(x.traces[0].p_outcome,outcome);if(outcome==='provider_error')assert.equal(x.traces[0].p_trace.searches[0].error,'network');if(outcome==='no_match')assert.equal(x.traces[0].p_trace.searches.length,0);}
});

test('exhausted addresses stay pending but do not trigger lookups or more automatic batches',async()=>{const x=setup({size:2,exhausted:true});const result=await processDelysoftLocations(x.db,x.call,x.resolve);assert.equal(result.located,0);assert.equal(result.pending,2);assert.equal(result.hasMore,false);assert.deepEqual(result.unresolvedNumbers,[1,2]);});
