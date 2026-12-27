import {parseDelysoftCashbox} from "../utils/delysoft-cashbox.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { delysoftPositiveInteger, parseDelysoftDemo } from "../utils/delysoft-demo.ts";
import { locateDelysoftAddress } from "../utils/delysoft-address.ts";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const liveModule = {};
const liveCode = ts.transpileModule(await read("../utils/delysoft-live.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function("require", "exports", liveCode)(() => ({ parseDelysoftCashbox,delysoftPositiveInteger, parseDelysoftDemo }), liveModule);

for (const coverageAvailable of [true, false]) {
test(`a Delysoft delivery is assigned exactly once with coverage ${coverageAvailable ? "available" : "unavailable"}`, async () => {
  const db = await PGlite.create();
  const staff = "00000000-0000-0000-0000-000000000001";
  const courier = "00000000-0000-0000-0000-000000000002";
  try {
    await db.exec(`
      create role authenticated; create role anon; create schema auth; create schema private;
      create function auth.uid() returns uuid language sql as $$select '${staff}'::uuid$$;
      create function private.current_user_role() returns text language sql as $$select 'operations'::text$$;
      create table profiles(id uuid primary key, role text);
      insert into profiles values ('${courier}', 'courier');
      create table orders(id uuid primary key default gen_random_uuid(), order_number bigint generated always as identity unique,
        customer_name text not null, customer_phone text not null, delivery_address text not null, zone text not null,
        status text not null, created_at timestamptz default now(), delivery_latitude double precision, delivery_longitude double precision,
        delivery_fee numeric, delivery_zone_id text);
      create table operating_shift_closures(id uuid primary key, closed_at timestamptz);
      create table delivery_routes(id uuid primary key default gen_random_uuid(), courier_id uuid, assigned_by uuid, status text);
      create table route_orders(route_id uuid references delivery_routes, order_id uuid references orders, stop_number int);
      create table courier_shifts(id uuid primary key default gen_random_uuid(), courier_id uuid, ended_at timestamptz, is_available boolean);
      insert into courier_shifts(courier_id, is_available) values ('${courier}', true);
      create table courier_shift_orders(route_id uuid, order_id uuid, shift_id uuid, courier_id uuid, order_number bigint,
        delivery_address text, delivery_fee numeric, zone text, assigned_at timestamptz);
    `);
    await db.exec(await read("../supabase/delysoft_live_import.sql"));
    await db.exec(await read("../supabase/add_orders_to_assigned_route.sql"));
    await db.exec("create trigger record_shift_order after insert on route_orders for each row execute function record_courier_shift_order()");
    await db.exec("update delysoft_sync_state set enabled=true,delivery_only=true");
    const { date, captured } = (await db.query(`
      select to_char(clock_timestamp() at time zone 'America/Montevideo','YYYY-MM-DD"T"HH24:MI:SS') date,
        clock_timestamp()::text captured
    `)).rows[0];
    const raw = JSON.parse(await read("./fixtures/delysoft-demo.json"));
    const example = { ...raw.pedidos[0], fecha_local: date };
    const ticket = "Lepanto 1382 1382 / 106, esq. Rivera";
    const snapshot = await liveModule.readDelysoftLive(async () => ({
      ...raw, modo: "vivo", capturado_en: new Date(captured).toISOString(),
      pedidos: [
        { ...example, id: 9001, numero: 0 },
        { ...example, id: 9002, numero: 19, direccion_entrega: "RETIRA EN EL LOCAL" },
        { ...example, id: 9003, numero: "020", direccion_entrega: ticket, movimientos: [{id: 0}] },
      ],
    }), date.slice(0, 10));
    assert.equal(snapshot.invalidOrderNumbers, 1);
    const orders = snapshot.orders.map(order => ({ ...order, phone: order.phone ?? "" }));
    const sync = async () => (await db.query("select import_delysoft_orders($1::jsonb,$2,$3,null) result",
      [JSON.stringify(orders), snapshot.version, snapshot.capturedAt])).rows[0].result;
    assert.equal((await sync()).imported, 1);
    assert.equal((await sync()).imported, 0);

    const order = (await db.query("select id,status,delivery_address,delysoft_order_number from orders")).rows[0];
    assert.equal(order.status, "preparing");
    assert.equal(Number(order.delysoft_order_number), 20);
    assert.equal(order.delivery_address, ticket);
    const point = await locateDelysoftAddress(ticket, async (name) => name === "buscar_direccion_envios"
      ? { sesion_id: "s", busqueda_id: "b", sugerencias: [{placeId: "p", label: "Lepanto 1382, Montevideo"}] }
      : { direccion: { label: "Lepanto 1382, Montevideo", latitude: -34.91, longitude: -56.16,
        approximate: false, quoteable: true, zone: { id: "z", name: "Zona de prueba", fee: 95 } } });
    assert.ok(point);
    if (coverageAvailable) await db.query("select locate_delysoft_order($1,$2,$3,$4,$5,$6,$7)",
      [order.id, ticket, point.latitude, point.longitude, point.zone.id, point.zone.name, point.zone.fee]);
    await db.query("update orders set status='ready' where id=$1 and status='preparing'", [order.id]);
    const assign = () => db.query("select assign_delivery_route($1::uuid,array[$2::uuid])", [courier, order.id]);
    await assign();
    await assert.rejects(assign(), /ya no están listos o ya fueron asignados/);
    const trip = (await db.query(`
      select r.courier_id, ro.stop_number, o.status, c.delivery_fee
      from route_orders ro join delivery_routes r on r.id=ro.route_id
      join orders o on o.id=ro.order_id join courier_shift_orders c on c.order_id=o.id
    `)).rows;
    assert.deepEqual(trip, [{courier_id: courier, stop_number: 1, status: "assigned", delivery_fee: coverageAvailable ? "95" : null}]);
  } finally { await db.close(); }
});

}
