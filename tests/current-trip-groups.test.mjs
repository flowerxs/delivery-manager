import test from "node:test";
import assert from "node:assert/strict";
import { retainCurrentTrips } from "../utils/current-trip-groups.ts";

const order=(id)=>({id,delivery_latitude:-34.91,delivery_longitude:-56.16});
const ready=["a","b","c","d","e","f"].map(order);
const trips=[{courierId:"one",color:"blue",stops:ready.slice(0,3)},{courierId:"two",color:"green",stops:ready.slice(3)}];
test("a kitchen update or new ready order preserves existing groups and their colors",()=>{
  assert.deepEqual(retainCurrentTrips(trips,ready,[]),trips);
  const result=retainCurrentTrips(trips,[...ready,order("new")],[]);
  assert.equal(result[0],trips[0]);assert.equal(result[1],trips[1]);
  assert.ok(result.every(r=>r.stops.every(p=>p.id!=="new")));
});
test("removing a stop invalidates only its group, not the other colors",()=>{
  assert.deepEqual(retainCurrentTrips(trips,ready.slice(1),[]),[trips[1]]);
});
test("an address relocation invalidates only that route",()=>{
  const changed=ready.map(p=>p.id==="a"?{...p,delivery_latitude:-34.95}:p);
  assert.deepEqual(retainCurrentTrips(trips,changed,[]),[trips[1]]);
});
test("a stop can remain with its assigned courier at the store, but cannot switch couriers silently",()=>{
  assert.deepEqual(retainCurrentTrips(trips,ready.slice(1),[{courierId:"one",orderIds:["a"]}]),trips);
  assert.deepEqual(retainCurrentTrips(trips,ready.slice(1),[{courierId:"other",orderIds:["a"]}]),[trips[1]]);
});
test("a fully assigned group disappears from ready-order proposals",()=>{
  assert.deepEqual(retainCurrentTrips(trips,ready.slice(3),[{courierId:"one",orderIds:["a","b","c"]}]),[trips[1]]);
});
