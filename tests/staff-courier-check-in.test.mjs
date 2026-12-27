import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("store check-in opens or resumes a courier shift without resetting money or history", async (t) => {
  const db=await PGlite.create();
  const staff="00000000-0000-0000-0000-000000000001", courier="00000000-0000-0000-0000-000000000002";
  try {
    await db.exec(`create role authenticated; create role anon; create schema auth; create schema private;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
      create function private.current_user_role() returns text language sql as $$select nullif(current_setting('app.role',true),'')$$;
      create table profiles(id uuid primary key, role text);
      create table courier_shifts(id uuid primary key default gen_random_uuid(),courier_id uuid references profiles,shift_code text,started_by uuid references profiles,started_at timestamptz default now(),ended_at timestamptz,is_available boolean default false,delivery_fee_total numeric default 0,assigned_order_count integer default 0,delivery_zone_totals jsonb default '{}');
      create unique index one_open_shift on courier_shifts(courier_id) where ended_at is null;
      create table delivery_routes(courier_id uuid,status text);
      create table courier_shift_orders(shift_id uuid,order_number integer,delivery_fee numeric);
      insert into profiles values('${staff}','operations'),('${courier}','courier');
      select set_config('app.uid','${staff}',false),set_config('app.role','operations',false);`);
    const sql=await readFile(new URL("../supabase/staff_courier_check_in.sql",import.meta.url),"utf8");
    await db.exec(sql);await db.exec(sql);
    await db.exec('create table orders(id uuid primary key);create table route_orders(route_id uuid,order_id uuid);create table order_payment_methods(order_id uuid primary key,route_id uuid,method text);create table delysoft_order_imports(source_id bigint,revision int,order_id uuid);alter table delivery_routes add column id uuid primary key default gen_random_uuid();');
    await db.exec(await readFile('supabase/courier_pos_setup.sql','utf8'));
    const start=async(code="15:00-23:00",id=courier)=>(await db.query("select check_in_courier_from_store($1::uuid,$2) id",[id,code])).rows[0].id;
    let originalId;
    const startPos=async(pos)=>(await db.query('select check_in_courier_with_pos($1,$2,$3) id',[courier,'15:00-23:00',pos])).rows[0].id;
    await t.test("a staff member chooses the schedule and the courier becomes available immediately",async()=>{
      originalId=await startPos(2);const row=(await db.query("select * from courier_shifts where id=$1",[originalId])).rows[0];
      assert.equal(row.is_available,true);assert.equal(row.shift_code,"15:00-23:00");assert.equal(row.started_by,staff);assert.equal(Number(row.delivery_fee_total),0);
      assert.equal(await start(),originalId);assert.equal((await db.query("select count(*)::int n from courier_shifts")).rows[0].n,1);
    });
    await t.test("resuming after the 16:00 store closure preserves the 15–23 shift and every accumulated delivery",async()=>{
      await db.query("update courier_shifts set is_available=false,delivery_fee_total=190,assigned_order_count=2,delivery_zone_totals=$2::jsonb where id=$1",[originalId,JSON.stringify({zone:{name:"Zone",total:190}})]);
      await db.query("insert into courier_shift_orders values($1,10,95),($1,11,95)",[originalId]);
      const before=(await db.query("select * from courier_shifts where id=$1",[originalId])).rows[0];
      assert.equal(await startPos(2),originalId);
      const after=(await db.query("select * from courier_shifts where id=$1",[originalId])).rows[0];
      assert.deepEqual({...after,is_available:false},before);
      assert.equal((await db.query("select count(*)::int n from courier_shift_orders where shift_id=$1",[originalId])).rows[0].n,2);
    });
    await t.test("a POS cannot be shared by active couriers or changed with a trip pending",async()=>{
      await db.query('insert into courier_shifts(courier_id,shift_code,pos_number,is_available) values($1,$2,3,true)',[staff,'15:00-23:00']);
      await assert.rejects(startPos(3),/otro cadete/);
      await db.query("insert into delivery_routes(courier_id,status) values($1,'assigned')",[courier]);
      await assert.rejects(startPos(4),/Terminá la vuelta/);
      await db.query('delete from delivery_routes where courier_id=$1',[courier]);
      assert.equal((await db.query('select pos_number from courier_shifts where id=$1',[originalId])).rows[0].pos_number,2);
      await db.query('delete from courier_shifts where courier_id=$1',[staff]);
    });
    await t.test("another schedule or invalid courier cannot replace an open shift",async()=>{
      for(const [code,id] of [["19:30-00:00",courier],[null,courier],["wrong",courier],["15:00-23:00",staff],["15:00-23:00",null]]) await assert.rejects(start(code,id));
      assert.equal(Number((await db.query("select delivery_fee_total from courier_shifts where id=$1",[originalId])).rows[0].delivery_fee_total),190);
    });
    await t.test("couriers, unknown roles and anonymous callers cannot use the store action",async()=>{
      for(const role of ["courier","", "unrecognized"]){await db.query("select set_config('app.role',$1,false)",[role]);await assert.rejects(start(),/Solo el personal/);}
      await db.exec("select set_config('app.role','operations',false),set_config('app.uid','',false)");
      await assert.rejects(start(),/Solo el personal/);
      await db.query("select set_config('app.uid',$1,false)",[staff]);
    });
    await t.test("a new shift after day closure starts at zero and preserves the closed shift's history",async()=>{
      await db.query("update courier_shifts set ended_at=now(),is_available=false where id=$1",[originalId]);
      const newId=await start("19:30-00:00");assert.notEqual(newId,originalId);
      const row=(await db.query("select * from courier_shifts where id=$1",[newId])).rows[0];
      assert.equal(Number(row.delivery_fee_total),0);assert.equal(row.assigned_order_count,0);assert.equal(row.is_available,true);
      assert.equal((await db.query("select count(*)::int n from courier_shift_orders where shift_id=$1",[originalId])).rows[0].n,2);
    });
    await t.test("an orphan active trip cannot silently acquire a fresh zero-balance shift",async()=>{
      await db.exec("update courier_shifts set ended_at=now(),is_available=false where ended_at is null");
      await db.query("insert into delivery_routes values($1,'on_route')",[courier]);
      await assert.rejects(start(),/vuelta activa sin turno/);
      assert.equal((await db.query("select count(*)::int n from courier_shifts where ended_at is null")).rows[0].n,0);
    });
  } finally {await db.close();}
});
