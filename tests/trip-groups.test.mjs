import test from "node:test";
import assert from "node:assert/strict";
import { isFeasibleTrip, planTrips } from "../utils/trip-groups.ts";

test("recommendations can have one, two, three or four stops", () => {
  for (const n of [1,2,3,4]) assert.ok(isFeasibleTrip(n));
  assert.equal(isFeasibleTrip(0), false);
  assert.equal(isFeasibleTrip(5), false);
});

test("keeps nearby deliveries together and splits a prolonged detour into a separate trip", () => {
  const matrix = [
    [0, 600, 650, 700, 900],
    [600, 0, 60, 60, 2100],
    [650, 60, 0, 60, 2100],
    [700, 60, 60, 0, 2100],
    [900, 2100, 2100, 2100, 0],
  ];
  const { trips } = planTrips(matrix, [[1], [], []], 2);
  assert.equal(trips[0].stops[0], 1);
  assert.ok(trips.some(t => t.stops.length === 1 && t.stops[0] === 4));
  assert.ok(trips.every(t => t.seconds < 2400));
});
