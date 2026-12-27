import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseDelysoftDemo, mergeDelysoftOrders } from "../utils/delysoft-demo.ts";

const fixture = JSON.parse(await readFile(new URL("./fixtures/delysoft-demo.json", import.meta.url), "utf8"));
const sample = () => structuredClone(fixture);

test("demo retains stable id, edited order and previous credit note separately", () => {
  const result = parseDelysoftDemo(sample());
  assert.equal(result.orders[0].id, "428028");
  assert.equal(result.orders[0].number, 70);
  assert.equal(result.orders[0].revision, 2);
  assert.equal(result.orders[0].total, 1339);
  assert.equal(result.orders[0].cancelled, false);
  assert.equal(result.orders[0].creditNote, false);
  assert.equal(result.orders[0].movements[1].creditNote, true);
  assert.equal(result.orders[0].movements[1].total, -1258);
});
test("deduplication uses id, keeps the newest revision and preserves repeated order numbers", () => {
  const first = sample(), older = sample(), other = sample();
  older.pedidos[0].revision = 1;
  other.pedidos[0].id = 99999;
  const result = mergeDelysoftOrders([parseDelysoftDemo(first), parseDelysoftDemo(older), parseDelysoftDemo(other)]);
  assert.equal(result.length, 2);
  assert.equal(result[0].revision, 2);
  assert.equal(result[0].number, result[1].number);
});
test("unchanged responses preserve the version without fabricating orders", () => {
  const data = sample(); data.estado = "sin_cambios"; delete data.pedidos;
  const result = parseDelysoftDemo(data);
  assert.equal(result.unchanged, true); assert.equal(result.version, fixture.version); assert.deepEqual(result.orders, []);
});
for (const field of ["modo", "local", "fuente"]) test(`rejects a response outside the demo scope (${field})`, () => {
  const data = sample(); data[field] = "another-source";
  assert.throws(() => parseDelysoftDemo(data), /demo/);
});
test("rejects a cursor from another snapshot", () => {
  const data = sample(); data.siguiente_cursor = `${"a".repeat(64)}:1`;
  assert.throws(() => parseDelysoftDemo(data), /continuación/);
});
test("rejects invalid source identifiers and amounts", () => {
  const data = sample(); data.pedidos[0].id = Number.MAX_SAFE_INTEGER + 1;
  assert.throws(() => parseDelysoftDemo(data), /identificador/);
  data.pedidos[0].id = 1; data.pedidos[0].total = "1339";
  assert.throws(() => parseDelysoftDemo(data), /importe/);
});
