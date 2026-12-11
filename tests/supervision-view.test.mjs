import test from 'node:test';import assert from 'node:assert/strict';
import {isSupervisionPath,mayRunOperationalWorkers} from '../utils/supervision-access.ts';
import {supervisionPoints,supervisionOrderNumber} from '../utils/supervision-view.ts';
test('supervision routes and the personal read-only role never start operational background workers',()=>{
 for(const role of ['admin','operations','courier','supervisor',null])assert.equal(mayRunOperationalWorkers(role,'/supervision'),false);
 for(const path of ['/','/pedidos','/cadetes','/rutas'])assert.equal(mayRunOperationalWorkers('supervisor',path),false);
 assert.equal(mayRunOperationalWorkers('operations','/'),true);assert.equal(mayRunOperationalWorkers(null,'/'),false);assert.equal(isSupervisionPath('/supervision/x'),true);assert.equal(isSupervisionPath('/supervisionevil'),false);
});
test('the observation map excludes delivered/pickup orders and stale or unrelated courier positions',()=>{
 const now=Date.now();const order={id:'o',order_number:1,delysoft_order_number:91,delivery_address:'Test Street 123',delivery_latitude:-34.9,delivery_longitude:-56.1,status:'ready',fulfillment_type:'delivery'};
 const snapshot={orders:[order,{...order,id:'delivered',status:'delivered'},{...order,id:'pickup',fulfillment_type:'pickup'}],routes:[{id:'route',courier_id:'courier',status:'on_route',route_orders:[{order_id:'o'}]}],couriers:[{id:'courier',full_name:'Test'}],locations:[{courier_id:'courier',route_id:'route',latitude:-34.9,longitude:-56.1,updated_at:new Date(now-1000).toISOString()},{courier_id:'old',route_id:'route',latitude:-34.9,longitude:-56.1,updated_at:new Date(now-300000).toISOString()}]};
 assert.equal(supervisionOrderNumber(order),91);assert.deepEqual(supervisionPoints(snapshot,now).map(p=>p.id),['o','courier:courier']);assert.ok(supervisionPoints(snapshot,now).every(p=>p.soloVista));
});
