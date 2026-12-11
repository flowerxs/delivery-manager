import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
const migration=await readFile('supabase/supervision_owner.sql','utf8');
const owner='00000000-0000-0000-0000-000000000001',local='00000000-0000-0000-0000-000000000002',other='00000000-0000-0000-0000-000000000003',order='00000000-0000-0000-0000-000000000004';
async function fixture({enumRole=false,withOwner=true}={}){
 const db=await PGlite.create();await db.exec(`create role authenticated;create role anon;create schema auth;create schema private;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 create table auth.users(id uuid primary key,email text);
 ${enumRole?"create type public.user_role as enum('admin','operations','courier');":''}
 create table profiles(id uuid primary key,full_name text,role ${enumRole?'public.user_role':'text'} not null check(role in ('admin','operations','courier')));
 create function private.current_user_role() returns text language sql stable security definer set search_path='' as $$select role::text from public.profiles where id=(select auth.uid())$$;
 create table orders(id uuid primary key,status text);
 create table courier_shifts(id uuid primary key default gen_random_uuid(),courier_id uuid,shift_code text,started_by uuid,ended_at timestamptz,is_available boolean);
 create table delivery_routes(id uuid primary key default gen_random_uuid(),courier_id uuid,status text);
 create table courier_locations(courier_id uuid,route_id uuid,updated_at timestamptz);
 alter table profiles enable row level security;alter table orders enable row level security;
 grant usage on schema auth,private to authenticated;
 grant select,insert,update,delete,truncate on orders,profiles to authenticated;
 create policy staff_profile on profiles for all to authenticated using(private.current_user_role() in ('admin','operations')) with check(private.current_user_role() in ('admin','operations'));
 create policy staff_orders on orders for select to authenticated using(private.current_user_role() in ('admin','operations'));
 create policy broad_old_writes on orders for insert to authenticated with check(true);
 create policy broad_old_update on orders for update to authenticated using(true) with check(true);
 create policy broad_old_delete on orders for delete to authenticated using(true);
 create function public.unguarded_definer_write() returns void language plpgsql security definer as $$begin update public.orders set status='delivered';end$$;
 create function public.unguarded_definer_truncate() returns void language plpgsql security definer as $$begin truncate public.orders;end$$;
 grant execute on function public.unguarded_definer_write(),public.unguarded_definer_truncate() to authenticated;`);
 await db.query("insert into profiles values($1,'Local','operations'),($2,'Other','courier')",[local,other]);
 await db.query("insert into orders values($1,'ready')",[order]);
 if(withOwner)await db.query("insert into auth.users values($1,'georgi@delivery-manager.invalid')",[owner]);
 return db;
}
for(const enumRole of [false,true])test('personal supervision is unique and read-only, including privileged RPCs ('+(enumRole?'enum':'text')+' roles)',async()=>{
 const db=await fixture({enumRole});try{
  await db.exec(migration);await db.exec(migration);
  await db.exec('set role authenticated');await db.query("select set_config('app.uid',$1,false)",[local]);
  assert.equal((await db.query('select can_view_supervision() allowed')).rows[0].allowed,false,'shared local account never owns supervision');
  await db.query("update orders set status='assigned' where id=$1",[order]);
  await db.query("select set_config('app.uid',$1,false)",[owner]);
  assert.equal((await db.query('select can_view_supervision() allowed')).rows[0].allowed,true);
  assert.equal((await db.query('select count(*)::int n from orders')).rows[0].n,1,'owner reads current operations');
  assert.equal((await db.query("update orders set status='delivered' returning id")).rows.length,0);
  assert.equal((await db.query('delete from orders returning id')).rows.length,0);
  await assert.rejects(db.query("insert into orders values(gen_random_uuid(),'ready')"));
  await assert.rejects(db.exec('truncate orders'),/permission denied/);
  await assert.rejects(db.exec('select unguarded_definer_write()'),/solo lectura/);
  await assert.rejects(db.exec('select unguarded_definer_truncate()'),/solo lectura/);
  assert.equal((await db.query("update profiles set role='operations' where id=$1 returning id",[owner])).rows.length,0,'owner cannot give herself operating permissions');
  await assert.rejects(db.exec('delete from private.supervision_owner'),/permission denied/);
  await db.query("select set_config('app.uid',$1,false)",[other]);assert.equal((await db.query('select can_view_supervision() allowed')).rows[0].allowed,false);
  await db.exec('reset role');assert.equal((await db.query('select status from orders')).rows[0].status,'assigned');
  await assert.rejects(db.query("insert into profiles values(gen_random_uuid(),'Invalid','unexpected_role')"));
  await db.query("select set_config('app.uid',$1,false)",[local]);
  await db.exec(await readFile('supabase/staff_courier_check_in.sql','utf8'));
  const checkin=await db.query("select check_in_courier_from_store($1,'15:00-23:00') id",[other]);assert.ok(checkin.rows[0].id,'normal staff check-in still works');
  await db.query("select set_config('app.uid',$1,false)",[owner]);await assert.rejects(db.query("select check_in_courier_from_store($1,'15:00-23:00')",[other]),/Solo el personal/);
  assert.equal((await db.query("select has_function_privilege('anon','public.can_view_supervision()','execute') allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});
test('setup fails closed when the personal account has not been created',async()=>{
 const db=await fixture({withOwner:false});try{await assert.rejects(db.exec(migration),/Primero creá el usuario personal/);await db.exec('rollback');assert.equal((await db.query("select role::text role from profiles where id=$1",[local])).rows[0].role,'operations');}finally{await db.close();}
});
