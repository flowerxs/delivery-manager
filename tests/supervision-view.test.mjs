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

import {supervisionDispatchTiming,supervisionDispatchSummary,formatDispatchWait} from '../utils/supervision-view.ts';
test('supervision measures only ready-to-assignment and freezes completed waits independently of intake and later delivery',()=>{
 const order={id:'o',status:'assigned',fulfillment_type:'delivery',created_at:'2026-12-10T20:00:00Z',ready_at:'2026-12-10T20:20:00Z',dispatch_assigned_at:'2026-12-10T20:32:00Z'};
 const observed='2026-12-10T21:00:00Z';assert.equal(supervisionDispatchTiming(order,observed).milliseconds,12*60000);assert.equal(supervisionDispatchTiming({...order,status:'delivered'},'2026-12-11T00:00:00Z').milliseconds,12*60000);
 const waiting=supervisionDispatchTiming({...order,status:'ready',dispatch_assigned_at:null},observed);assert.equal(waiting.kind,'waiting');assert.equal(waiting.milliseconds,40*60000);
 assert.equal(supervisionDispatchTiming({...order,status:'preparing'},observed).kind,'not_ready');assert.equal(supervisionDispatchTiming({...order,fulfillment_type:'pickup'},observed).kind,'not_ready');
 for(const patch of [{ready_at:null},{dispatch_assigned_at:null},{ready_at:'invalid'},{dispatch_assigned_at:'2026-12-10T20:19:00Z'},{ready_at:'2026-12-10T22:00:00Z'},{dispatch_assigned_at:'2026-12-10T22:00:00Z'}])assert.equal(supervisionDispatchTiming({...order,...patch},observed).kind,'unknown');
});
test('service averages exclude unknown history, cooking and pickups; waiting orders are measured against the snapshot only',()=>{
 const base={id:'o',fulfillment_type:'delivery',ready_at:'2026-12-10T20:00:00Z',status:'assigned'};const observed='2026-12-10T20:40:00Z';
 const orders=[{...base,dispatch_assigned_at:'2026-12-10T20:10:00Z'},{...base,dispatch_assigned_at:'2026-12-10T20:20:00Z'},{...base,status:'ready'},{...base,ready_at:null},{...base,status:'preparing'},{...base,fulfillment_type:'pickup'}];assert.deepEqual(supervisionDispatchSummary(orders,observed),{assignedCount:2,averageMilliseconds:15*60000,longestWaitMilliseconds:40*60000,waitingCount:1});
 assert.equal(formatDispatchWait(null),'Sin registro');assert.equal(formatDispatchWait(-1),'Sin registro');assert.equal(formatDispatchWait(0),'Menos de 1 min');assert.equal(formatDispatchWait(12*60000),'12 min');assert.equal(formatDispatchWait(65*60000),'1 h 05 min');assert.equal(supervisionDispatchSummary([],observed).averageMilliseconds,null);
});
