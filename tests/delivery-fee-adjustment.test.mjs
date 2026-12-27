import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("fee corrections update the assigned courier once, including refunds and zone totals", async (t) => {
  const db=await PGlite.create();
  const staff=randomUUID();
  try {
    await db.exec(`create role authenticated; create role anon; create schema auth; create schema private;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
      create function private.current_user_role() returns text language sql as $$select current_setting('app.role',true)$$;
      create table profiles(id uuid primary key,role text);
      create table courier_shifts(id uuid primary key,courier_id uuid references profiles,ended_at timestamptz,is_available boolean default false,delivery_fee_total numeric not null,assigned_order_count integer not null,orders_without_fee_count integer not null,delivery_zone_totals jsonb not null);
      create table delivery_routes(id uuid primary key,courier_id uuid references profiles,assigned_by uuid,created_at timestamptz default now(),status text);
      create table orders(id uuid primary key,order_number bigint,delivery_address text,delivery_fee numeric,delivery_zone_id text,zone text,status text);
      create table route_orders(route_id uuid references delivery_routes,order_id uuid references orders,stop_number integer,primary key(route_id,order_id));
      create table courier_shift_orders(route_id uuid,order_id uuid,shift_id uuid,courier_id uuid,order_number bigint,delivery_address text,delivery_fee numeric,zone text,assigned_at timestamptz,primary key(route_id,order_id));
      create table courier_locations(route_id uuid,courier_id uuid);`);
    await db.query("select set_config('app.uid',$1,false),set_config('app.role','operations',false)",[staff]);
    await db.query("insert into profiles values($1,'operations')",[staff]);
    await db.exec(await readFile(new URL("../supabase/close_delivery_route.sql",import.meta.url),"utf8"));
    const migration=await readFile(new URL("../supabase/adjust_delivery_fee.sql",import.meta.url),"utf8");
    await db.exec(migration);await db.exec(migration);
    async function seed(fee=65,status="assigned") {
      const order=randomUUID(),courier=randomUUID(),shift=randomUUID(),route=randomUUID();
      await db.query("insert into profiles values($1,'courier')",[courier]);
      await db.query("insert into courier_shifts(id,courier_id,delivery_fee_total,assigned_order_count,orders_without_fee_count,delivery_zone_totals) values($1,$2,$3,1,$4,$5::jsonb)",[shift,courier,fee??0,fee===null?1:0,JSON.stringify(fee===null?{}:{"id:a":{name:"Zone A",total:fee}})]);
      await db.query("insert into delivery_routes(id,courier_id,status) values($1,$2,$3)",[route,courier,status==="delivered"?"completed":status]);
      await db.query("insert into orders values($1,1,'Test Street 123',$2,'a','Zone A',$3)",[order,fee,status]);
      await db.query("insert into route_orders values($1,$2,1)",[route,order]);
      await db.query("insert into courier_shift_orders(route_id,order_id,shift_id,courier_id,order_number,delivery_address,delivery_fee,zone,assigned_at,delivery_zone_key) values($1,$2,$3,$4,1,'Test Street 123',$5,'Zone A',now(),'id:a')",[route,order,shift,courier,fee]);
      return {order,courier,shift,route};
    }
    async function adjust(item,oldFee,newFee,request=randomUUID(),zoneId=null,zone=null) {
      return (await db.query("select adjust_delivery_fee($1::uuid,$2::uuid,$3::numeric,$4::numeric,$5::text,$6::text) result",[request,item.order,oldFee,newFee,zoneId,zone])).rows[0].result;
    }
    const shift=async(item)=>(await db.query("select * from courier_shifts where id=$1",[item.shift])).rows[0];
    const fee=async(item)=>(await db.query("select delivery_fee from orders where id=$1",[item.order])).rows[0].delivery_fee;
    const item=await seed();
    await t.test("65 to 95 adds 30 without another assignment, even if availability changed",async()=>{
      const id=randomUUID(); const result=await adjust(item,65,95,id);
      assert.equal(result.delta,30);assert.equal(Number((await shift(item)).delivery_fee_total),95);
      assert.equal((await shift(item)).assigned_order_count,1);
      assert.equal(Number(await fee(item)),95);
      assert.equal(Number((await db.query("select delivery_fee from courier_shift_orders where order_id=$1",[item.order])).rows[0].delivery_fee),95);
      assert.equal((await adjust(item,65,95,id)).already_applied,true);
      assert.equal(Number((await shift(item)).delivery_fee_total),95);
      await assert.rejects(adjust(item,95,100,id),/otra corrección/);
    });
    await t.test("a lower price subtracts the difference and a new zone moves the zone subtotal",async()=>{
      assert.equal((await adjust(item,95,40)).delta,-55);
      await adjust(item,40,95,randomUUID(),"b","Zone B");
      const s=await shift(item);assert.equal(Number(s.delivery_fee_total),95);assert.equal(s.assigned_order_count,1);
      assert.equal(s.delivery_zone_totals["id:a"].total,0);assert.equal(s.delivery_zone_totals["id:b"].total,95);
    });
    await t.test("cancelling later refunds the corrected price, not the original price",async()=>{
      const result=(await db.query("select close_delivery_route($1,'cancel',$2::uuid[],false) result",[item.route,[item.order]])).rows[0].result;
      assert.equal(result.refunded_fee,95);assert.equal(Number((await shift(item)).delivery_fee_total),0);
      assert.equal((await shift(item)).assigned_order_count,0);
      await adjust(item,95,65);
      assert.equal(Number((await shift(item)).delivery_fee_total),0);
      assert.equal(Number(await fee(item)),65);
    });
    await t.test("a missing fee becomes priced once without increasing the delivery count",async()=>{
      const unknown=await seed(null);await adjust(unknown,null,65);
      const s=await shift(unknown);assert.equal(Number(s.delivery_fee_total),65);assert.equal(s.orders_without_fee_count,0);assert.equal(s.assigned_order_count,1);
    });
    await t.test("on-route and delivered orders can be corrected while the courier shift remains open",async()=>{
      for(const status of ["on_route","delivered"]) {const current=await seed(65,status);await adjust(current,65,95);assert.equal(Number((await shift(current)).delivery_fee_total),95);}
    });
    await t.test("closed shifts, stale fees, invalid prices and courier access leave money unchanged",async()=>{
      const current=await seed();await db.query("update courier_shifts set ended_at=now() where id=$1",[current.shift]);
      await assert.rejects(adjust(current,65,95),/cerrado/);
      await assert.rejects(adjust(current,40,95),/cambió/);
      for(const price of [-1,10001,65.123,"NaN"]) await assert.rejects(adjust(current,65,price),/no son válidos/);
      await db.exec("select set_config('app.role','courier',false)");
      await assert.rejects(adjust(current,65,95),/Solo el personal/);
      await db.exec("select set_config('app.role','operations',false)");
      assert.equal(Number((await shift(current)).delivery_fee_total),65);assert.equal(Number(await fee(current)),65);
      assert.equal((await db.query("select count(*)::int n from delivery_fee_adjustments where order_id=$1",[current.order])).rows[0].n,0);
    });
    await t.test("a snapshot mismatch rolls back the entire correction",async()=>{
      const broken=await seed();await db.query("update courier_shift_orders set delivery_fee=40 where order_id=$1",[broken.order]);
      await assert.rejects(adjust(broken,65,95),/no coinciden/);
      assert.equal(Number((await shift(broken)).delivery_fee_total),65);assert.equal(Number(await fee(broken)),65);
    });
  } finally {await db.close();}
});
