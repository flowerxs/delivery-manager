import test from 'node:test';import assert from 'node:assert/strict';import ts from 'typescript';import {readFile} from 'node:fs/promises';
import {locateDelysoftAddress} from '../utils/delysoft-address.ts';
const code=ts.transpileModule(await readFile('utils/delysoft-location-queue.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const mod={};new Function('require','exports',code)(()=>({locateDelysoftAddress}),mod);const {processDelysoftLocations}=mod;
function setup({size=9,markError=false,saveError=false,lookupError=false,unmatchableFirst=false}={}){
 const rows=Array.from({length:size},(_,i)=>({source_id:i+1,attempted:null,located:false,orders:{id:'o'+i,delysoft_order_number:i+1,delivery_address:i===0&&unmatchableFirst?'Sin dirección':'Test Street '+(100+i),status:'preparing'}}));
 const saved=[],calls=[],filters=[];
 const db={from(){return {select(){let due=false,limit=100,conditions=[];const q={eq(k,v){conditions.push([k,v]);return q},is(k,v){conditions.push([k,v]);return q},in(k,v){conditions.push([k,v]);return q},or(value,options){if(!options)due=true;filters.push([value,options]);return q},order(){return q},limit(n){limit=n;return q},then(resolve,reject){
  const eligible=rows.filter(row=>!row.located&&(!due||!row.attempted));
  assert.ok(conditions.some(([k,v])=>k==='disposition'&&v==='imported'));assert.ok(conditions.some(([k,v])=>k==='orders.status'&&v.includes('ready')&&!v.includes('assigned')));
  return Promise.resolve({data:eligible.slice(0,limit),count:eligible.length,error:null}).then(resolve,reject);
 }};return q;}}},rpc:async(name,args)=>{
  if(name==='mark_delysoft_location_attempts'){if(markError)return {error:{code:'denied'}};rows.filter(r=>args.p_source_ids.includes(r.source_id)).forEach(r=>r.attempted=Date.now());return {error:null};}
  assert.equal(name,'locate_delysoft_order');if(saveError)return {error:{code:'changed'}};
  rows.find(r=>r.orders.id===args.p_order_id).located=true;saved.push(args);return {error:null};
 }};
 const call=async(name,args)=>{calls.push(name);if(lookupError)throw new Error('network');return name==='buscar_direccion_envios'?{sesion_id:'s',busqueda_id:'b',sugerencias:[{placeId:'p',label:args.direccion}]}:{direccion:{latitude:-34.91,longitude:-56.16,label:undefined,approximate:false,quoteable:true,zone:{id:'z',name:'Zone',fee:95}}};};
 return {db,call,rows,saved,calls,filters};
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
