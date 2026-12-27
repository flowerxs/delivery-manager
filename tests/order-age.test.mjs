import test from "node:test";
import assert from "node:assert/strict";
import { compareOrderAge, olderOrdersLeftBehind } from "../utils/order-age.ts";

const ready = [
  { id: "old", order_number: 90, created_at: "2026-12-04T16:00:00Z" },
  { id: "middle", order_number: 1, created_at: "2026-12-04T16:10:00Z" },
  { id: "new", order_number: 2, created_at: "2026-12-04T16:20:00Z" },
];
test("age uses entry timestamp, not repeated or reset ticket numbers", () => {
  assert.deepEqual([...ready].reverse().sort(compareOrderAge).map(p=>p.id),["old","middle","new"]);
});
test("manual exceptions detect any older ready order left behind, including an unlocated one", () => {
  assert.deepEqual(olderOrdersLeftBehind(ready,["old","new"]).map(p=>p.id),["middle"]);
  assert.deepEqual(olderOrdersLeftBehind(ready,["new"]).map(p=>p.id),["old","middle"]);
  assert.deepEqual(olderOrdersLeftBehind(ready,["old"]),[]);
});
test("missing timestamps cannot fabricate an age warning and inputs are not mutated", () => {
  const original=structuredClone(ready);
  assert.deepEqual(olderOrdersLeftBehind([...ready,{id:"unknown"}],["unknown"]),[]);
  assert.deepEqual(olderOrdersLeftBehind(ready,[]),[]);
  assert.deepEqual(ready,original);
});
