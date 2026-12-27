import test from 'node:test';import assert from 'node:assert/strict';
import {isDelysoftCourier,resolveDelysoftDestination} from '../utils/delysoft-assignment-target.ts';
const targets=[{id:1,nombre:'Persona Uno'},{id:2,nombre:'Persona Dos'},{id:3,nombre:'POS2'},{id:4,nombre:'QR'},{id:5,nombre:'TRANSFERENCIA'},{id:6,nombre:'PLOCAL'}];
test('cash and already paid go to the explicit courier identity, never a similar name or PLOCAL',()=>{
 for(const method of ['cash','paid']){assert.equal(resolveDelysoftDestination({method,destination_courier_id:2},targets).id,2);for(const id of [null,99,3,4,5,6])assert.equal(resolveDelysoftDestination({method,destination_courier_id:id},targets),null);}
});
test('each payment category resolves its exact current Delysoft ID',()=>{
 for(const [method,pos_number,id] of [['pos',2,3],['qr',null,4],['transfer',null,5]])assert.equal(resolveDelysoftDestination({method,pos_number},targets).id,id);
 assert.equal(resolveDelysoftDestination({method:'pos',pos_number:1},targets),null);
 assert.equal(resolveDelysoftDestination({method:'qr'},[...targets,{id:7,nombre:' qr '}]),null,'ambiguous destinations cannot be picked arbitrarily');
});
test('store payment destinations cannot appear as selectable people',()=>{
 for(const nombre of ['POS1','POS7','PLOCAL','QR','TRANSFERENCIA','PEDIDOSYA','PYAEF','Nota de Crédito','PAGO'])assert.equal(isDelysoftCourier({id:10,nombre}),false,nombre);
 assert.equal(isDelysoftCourier({id:20,nombre:'Cadete de prueba'}),true);
});
