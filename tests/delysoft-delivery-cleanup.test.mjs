import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("delivery-only upgrade archives exactly the mistaken imports and refuses assigned records", async () => {
  const migration = await readFile(new URL("../supabase/delysoft_live_import.sql",import.meta.url),"utf8");
  const cleanup = await readFile(new URL("../supabase/delysoft_delivery_cleanup.sql",import.meta.url),"utf8");
  const bundle = await readFile(new URL("../supabase/delysoft_delivery_only.sql",import.meta.url),"utf8");
  const normalize = (sql) => sql.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  assert.equal(normalize(bundle),normalize(`${migration}\n${cleanup}`),"regenerate the SQL bundle after changing either source file");
  const db = await PGlite.create();
  try {
    await db.exec(`create role authenticated;create role anon;create schema auth;create schema private;
      create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
      create function private.current_user_role() returns text language sql as $$select 'operations'::text$$;
      create table orders(id uuid primary key default gen_random_uuid(),order_number bigint generated always as identity unique,customer_name text not null,customer_phone text not null,delivery_address text not null,zone text not null,status text not null,created_at timestamptz default now(),delivery_latitude double precision,delivery_longitude double precision,delivery_fee numeric,delivery_zone_id text);
      create table route_orders(order_id uuid references orders);
      create table courier_shift_orders(order_id uuid,order_number bigint);
      create table operating_shift_closures(id uuid primary key,closed_at timestamptz);`);
    await db.exec(migration);
    await db.exec("update delysoft_sync_state set enabled=true,version=repeat('a',64) where local='MISUSHI_MVD'");
    const ids = [428500,428505,428510,428504,999999];
    const orderIds = [];
    for (const [index,id] of ids.entries()) {
      const address = index<3 ? "Sin dirección" : index===3 ? "RETIRA EN EL LOCAL" : "Calle Prueba 123 / 701";
      const row = (await db.query("insert into orders(delysoft_order_number,customer_name,customer_phone,delivery_address,zone,status) values($1,'Test','',$2,'Verificar dirección','preparing') returning id",[index+1,address])).rows[0];
      orderIds.push(row.id);
      await db.query("insert into delysoft_order_imports(source_id,revision,source_date,order_id,disposition) values($1,1,now() at time zone 'America/Montevideo',$2,'imported')",[id,row.id]);
    }
    await db.query("insert into route_orders values($1)",[orderIds[0]]);
    await assert.rejects(db.exec(bundle),/ya tiene una vuelta/);
    await db.exec("rollback");
    assert.equal((await db.query("select count(*)::int n from orders")).rows[0].n,5);
    assert.equal((await db.query("select delivery_only from delysoft_sync_state")).rows[0].delivery_only,false);
    await db.query("delete from route_orders where order_id=$1",[orderIds[0]]);
    await db.exec(bundle);
    assert.equal((await db.query("select count(*)::int n from orders")).rows[0].n,1);
    assert.equal((await db.query("select delivery_address from orders")).rows[0].delivery_address,"Calle Prueba 123 / 701");
    assert.equal((await db.query("select count(*)::int n from private.delysoft_import_corrections")).rows[0].n,4);
    assert.equal((await db.query("select count(*)::int n from delysoft_order_imports where disposition='excluded_non_delivery' and order_id is null")).rows[0].n,4);
    const state = (await db.query("select enabled,delivery_only,version from delysoft_sync_state")).rows[0];
    assert.deepEqual(state,{enabled:true,delivery_only:true,version:null});
    await db.exec(bundle);
    assert.equal((await db.query("select count(*)::int n from private.delysoft_import_corrections")).rows[0].n,4);
    assert.equal((await db.query("select count(*)::int n from orders")).rows[0].n,1);
  } finally { await db.close(); }
});
