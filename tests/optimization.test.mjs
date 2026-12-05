import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { planningCourierSlots } from "../utils/planning-couriers.ts";
import { withDelysoftNumbers } from "../utils/order-numbers.ts";
import { MAX_TRIP_ORDERS, TRIP_COLORS, isFeasibleTrip, tripSizes } from "../utils/trip-groups.ts";
import { compareOrderAge } from "../utils/order-age.ts";

const source = await readFile(new URL("../app/api/rutas/optimizar/route.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const order = (id, status = "ready") => ({ id, status, fulfillment_type: "delivery", deleted_at: null, order_number: Number(id.replace(/\D/g, "")) || 1, customer_name: "Test", delivery_address: "Test street", delivery_latitude: -34.9, delivery_longitude: -56.16, zone: "Test", created_at: new Date(Date.UTC(2026,11,4,12,Number(id.replace(/\D/g,""))||0)).toISOString() });

async function calculate(ids, { busy = false, assigned = false, role = "operations", readyCount = 3, missingPoint = false, reverseQueue = false, preferClose = false, skipOldest = false, excludedOrders = false } = {}) {
  const couriers = ["a", "b", "c"].map((id) => ({ id, full_name: `Cadete ${id}`, role: "courier" }));
  const tables = {
    profiles: couriers,
    courier_shifts: couriers.map((c) => ({ courier_id: c.id, ended_at: null, is_available: true })),
    delivery_routes: busy || assigned ? [{ id: "trip", courier_id: "a", status: busy ? "on_route" : "assigned", route_orders: [{ stop_number: 1, orders: order("o0", "assigned") }] }] : [],
    orders: [...Array.from({ length: readyCount }, (_, i) => order(`o${i + 1}`)), order("kitchen", "preparing")],
  };
  if(missingPoint) tables.orders[0].delivery_latitude=null;
  // The oldest delivery is farther away; a geographic-only engine would drop it.
  if(preferClose) tables.orders[0].delivery_longitude=-56.4;
  if(reverseQueue) tables.orders.reverse();
  if(excludedOrders) tables.orders.push({...order("pickup"),fulfillment_type:"pickup"},{...order("deleted"),deleted_at:"2026-12-04T12:00:00Z"},{...order("pickup-kitchen","preparing"),fulfillment_type:"pickup"},{...order("deleted-kitchen","preparing"),deleted_at:"2026-12-04T12:00:00Z"});
  function query(table) {
    const filters = [];
    const q = {
      select() { return q; }, order() { return q; },
      eq(key, value) { filters.push((r) => r[key] === value); return q; },
      in(key, values) { filters.push((r) => values.includes(r[key])); return q; },
      is(key, value) { filters.push((r) => (r[key] ?? null) === value); return q; },
      async maybeSingle() { return { data: { role }, error: null }; },
      then(resolve, reject) { return Promise.resolve({ data: tables[table].filter((row) => filters.every((filter) => filter(row))), error: null }).then(resolve, reject); },
    };
    return q;
  }
  const client = { auth: { getClaims: async () => ({ data: { claims: { sub: "staff" } } }) }, from: query };
  const moduleExports = {};
  new Function("require", "exports", compiled)((path) => {
    if (path.endsWith("supabase/server")) return { createClient: async (token) => { assert.equal(token,"test-token"); return client; } };
    if (path.endsWith("supabase/jwks")) return { SUPABASE_JWKS: {} };
    if (path.endsWith("planning-couriers")) return { planningCourierSlots };
    if (path.endsWith("order-numbers")) return { withDelysoftNumbers };
    if (path.endsWith("trip-groups")) return { MAX_TRIP_ORDERS, TRIP_COLORS, isFeasibleTrip, tripSizes };
    if (path.endsWith("order-age")) return { compareOrderAge };
    throw new Error(`Unexpected import ${path}`);
  }, moduleExports);
  const savedFetch = globalThis.fetch, savedKey = process.env.OPENROUTESERVICE_API_KEY;
  const providerRequests = [];
  process.env.OPENROUTESERVICE_API_KEY = "test-only";
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith("/vroom/v0")) {
      providerRequests.push(body);
      const vehicles=body.vehicles.map(v=>({...v,jobs:[]}));
      const unassigned=[];
      const jobs=[...body.jobs].sort((a,b)=>b.skills.length-a.skills.length||(preferClose?b.location[0]-a.location[0]:0));
      for(const job of jobs) {
        if(skipOldest && job.id===1) { unassigned.push({id:job.id}); continue; }
        const vehicle=vehicles.find(v=>v.jobs.length<v.capacity[0]&&(job.skills.length===1||job.skills[1]===v.id));
        if(vehicle)vehicle.jobs.push(job);else unassigned.push({id:job.id});
      }
      return Response.json({ routes: vehicles.map(v=>({vehicle:v.id,steps:v.jobs.map(job=>({type:"job",id:job.id}))})),unassigned });
    }
    return Response.json({ features: [{ geometry: { coordinates: body.coordinates }, properties: { summary: { duration: body.coordinates.length * 100, distance: body.coordinates.length * 1000 } } }] });
  };
  try {
    const response = await moduleExports.POST(new Request("http://localhost/api/rutas/optimizar", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer test-token" }, body: JSON.stringify({ courierIds: ids }) }));
    return { status: response.status, data: await response.json(), providerRequests };
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.OPENROUTESERVICE_API_KEY; else process.env.OPENROUTESERVICE_API_KEY = savedKey;
  }
}

test("zero couriers returns an unassigned itinerary and kitchen recommendations", async () => {
  const result = await calculate([]);
  assert.equal(result.status, 200);
  assert.equal(result.data.planningOnly, true);
  assert.equal(result.data.routes[0].courierId, null);
  assert.equal(result.data.routes[0].stops.length, 3);
  assert.equal(result.data.recommendations[0].recommendedCourierId, null);
  assert.equal(result.data.recommendations[0].recommendedCourierName, null);
});
for (const ids of [["a"], ["a", "b"], ["a", "b", "c"]]) {
  test(`${ids.length} courier(s) can calculate without a minimum of three`, async () => {
    const result = await calculate(ids, {readyCount: ids.length*3});
    assert.equal(result.status, 200);
    assert.equal(result.data.planningOnly, false);
    assert.equal(result.providerRequests[0].vehicles.length, ids.length);
    assert.deepEqual(new Set(result.data.routes.map((r) => r.courierId)), new Set(ids));
  });
}
test("a courier already on the road becomes a planning-only itinerary", async () => {
  const result = await calculate(["a"], { busy: true });
  assert.equal(result.status, 200); assert.equal(result.data.planningOnly, true);
  assert.equal(result.data.routes[0].courierId, null);
});
test("a trip still at the store is included and its assigned order stays with that courier", async () => {
  const result = await calculate(["a", "b"], { assigned: true, readyCount:5 });
  assert.equal(result.status, 200);
  const route = result.data.routes.find((r) => r.courierId === "a");
  assert.deepEqual(route.existingOrderIds, ["o0"]);
  assert.ok(route.stops.some((o) => o.id === "o0"));
  assert.equal(result.data.routes.find((r) => r.courierId === "b").stops.some((o) => o.id === "o0"), false);
});
test("duplicate courier ids remain invalid", async () => {
  assert.equal((await calculate(["a", "a"])).status, 422);
});
test("courier accounts cannot calculate staff recommendations", async () => {
  assert.equal((await calculate([], { role: "courier" })).status, 403);
});
test("a large queue yields a proposed batch and leaves the rest waiting", async () => {
  const result = await calculate([], { readyCount: 26 });
  assert.equal(result.status, 200);
  assert.equal(result.data.routes[0].stops.length, 4);
  assert.equal(result.data.routes.length, 3);
  assert.equal(result.data.unassigned.length, 14);
});

test("pickup and deleted orders never enter routes, waiting stops or kitchen recommendations",async()=>{
  const result=await calculate(["a"],{readyCount:3,excludedOrders:true});
  assert.equal(result.status,200);
  const represented=[...result.data.routes.flatMap(r=>r.stops),...result.data.unassigned,...result.data.recommendations.map(r=>r.order)];
  assert.ok(represented.every(p=>!p.id.startsWith("pickup")&&!p.id.startsWith("deleted")));
  assert.equal(result.data.routes[0].stops.length,3);
});
test("two ready orders wait; a kitchen order can complete a feasible group",async()=>{
  const result=await calculate(["a"],{readyCount:2});
  assert.equal(result.status,200);assert.equal(result.data.routes[0].stops.length,0);
  assert.equal(result.data.unassigned.length,2);assert.equal(result.data.recommendations.length,1);
});

test("a distant oldest order is included before a nearby new order, even with an unsorted queue",async()=>{
  const result=await calculate(["a","b","c"],{readyCount:13,reverseQueue:true,preferClose:true});
  assert.equal(result.status,200);
  const assigned=result.data.routes.flatMap(r=>r.stops.map(o=>o.id));
  assert.ok(assigned.includes("o1")); assert.ok(!assigned.includes("o13"));
  assert.deepEqual(result.data.unassigned.map(o=>o.id),["o13"]);
  assert.equal(result.providerRequests[0].jobs.length,12);
  const oldestGroup=result.data.routes.find(r=>r.stops.some(o=>o.id==="o1"));
  assert.equal(oldestGroup.label,"Vuelta 1");
});

test("a 40-order pool cannot silently choose nearby new deliveries over old ones",async()=>{
  const result=await calculate(["a"],{readyCount:50,reverseQueue:true,preferClose:true});
  assert.equal(result.status,200);
  assert.deepEqual(new Set(result.data.routes.flatMap(r=>r.stops.map(o=>o.id))),new Set(Array.from({length:12},(_,i)=>`o${i+1}`)));
  assert.equal(result.data.unassigned.length,38);
  assert.equal(result.data.unassigned[0].id,"o13");
});

for (const ids of [[], ["a"], ["a", "b"]]) {
  test(`ten ready orders form three colored groups with ${ids.length} available couriers`, async () => {
    const result=await calculate(ids,{readyCount:10});
    assert.equal(result.status,200);
    assert.deepEqual(result.data.routes.map(r=>r.stops.length),[4,3,3]);
    assert.equal(result.data.unassigned.length,0);
    assert.equal(new Set(result.data.routes.map(r=>r.color)).size,3);
    assert.equal(result.data.routes.filter(r=>r.courierId===null).length,3-ids.length);
    assert.deepEqual(new Set(result.data.routes.map(r=>r.courierId).filter(Boolean)),new Set(ids));
    assert.equal(result.data.routes.flatMap(r=>r.stops).length,10);
    assert.equal(result.providerRequests[0].vehicles.length,3);
  });
}

test("an unreachable priority order causes a clear error instead of a newer substitute",async()=>{
  const result=await calculate(["a"],{readyCount:5,skipOldest:true});
  assert.equal(result.status,502);
  assert.match(result.data.error,/prioritario #1/);
});
test("one unlocated ready order waits without blocking the other complete trip",async()=>{
  const result=await calculate(["a"],{readyCount:4,missingPoint:true});
  assert.equal(result.status,200);assert.equal(result.data.routes[0].stops.length,3);
  assert.equal(result.data.readyWithoutCoordinates,1);assert.equal(result.data.unassigned[0].id,"o1");
});
for(const [count,sizes,waiting] of [[5,[4],1],[6,[3,3],0],[7,[4,3],0],[8,[4,4],0],[9,[3,3,3],0],[10,[4,3,3],0],[11,[4,4,3],0],[12,[4,4,4],0],[13,[4,4,4],1]]) {
  test(`${count} orders form full groups without a 1–2 order trip`,async()=>{
    const result=await calculate(["a","b","c"],{readyCount:count});
    assert.equal(result.status,200);
    const active=result.data.routes.filter(r=>r.stops.length);
    assert.deepEqual(active.map(r=>r.stops.length),sizes);assert.equal(result.data.unassigned.length,waiting);
    assert.ok(active.every(r=>r.feasible&&r.color&&r.label));
    assert.equal(new Set(active.map(r=>r.color)).size,active.length);
    const ids=[...active.flatMap(r=>r.stops),...result.data.unassigned].map(o=>o.id);
    assert.equal(ids.length,count);assert.equal(new Set(ids).size,count);
    assert.ok(result.providerRequests[0].vehicles.every(v=>v.capacity[0]>=3&&v.capacity[0]<=4));
  });
}
