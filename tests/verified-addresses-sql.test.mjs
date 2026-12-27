import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('verified address memory is staff-only, atomic with the existing location guard, and disables conflicting corrections',async()=>{
 const db=await PGlite.create();
 const staff='00000000-0000-0000-0000-000000000001',id='00000000-0000-0000-0000-000000000002';
 try{
  await db.exec(`create role authenticated;create role anon;create schema auth;create schema private;
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
   create function private.current_user_role() returns text language sql as $$select current_setting('app.role',true)$$;
   create table orders(id uuid primary key,delivery_address text,status text,delivery_latitude float8,delivery_longitude float8,delivery_zone_id text,zone text,delivery_fee numeric,fulfillment_type text default 'delivery',deleted_at timestamptz);
   create table route_orders(order_id uuid);create table delysoft_order_imports(order_id uuid,disposition text);
   select set_config('app.role','operations',false);`);
  await db.query("select set_config('app.uid',$1,false)",[staff]);
  await db.query("insert into orders(id,delivery_address,status) values($1,'Calle Errada 123 /805','ready')",[id]);
  await db.query("insert into delysoft_order_imports values($1,'imported')",[id]);
  const original=await readFile('supabase/delysoft_live_import.sql','utf8');
  await db.exec(original.slice(original.indexOf('create or replace function public.locate_delysoft_order('),original.indexOf('create or replace function public.mark_delysoft_location_attempts(')));
  const migration=await readFile('supabase/verified_delivery_addresses.sql','utf8');await db.exec(migration);await db.exec(migration);
  const save=async({source='Calle Errada 123 /805',key='a'.repeat(64),target='b'.repeat(64),query='Calle Correcta 123, Montevideo',fee=95}={})=>db.query('select locate_delysoft_order_with_memory($1,$2,-34.91,-56.16,$3,$4,$5,$6,$7,$8,$9)',[id,source,'z','Zone',fee,key,target,query,'123']);
  await save();
  assert.equal((await db.query('select canonical_query from verified_delivery_addresses')).rows[0].canonical_query,'Calle Correcta 123, Montevideo');
  assert.equal((await db.query('select delivery_address from orders')).rows[0].delivery_address,'Calle Errada 123 /805');
  await assert.rejects(save({source:'changed'}),/pedido cambió/);
  await assert.rejects(save({query:'Calle Correcta 124, Montevideo'}),/corrección/);
  await db.exec(`create function reject_memory_test() returns trigger language plpgsql as $$begin raise exception 'memory failed';end$$;create trigger reject_memory_test before insert on verified_delivery_addresses for each row execute function reject_memory_test();`);
  await assert.rejects(save({fee:120,key:'c'.repeat(64)}),/memory failed/);
  assert.equal(Number((await db.query('select delivery_fee from orders')).rows[0].delivery_fee),95,'a failed memory write rolls back the location and fee too');
  await db.exec('drop trigger reject_memory_test on verified_delivery_addresses');
  await save({target:'c'.repeat(64),query:'Otra Calle 123, Montevideo'});
  assert.equal((await db.query('select conflicted from verified_delivery_addresses')).rows[0].conflicted,true);
  await db.query('insert into route_orders values($1)',[id]);await assert.rejects(save(),/vuelta asignada/);await db.exec('delete from route_orders');
  await db.exec("update orders set deleted_at=now()");await assert.rejects(save(),/pedido cambió/);await db.exec('update orders set deleted_at=null');
  await db.exec("update orders set fulfillment_type='pickup'");await assert.rejects(save(),/pedido cambió/);await db.exec("update orders set fulfillment_type='delivery'");
  await db.exec("update orders set status='delivered'");await assert.rejects(save(),/pedido cambió/);
  await db.exec("grant usage on schema private,auth to authenticated;set role authenticated;select set_config('app.role','courier',false)");
  assert.equal((await db.query('select count(*)::int n from verified_delivery_addresses')).rows[0].n,0);
  await assert.rejects(save(),/Solo el personal/);
  await assert.rejects(db.exec('delete from verified_delivery_addresses'),/permission denied/);
  await db.exec('reset role');
  assert.equal((await db.query("select has_function_privilege('anon','public.locate_delysoft_order_with_memory(uuid,text,double precision,double precision,text,text,numeric,text,text,text,text)','execute') allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});
