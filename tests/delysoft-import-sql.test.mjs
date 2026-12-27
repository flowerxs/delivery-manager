import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
test('Delysoft SQL import in an isolated database', async () => {
const db=await PGlite.create();
try {
await db.exec(`create role authenticated;create role anon;create schema auth;create schema private;
create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
create function private.current_user_role() returns text language sql as $$select current_setting('app.role',true)$$;
create table orders(id uuid primary key default gen_random_uuid(),order_number bigint generated always as identity unique,customer_name text not null,customer_phone text not null,delivery_address text not null,zone text not null,status text not null,created_at timestamptz default now(),delivery_latitude double precision,delivery_longitude double precision,delivery_fee numeric,delivery_zone_id text);
create table route_orders(order_id uuid references orders);
create table courier_shift_orders(order_id uuid,order_number bigint);
create table operating_shift_closures(id uuid primary key,closed_at timestamptz);
select set_config('app.role','operations',false);`);
const sql=await readFile('supabase/delysoft_live_import.sql','utf8');await db.exec(sql);await db.exec(sql);
let date=(await db.query(`select to_char(clock_timestamp() at time zone 'America/Montevideo','YYYY-MM-DD"T"HH24:MI:SS') d`)).rows[0].d;
const order=(id,number,address='Test Street 123')=>({id:String(id),number,revision:1,date,address,customer:'Test',phone:null,cancelled:false,returned:false,creditNote:false,movements:[{creditNote:true}]});
async function sync(orders,closure=null){return(await db.query('select import_delysoft_orders($1::jsonb,$2,clock_timestamp(),$3::uuid) result',[JSON.stringify(orders),'a'.repeat(64),closure])).rows[0].result}
await assert.rejects(sync([order(1,1)]),/no está activada/);
await db.exec(`update delysoft_sync_state set enabled=true,delivery_only=true where local='MISUSHI_MVD'`);
let result=await sync([order(1,1),order(2,2,'[Entrega] – CADETERÍA PYA –'),order(3,3,'PEDIDOSYA'),order(4,1)]);
assert.equal(result.imported,2);assert.equal(result.excluded,2);
const rejected = await sync([order(20,20,''),order(21,21,'Sin dirección'),order(22,22,'RETIRA EN EL LOCAL'),order(23,23,'MESA 3')]);
assert.equal(rejected.imported,0);assert.equal(rejected.excluded,4);
assert.equal((await db.query("select count(*)::int n from delysoft_order_imports where disposition='excluded_non_delivery'")).rows[0].n,4);
assert.equal((await db.query('select count(*)::int n from orders')).rows[0].n,2);
assert.deepEqual((await db.query('select customer_phone from orders')).rows.map(r=>r.customer_phone),['','']);
await db.exec('insert into courier_shift_orders(order_id) select id from orders');
assert.deepEqual((await db.query('select order_number::int n from courier_shift_orders')).rows.map(r=>r.n),[1,1]);
assert.equal((await sync([order(1,1),order(4,1)])).imported,0);
let row=(await db.query('select * from orders order by order_number limit 1')).rows[0];
await db.query('select locate_delysoft_order($1,$2,-34.91,-56.16,$3,$4,95)',[row.id,row.delivery_address,'z','Test Zone']);
await db.query(`update orders set status='ready' where id=$1`,[row.id]);
let updated={...order(1,1),revision:2,customer:'Changed'};result=await sync([updated]);assert.equal(result.updated,1);
row=(await db.query('select * from orders where id=$1',[row.id])).rows[0];assert.equal(row.status,'ready');assert.equal(row.delivery_fee,'95');
await sync([{...updated,revision:3,address:'Other Street 456'}]);row=(await db.query('select * from orders where id=$1',[row.id])).rows[0];assert.equal(row.delivery_latitude,null);assert.equal(row.delivery_fee,null);
await db.query(`insert into route_orders values ($1)`,[row.id]);await db.query(`update orders set status='assigned' where id=$1`,[row.id]);
result=await sync([{...updated,revision:4,cancelled:true}]);assert.equal(result.review,1);assert.equal((await db.query('select status from orders where id=$1',[row.id])).rows[0].status,'assigned');
await assert.rejects(db.query('select locate_delysoft_order($1,$2,-34.91,-56.16,$3,$4,95)',[row.id,row.delivery_address,'z','Zone']),/asignada/);
await db.query('delete from route_orders where order_id=$1',[row.id]);await db.query(`update orders set status='ready' where id=$1`,[row.id]);
await sync([{...updated,revision:4,cancelled:true}]);assert.equal((await db.query('select count(*)::int n from orders where id=$1',[row.id])).rows[0].n,0);
await db.exec('delete from orders where true');result=await sync([{...order(4,1),revision:2}]);assert.equal(result.imported,0);
await db.exec(`insert into operating_shift_closures values('00000000-0000-0000-0000-000000000002',clock_timestamp())`);await assert.rejects(sync([order(9,9)]),/turno se cerró/);
await db.exec(`select set_config('app.role','courier',false)`);await assert.rejects(sync([]),/Solo el personal/);
console.log('PASS: migration rerun, disabled gate, PYA SQL exclusions, duplicate numbers/IDs, preserved kitchen status/fees, address changes, assigned cancellation review, location lock, reversal after manual route removal, closure tombstones, closure race, courier denial.');
} finally{await db.close()}


});

