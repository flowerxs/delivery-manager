import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('future missing-address tickets recover at the same revision without reopening old exclusions', async () => {
 const db=await PGlite.create();
 try {
  await db.exec(`create role authenticated; create role anon; create schema auth; create schema private;
   create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
   create function private.current_user_role() returns text language sql as $$select current_setting('app.role',true)$$;
   create table orders(id uuid primary key default gen_random_uuid(),order_number bigint generated always as identity unique,customer_name text not null,customer_phone text not null,delivery_address text not null,zone text not null,status text not null,created_at timestamptz default now(),delivery_latitude double precision,delivery_longitude double precision,delivery_fee numeric,delivery_zone_id text);
   create table route_orders(order_id uuid references orders);
   create table courier_shift_orders(order_id uuid,order_number bigint);
   create table operating_shift_closures(id uuid primary key,closed_at timestamptz);
   select set_config('app.role','operations',false);`);
  const base=await readFile('supabase/delysoft_live_import.sql','utf8');
  const migration=await readFile('supabase/delysoft_retry_missing_address.sql','utf8');
  const functionText=s=>s.slice(s.indexOf('create or replace function public.import_delysoft_orders('),s.indexOf('grant execute on function public.import_delysoft_orders'));
  assert.equal(functionText(migration),functionText(base),'upgrade and canonical importer must match');
  await db.exec(base);
  await db.exec(`update delysoft_sync_state set enabled=true,delivery_only=true;`);
  const date=(await db.query(`select to_char(clock_timestamp() at time zone 'America/Montevideo','YYYY-MM-DD"T"HH24:MI:SS') as d`)).rows[0].d;
  await db.query(`insert into delysoft_order_imports(source_id,revision,source_date,disposition) values(999,2,$1,'excluded_non_delivery')`,[date]);
  await db.exec(migration); await db.exec(migration);
  assert.equal((await db.query('select count(*)::int as n from orders')).rows[0].n,0,'install cannot import tickets');
  let version=0;
  const order=(id,address,extra={})=>({id:String(id),number:id,revision:2,date,address,customer:'Fictitious',phone:'',cancelled:false,returned:false,creditNote:false,...extra});
  const sync=async (orders,closure=null)=>(await db.query('select import_delysoft_orders($1::jsonb,$2,clock_timestamp(),$3::uuid) as result',[JSON.stringify(orders),(++version).toString(16).padStart(64,'0'),closure])).rows[0].result;
  assert.equal((await sync([order(999,'Test Street 123')])).imported,0,'old exclusion stays untouched at same revision');
  assert.equal((await sync([order(201,'Sin dirección')])).excluded,1);
  assert.equal((await db.query('select awaiting_delivery_address from delysoft_order_imports where source_id=201')).rows[0].awaiting_delivery_address,true);
  assert.equal((await sync([order(201,'Sin dirección')])).excluded,0,'unchanged blank read is idempotent');
  assert.equal((await sync([order(201,'Test Street 123',{revision:1})])).imported,0,'older revision cannot win');
  assert.equal((await sync([order(201,'Test Street 123')])).imported,1,'same revision can acquire its first delivery address');
  const recovered=(await db.query('select * from orders where delysoft_order_number=201')).rows[0];
  assert.equal(recovered.status,'preparing');
  assert.equal((await db.query('select awaiting_delivery_address from delysoft_order_imports where source_id=201')).rows[0].awaiting_delivery_address,false);
  await db.query(`update orders set status='assigned',delivery_fee=95 where id=$1`,[recovered.id]);
  await db.query('insert into route_orders(order_id) values($1)',[recovered.id]);
  await sync([order(201,'Test Street 123',{notes:'SOLICITA POS'})]);
  assert.equal((await db.query('select delivery_notes from orders where id=$1',[recovered.id])).rows[0].delivery_notes,'SOLICITA POS','observations refresh even when the revision stays the same');
  await sync([order(201,'Test Street 123')]);
  assert.equal((await db.query('select delivery_notes from orders where id=$1',[recovered.id])).rows[0].delivery_notes,'SOLICITA POS','a missing source field cannot erase observations');
  assert.equal((await sync([order(201,'Test Street 123')])).imported,0,'subsequent snapshots cannot duplicate');
  assert.equal((await sync([order(201,'Other Street 456')])).updated,0,'same revision cannot overwrite assigned delivery');
  assert.equal((await db.query('select count(*)::int as n from orders where delysoft_order_number=201')).rows[0].n,1);
  assert.equal((await db.query('select delivery_fee from orders where id=$1',[recovered.id])).rows[0].delivery_fee,'95');
  for(const [id,marker,extra] of [[202,'[Entrega] – CADETERÍA PYA –',{}],[203,'MESA 3',{}],[204,'RETIRA EN EL LOCAL',{}],[205,'Test Street 123',{cancelled:true}],[206,'Test Street 123',{creditNote:true}]]){
   await sync([order(id,'')]);
   assert.equal((await sync([order(id,marker,extra)])).imported,0,'PYA, tables, pickups and cancellations stay excluded');
   assert.equal((await db.query('select awaiting_delivery_address from delysoft_order_imports where source_id=$1',[id])).rows[0].awaiting_delivery_address,false);
   assert.equal((await sync([order(id,'Test Street 123')])).imported,0,'classified non-deliveries cannot be reopened at same revision');
  }
  await sync([order(207,'')]);
  await db.query(`insert into order_local_overrides(order_id,source_id,handling,changed_by) values(gen_random_uuid(),207,'deleted','00000000-0000-0000-0000-000000000001')`);
  assert.equal((await sync([order(207,'Test Street 123')])).imported,0,'local deletion wins');
  await sync([order(208,'')]);
  await db.exec(`insert into operating_shift_closures(id,closed_at) values('00000000-0000-0000-0000-000000000002',clock_timestamp())`);
  await assert.rejects(sync([order(208,'Test Street 123')]),/turno se cerró/);
  assert.equal((await sync([order(208,'Test Street 123')],'00000000-0000-0000-0000-000000000002')).imported,0,'shift closure wins over retry');
  await db.exec(`select set_config('app.role','courier',false)`);
  await assert.rejects(sync([]),/Solo el personal/);
 } finally { await db.close(); }
});
