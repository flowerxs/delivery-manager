import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("local pickup and recoverable deletion stay out of dispatch and survive source updates",async(t)=>{
  const db=await PGlite.create();
  const staff="00000000-0000-0000-0000-000000000001",courier="00000000-0000-0000-0000-000000000002";
  try{
    await db.exec(`create role authenticated;create role anon;create schema auth;create schema private;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
      create function private.current_user_role() returns text language sql as $$select nullif(current_setting('app.role',true),'')$$;
      create table profiles(id uuid primary key,role text);
      create table orders(id uuid primary key default gen_random_uuid(),order_number bigint generated always as identity unique,customer_name text not null,customer_phone text not null,delivery_address text not null,zone text not null,status text not null,created_at timestamptz default now(),delivery_latitude double precision,delivery_longitude double precision,delivery_fee numeric,delivery_zone_id text);
      create table delivery_routes(id uuid primary key default gen_random_uuid(),courier_id uuid,status text);
      create table route_orders(route_id uuid,order_id uuid references orders(id),stop_number int);
      create table courier_locations(route_id uuid);
      create table courier_shift_orders(order_id uuid,order_number bigint);
      create table courier_shifts(id uuid primary key default gen_random_uuid(),courier_id uuid,ended_at timestamptz,ended_by uuid,is_available boolean default false,delivery_fee_total numeric default 0,assigned_order_count int default 0);
      insert into profiles values('${staff}','operations'),('${courier}','courier');
      select set_config('app.uid','${staff}',false),set_config('app.role','operations',false);`);
    await db.exec(await readFile(new URL('../supabase/close_operating_shift.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/delysoft_live_import.sql',import.meta.url),'utf8'));
    const migration=await readFile(new URL('../supabase/order_handling.sql',import.meta.url),'utf8');
    await db.exec(migration);await db.exec(migration);
    await db.exec("update delysoft_sync_state set enabled=true,delivery_only=true");
    const date=(await db.query(`select to_char(clock_timestamp() at time zone 'America/Montevideo','YYYY-MM-DD"T"HH24:MI:SS') d`)).rows[0].d;
    const source=(revision=1)=>({id:'901',number:9,revision,date,address:revision===1?'Test Street 123 /102':'Updated Street 456 apt102',customer:'Test',phone:'',cancelled:false,returned:false,creditNote:false});
    const sync=async(revision=1)=>(await db.query("select import_delysoft_orders($1::jsonb,$2,clock_timestamp(),null) result",[JSON.stringify([source(revision)]),'a'.repeat(64)])).rows[0].result;
    await sync();const id=(await db.query('select id from orders')).rows[0].id;
    const manage=async(action,target=id)=>(await db.query('select manage_local_order($1::uuid,$2) result',[target,action])).rows[0].result;
    const row=async()=>(await db.query('select * from orders where id=$1',[id])).rows[0];
    await t.test("pickup preserves address and kitchen status; a newer source revision does not undo it",async()=>{
      const before=await row();await manage('pickup');const after=await row();
      assert.equal(after.fulfillment_type,'pickup');assert.equal(after.delivery_address,before.delivery_address);assert.equal(after.status,'preparing');
      assert.equal((await sync(2)).updated,1);assert.equal((await row()).fulfillment_type,'pickup');
      assert.equal((await row()).delivery_address,'Updated Street 456 apt102');
      await db.query("update orders set status='ready' where id=$1",[id]);
      await assert.rejects(db.query('insert into route_orders values($1,$2,1)',[randomUUID(),id]),/No puede asignarse/);
    });
    await t.test("returning to delivery clears the override and fetches the latest Delysoft edit",async()=>{
      await manage('delivery');assert.equal((await row()).fulfillment_type,'delivery');
      assert.equal((await db.query('select version from delysoft_sync_state')).rows[0].version,null);
      assert.equal((await sync(3)).updated,1);assert.equal((await row()).delivery_address,'Updated Street 456 apt102');
    });
    await t.test("deletion is recoverable, idempotent and cannot reappear on the next source edit",async()=>{
      await manage('delete');assert.ok((await row()).deleted_at);
      assert.equal((await manage('delete')).already_applied,true);
      assert.equal((await sync(4)).updated,0);assert.ok((await row()).deleted_at);
      assert.equal((await db.query("select count(*)::int n from order_local_action_log where action='delete'")).rows[0].n,1);
      await assert.rejects(db.query('insert into route_orders values($1,$2,1)',[randomUUID(),id]),/No puede asignarse/);
      await manage('restore');assert.equal((await row()).deleted_at,null);assert.equal((await row()).fulfillment_type,'delivery');
    });
    await t.test("restoring a deleted pickup preserves its pickup decision and original address",async()=>{
      await manage('pickup');const address=(await row()).delivery_address;
      await manage('delete');await manage('restore');
      assert.equal((await row()).fulfillment_type,'pickup');assert.equal((await row()).delivery_address,address);
      assert.equal((await db.query('select handling from order_local_overrides where order_id=$1',[id])).rows[0].handling,'pickup');
    });
    await t.test("a courier or anonymous user cannot delete, restore or change delivery type",async()=>{
      for(const role of ['courier','', 'unknown']){await db.query("select set_config('app.role',$1,false)",[role]);for(const action of ['delete','pickup','restore','delivery'])await assert.rejects(manage(action),/Solo el personal/);}
      await db.exec("select set_config('app.role','operations',false),set_config('app.uid','',false)");await assert.rejects(manage('delete'),/Solo el personal/);
      await db.query("select set_config('app.uid',$1,false)",[staff]);
    });
    await t.test("assigned or delivered orders and historical route links cannot change money through these actions",async()=>{
      await manage('delivery');
      for(const status of ['assigned','on_route','delivered']){await db.query('update orders set status=$1 where id=$2',[status,id]);await assert.rejects(manage('delete'),/cobros se conservan/);await assert.rejects(manage('pickup'),/cobros se conservan/);}
      await db.query("update orders set status='ready' where id=$1",[id]);
      await db.query('insert into route_orders values($1,$2,1)',[randomUUID(),id]);
      await assert.rejects(manage('pickup'),/cobros se conservan/);
      await db.query('delete from route_orders where order_id=$1',[id]);
    });
    await t.test("closing a turn archives deleted records without phantom kitchen warnings or reimport",async()=>{
      await manage('delete');
      await db.query("select close_operating_shift($1,null,false,false)",[randomUUID()]);
      assert.equal((await db.query('select count(*)::int n from orders')).rows[0].n,0);
      const archive=(await db.query('select archive,kitchen_count,order_count from operating_shift_closures')).rows[0];
      assert.equal(archive.kitchen_count,0);assert.equal(archive.order_count,0);assert.ok(archive.archive.orders[0].deleted_at);
      assert.equal((await db.query('select count(*)::int n from order_local_overrides')).rows[0].n,1);
      await assert.rejects(manage('restore'),/turno actual/);
    });
  }finally{await db.close();}
});
