import test from "node:test";
import assert from "node:assert/strict";
import { couriersForDispatch } from "../utils/dispatch-couriers.ts";

const couriers = [{ id: "a", full_name: "Cadete A" }, { id: "b", full_name: "Cadete B" }];
test("available couriers without a trip accept a first batch", () => {
  assert.deepEqual(couriersForDispatch(couriers, ["a"], []), [couriers[0]]);
});
test("an assigned trip still at the store accepts more orders", () => {
  const result = couriersForDispatch(couriers, ["a"], [{ id: "route", courier_id: "a", status: "assigned", route_orders: [{}, {}] }]);
  assert.deepEqual(result[0].vuelta, { id: "route", cantidad: 2 });
});
test("departed or unavailable couriers cannot receive more orders", () => {
  assert.deepEqual(couriersForDispatch(couriers, ["a"], [{ id: "route", courier_id: "a", status: "on_route" }]), []);
  assert.deepEqual(couriersForDispatch(couriers, [], [{ id: "route", courier_id: "a", status: "assigned" }]), []);
});
test("completed trips do not prevent a new trip", () => {
  assert.equal(couriersForDispatch(couriers, ["a"], [{ id: "route", courier_id: "a", status: "completed" }])[0].vuelta, undefined);
});
test("ambiguous multiple active trips are excluded", () => {
  assert.deepEqual(couriersForDispatch(couriers, ["a"], [
    { id: "route1", courier_id: "a", status: "assigned" },
    { id: "route2", courier_id: "a", status: "assigned" },
  ]), []);
});
