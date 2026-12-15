import test from 'node:test';import assert from 'node:assert/strict';
import ts from 'typescript';import {readFile} from 'node:fs/promises';import {isDelysoftPickup} from '../utils/delysoft-demo.ts';import {resolveDelysoftDestination} from '../utils/delysoft-assignment-target.ts';
const mod={};new Function('require','exports',ts.transpileModule(await readFile('utils/delysoft-pos.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(()=>({isDelysoftPickup,resolveDelysoftDestination}),mod);const {deliverDelysoftPos}=mod;
function setup({remote='no_encontrada',target=0,payload=null,active=true,revision=2,method='pos',courier=902}={}){
 const job={id:'12345678-1234-4234-8234-123456789012',source_id:12345,source_revision:2,pos_number:2,method,destination_courier_id:courier,created_at:new Date(Date.now()-60000).toISOString(),payload,target_id:payload?901:null,status:'pending'};
 const calls=[],states=[];
 const db={from(){return {select(fields){const q={in(){return q},order(){return q},limit:async()=>({data:[job],error:null}),eq(){return q},single:async()=>({data:{payload:job.payload},error:null})};return q;}}},rpc:async(name,args)=>{
  if(name==='record_delysoft_pos_status'){job.status=args.p_status;states.push(args.p_status);return {error:null};}
  assert.equal(name,'prepare_delysoft_pos_assignment');
  if(!active)return {data:false,error:null};
  if(!job.payload){job.target_id=args.p_target;job.payload={local:'MISUSHI_MVD',solicitud_id:job.id,cadete_id:args.p_target,pedidos:[{pedido_id:job.source_id,revision:args.p_revision,cadete_actual:args.p_current}]};}
  return {data:true,error:null};
 }};
 const snapshot={capturedAt:new Date().toISOString(),orders:[{id:'12345',address:'Test street 123',revision,sourceCourierId:target}]};
 const call=async(name,args)=>{calls.push({name,args:structuredClone(args)});if(name==='listar_cadetes_delysoft')return {local:'MISUSHI_MVD',cadetes:[{id:901,nombre:'POS2'},{id:902,nombre:'Cadete Prueba'},{id:903,nombre:'QR'},{id:904,nombre:'TRANSFERENCIA'},{id:905,nombre:'PLOCAL'}]};if(name==='resultado_asignacion_delysoft')return {estado:remote};return {estado:'encolada'};};
 return {job,calls,states,db,call,read:async()=>snapshot,snapshot};
}
test('a POS number resolves to its actual Delysoft ID and persists one request before sending',async()=>{
 const x=setup();await deliverDelysoftPos(x.db,x.call,x.read);
 const sent=x.calls.find(c=>c.name==='asignar_cadete_delysoft');assert.equal(sent.args.cadete_id,901);assert.equal(sent.args.solicitud_id,x.job.id);assert.equal(sent.args.pedidos[0].pedido_id,12345);assert.equal(x.job.status,'sending');
 const first=structuredClone(sent.args);x.calls.length=0;await deliverDelysoftPos(x.db,x.call,x.read);
 assert.deepEqual(x.calls.find(c=>c.name==='asignar_cadete_delysoft').args,first);
});
test('queued remotely is never reported confirmed and never resubmitted with a new UUID',async()=>{
 const x=setup({remote:'encolada'});await deliverDelysoftPos(x.db,x.call,x.read);assert.equal(x.job.status,'sending');assert.equal(x.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);
});
test('only a fresh PC1 read showing that POS confirms success',async()=>{
 const x=setup({target:901,payload:{saved:true}});await deliverDelysoftPos(x.db,x.call,x.read);assert.equal(x.job.status,'confirmed');assert.equal(x.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);
});
test('stale reads and trips changed before sending never cause remote writes',async()=>{
 const x=setup();x.snapshot.capturedAt=new Date(Date.now()-3600000).toISOString();await assert.rejects(deliverDelysoftPos(x.db,x.call,x.read),/PC1/);assert.equal(x.calls.length,0);
 const y=setup({active:false});await deliverDelysoftPos(y.db,y.call,y.read);assert.equal(y.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);
});

test('all payment methods send the exact intended Delysoft destination, with cash and paid assigned to the person',async()=>{
 for(const [method,id] of [['pos',901],['cash',902],['paid',902],['qr',903],['transfer',904]]){
  const x=setup({method});await deliverDelysoftPos(x.db,x.call,x.read);
  assert.equal(x.calls.find(c=>c.name==='asignar_cadete_delysoft').args.cadete_id,id,method);
 }
});
test('missing or reserved courier links never send cash to a payment category or another person',async()=>{
 for(const courier of [null,999,901,903,904,905]){const x=setup({method:'cash',courier});await deliverDelysoftPos(x.db,x.call,x.read);assert.equal(x.job.status,'error');assert.equal(x.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);}
});

test('a prepared request that never reached Delysoft is not sent after the source becomes a pickup or cancellation',async()=>{
 for(const change of [{cancelled:true},{modality:'retiro'},{notes:'MYS'}]){const x=setup({payload:{saved:true}});Object.assign(x.snapshot.orders[0],change);await deliverDelysoftPos(x.db,x.call,x.read);assert.equal(x.job.status,'error');assert.equal(x.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);}
});

test('an edited source already at the intended destination confirms only through explicit predecessor IDs',async()=>{
 const x=setup({target:901});x.snapshot.orders[0].id='23456';x.snapshot.orders[0].previousSourceIds=['12345'];await deliverDelysoftPos(x.db,x.call,x.read);assert.equal(x.job.status,'confirmed');assert.equal(x.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);
});
test('an edited source with another destination is flagged and never sends the obsolete order ID',async()=>{
 const x=setup({target:902});x.snapshot.orders[0].id='23456';x.snapshot.orders[0].previousSourceIds=['12345'];await deliverDelysoftPos(x.db,x.call,x.read);assert.equal(x.job.status,'error');assert.equal(x.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);
});
test('a reused display number does not establish source identity, and ambiguous predecessors fail closed',async()=>{
 const x=setup({target:901});x.snapshot.orders[0].id='23456';x.snapshot.orders[0].number=96;await deliverDelysoftPos(x.db,x.call,x.read);assert.equal(x.job.status,'pending');
 const y=setup({target:901});y.snapshot.orders=[{...y.snapshot.orders[0],id:'23456',previousSourceIds:['12345']},{...y.snapshot.orders[0],id:'34567',previousSourceIds:['12345']}];await deliverDelysoftPos(y.db,y.call,y.read);assert.equal(y.job.status,'error');assert.equal(y.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);
});
test('a terminal POS conflict becomes an actionable error instead of waiting forever',async()=>{
 const x=setup({remote:'confirmado',target:902,payload:{saved:true}});const call=async(name,args)=>name==='resultado_asignacion_delysoft'?{estado:'confirmado',resultados:[{pedido_id:12345,estado:'cambio_en_pos'}]}:x.call(name,args);await deliverDelysoftPos(x.db,call,x.read);assert.equal(x.job.status,'error');assert.equal(x.calls.some(c=>c.name==='asignar_cadete_delysoft'),false);
});
test('a cancelled edited source and an invalid timestamp can never confirm or dispatch',async()=>{
 const x=setup({target:901,payload:{saved:true}});x.snapshot.orders[0].cancelled=true;await deliverDelysoftPos(x.db,x.call,x.read);assert.equal(x.job.status,'error');
 const y=setup();y.snapshot.capturedAt='invalid';await assert.rejects(deliverDelysoftPos(y.db,y.call,y.read),/PC1/);assert.equal(y.calls.length,0);
});

test('a remote manual correction stops resending and remains an audit record rather than a transport failure',async()=>{
 const x=setup({payload:{saved:true},target:902});const call=async(name,args)=>name==='resultado_asignacion_delysoft'?{estado:'confirmado',resultados:[{pedido_id:12345,estado:'cambio_en_pos'}]}:x.call(name,args);
 await deliverDelysoftPos(x.db,call,x.read);assert.equal(x.job.status,'error');assert.ok(!x.calls.some(c=>c.name==='asignar_cadete_delysoft'));
});
