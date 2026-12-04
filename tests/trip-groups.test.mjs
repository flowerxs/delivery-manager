import test from "node:test";
import assert from "node:assert/strict";
import { tripSizes } from "../utils/trip-groups.ts";

test("complete existing trips first and never move already assigned orders",()=>{
  assert.deepEqual(tripSizes(6,[1,0,0]),[3,3,0]);
  assert.deepEqual(tripSizes(3,[1,0,0]),[3,0,0]);
  assert.deepEqual(tripSizes(2,[1,0,0]),[1,0,0]);
  assert.deepEqual(tripSizes(8,[4,0,0]),[4,4,0]);
  assert.deepEqual(tripSizes(7,[5,0,0]),[5,0,0]); // Preserve a manual exception; never suggest adding to it.
});
