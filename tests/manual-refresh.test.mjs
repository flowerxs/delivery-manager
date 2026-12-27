import test from "node:test";
import assert from "node:assert/strict";
import { registerManualRefresh, requestManualRefresh } from "../utils/supabase/manual-refresh.ts";

test("manual refresh receives orders before querying screens and shares concurrent clicks", async () => {
  const sequence = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const screen = registerManualRefresh(async () => { sequence.push("screen"); return true; });
  const source = registerManualRefresh(async () => { sequence.push("source"); await gate; sequence.push("received"); return true; }, true);
  try {
    const first = requestManualRefresh();
    assert.equal(requestManualRefresh(), first);
    assert.deepEqual(sequence, ["source"]);
    release();
    await first;
    assert.deepEqual(sequence, ["source", "received", "screen"]);
  } finally { screen(); source(); }
});

test("a disconnected source still refreshes stored orders and reports partial failure", async () => {
  let displayed = false;
  const source = registerManualRefresh(async () => { throw new Error("offline"); }, true);
  const screen = registerManualRefresh(async () => { displayed = true; return true; });
  try {
    await assert.rejects(requestManualRefresh(), /todos los datos/);
    assert.equal(displayed, true);
  } finally { source(); screen(); }
});

test("a failed screen reports failure and a later click can recover", async () => {
  let succeeds = false;
  const unregister = registerManualRefresh(async () => succeeds);
  try {
    await assert.rejects(requestManualRefresh(), /todos los datos/);
    succeeds = true;
    await requestManualRefresh();
  } finally { unregister(); }
  await assert.rejects(requestManualRefresh(), /todavía está cargando/);
});
