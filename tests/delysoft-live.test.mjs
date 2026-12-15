import {parseDelysoftCashbox} from "../utils/delysoft-cashbox.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { isDelysoftPickup, delysoftPositiveInteger, parseDelysoftDemo } from "../utils/delysoft-demo.ts";
import { locateDelysoftAddress } from "../utils/delysoft-address.ts";
import { withDelysoftNumbers } from "../utils/order-numbers.ts";

const code = ts.transpileModule(await readFile(new URL("../utils/delysoft-live.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exports = {};
new Function("require", "exports", code)(() => ({ parseDelysoftCashbox,isDelysoftPickup, delysoftPositiveInteger, parseDelysoftDemo }), exports);
const { isPedidosYa, isNonDelivery, montevideoDate, readDelysoftLive } = exports;
const fixture = JSON.parse(await readFile(new URL("./fixtures/delysoft-demo.json", import.meta.url), "utf8"));
function page() { const p = structuredClone(fixture); p.modo = "vivo"; p.capturado_en = "2026-12-04T15:00:00Z"; p.pedidos[0].fecha_local = "2026-12-04T11:37:00.000"; return p; }

test("matches the confirmed PYA dispatch marker and spelling variants", () => {
  for (const text of ["[Entrega] – CADETERÍA PYA –", "cadeteria pya", "PedidosYa", "PEDIDOS YA"]) assert.equal(isPedidosYa(text), true);
  for (const text of ["Calle Prueba 123 / 456", "Pya esquina 25", "Cadetería del local"]) assert.equal(isPedidosYa(text), false);
});
test("the operating date follows Montevideo at midnight", () => {
  assert.equal(montevideoDate(new Date("2026-12-05T02:30:00Z")), "2026-12-04");
});

test("Menteo deliveries with a valid address are retained regardless of web channel",async()=>{
  const p=page();p.pedidos[0].origen="Menteo";p.pedidos[0].canal="web";p.pedidos[0].direccion_entrega="Calle Prueba 123 /201/7";
  const result=await readDelysoftLive(async()=>p,"2026-12-04");
  assert.equal(result.orders.length,1);assert.equal(result.orders[0].address,"Calle Prueba 123 /201/7");assert.equal(isPedidosYa(result.orders[0].address),false);assert.equal(isNonDelivery(result.orders[0].address),false);
});
test("tables and local pickups cannot become courier stops; contact is not a discriminator", () => {
  for (const address of ["", "Sin dirección", "RETIRA EN EL LOCAL", "Retiro", "MESA 3", "[Entrega] – RETIRA EN EL LOCAL –"]) assert.equal(isNonDelivery(address),true);
  for (const address of ["Calle Prueba 123", "Calle Retiro 123", "Pasaje Mesas 40"]) assert.equal(isNonDelivery(address),false);
});
test("reads real pages with fixed scope, today only, stable identity and highest revision", async () => {
  const one = page(), two = page(), calls = [];
  one.siguiente_cursor = `${one.version}:1`;
  two.pedidos[0].revision = 3;
  two.pedidos.push({ ...two.pedidos[0], id: 999, fecha_local: "2026-12-03T23:00:00" });
  const data = await readDelysoftLive(async (tool, args) => { calls.push({ tool, args }); return calls.length === 1 ? one : two; }, "2026-12-04");
  assert.equal(data.orders.length, 1); assert.equal(data.orders[0].revision, 3);
  assert.equal(data.orders[0].creditNote, false); // An older credit note is not a cancellation of the current version.
  assert.equal(calls[0].args.modo, "vivo"); assert.equal(calls[0].args.local, "MISUSHI_MVD");
  assert.equal(calls[1].args.cursor, one.siguiente_cursor);
});
test("rejects demo, missing timestamps and cursor loops; restarts rather than mixing snapshots", async () => {
  await assert.rejects(readDelysoftLive(async () => fixture), /disponible/);
  const one = page(), two = page(); one.siguiente_cursor = `${one.version}:1`; two.version = "a".repeat(64);
  let n = 0;
  const restarted = await readDelysoftLive(async () => n++ ? two : one,"2026-12-04");
  assert.equal(restarted.version,two.version); assert.equal(n,3);
  const bad = page(); bad.capturado_en = null;
  await assert.rejects(readDelysoftLive(async () => bad), /fecha de lectura/);
  await assert.rejects(readDelysoftLive(async () => one), /repitió/);
});
test("a cursor invalidated by PC1 restarts the whole read once and keeps no partial orders", async () => {
  const first = page(), fresh = page(); first.siguiente_cursor = `${first.version}:1`;
  fresh.version="b".repeat(64); fresh.pedidos[0].id=777;
  const calls=[];
  const result=await readDelysoftLive(async (_name,args)=>{calls.push(args);return calls.length===1?first:calls.length===2?{estado:"cursor_obsoleto"}:fresh;},"2026-12-04");
  assert.deepEqual(result.orders.map(o=>o.id),["777"]);
  assert.equal(calls.length,3); assert.equal(calls[2].cursor,undefined);
  let count=0;
  await assert.rejects(readDelysoftLive(async()=>++count%2?first:{estado:"cursor_obsoleto"},"2026-12-04"),/cambió/);
  assert.equal(count,4);
});
test("a temporarily unavailable first page gets one fresh read, with no indefinite retries", async()=>{
  let count=0;
  const result=await readDelysoftLive(async()=>++count===1?{modo:"vivo",estado:"pendiente_pc1"}:page(),"2026-12-04");
  assert.equal(count,2);assert.equal(result.orders.length,1);
  count=0;
  await assert.rejects(readDelysoftLive(async()=>{count++;return{modo:"vivo",estado:"pendiente_pc1"};},"2026-12-04"),/disponible/);
  assert.equal(count,2);
});
test("a service of 100 orders is read across two pages without losing repeated ticket numbers", async () => {
  const first = page(), second = page();
  first.pedidos = Array.from({ length: 50 }, (_, i) => ({ ...first.pedidos[0], id: 1000 + i, numero: i + 1 }));
  second.pedidos = Array.from({ length: 50 }, (_, i) => ({ ...second.pedidos[0], id: 1050 + i, numero: i + 1 }));
  first.siguiente_cursor = `${first.version}:50`;
  second.siguiente_cursor = null;
  let calls = 0;
  const snapshot = await readDelysoftLive(async () => ++calls === 1 ? first : second, "2026-12-04");
  assert.equal(calls, 2);
  assert.equal(snapshot.orders.length, 100);
  assert.equal(new Set(snapshot.orders.map((order) => order.id)).size, 100);
});

test("two tickets may share a display number without sharing identity", () => {
  const original = [{ order_number: 30, delysoft_order_number: 1 }, { order_number: 31, delysoft_order_number: 1 }, { order_number: 32 }];
  assert.deepEqual(withDelysoftNumbers(original).map((o) => o.order_number), [1, 1, 32]);
  assert.equal(original[0].order_number, 30);
  assert.equal(withDelysoftNumbers({ route_orders: [{ orders: original[0] }] }).route_orders[0].orders.order_number, 1);
});
test("forwards the persisted version and accepts sin_cambios without inventing orders", async () => {
  const p = page(); p.estado = "sin_cambios"; delete p.pedidos;
  const result = await readDelysoftLive(async (_name, args) => { assert.equal(args.desde_version,p.version); return p; }, "2026-12-04",p.version);
  assert.deepEqual(result.orders,[]);
  await assert.rejects(readDelysoftLive(async () => p,"2026-12-04"),/sin cambios/);
});
test("exact address matching preserves apartment and never picks an ambiguous street", async () => {
  const calls = [];
  const point = { latitude: -34.91, longitude: -56.16, approximate: false, quoteable: true, zone: { id: "z", name: "Test", fee: 95 } };
  const call = async (name, args) => { calls.push({ name, args }); return name === "buscar_direccion_envios" ? { sesion_id: "s", busqueda_id: "b", sugerencias: [{ placeId: "p", label: "Calle Prueba 123, Montevideo" }] } : { direccion: point }; };
  assert.equal((await locateDelysoftAddress("[Entrega] Calle Prueba 123 / 701, entre A y B", call)).zone.fee, 95);
  assert.equal(calls[0].args.direccion, "Calle Prueba 123, Montevideo");
  assert.equal(await locateDelysoftAddress("Otra calle 123", call), null);
  point.approximate = true; assert.equal(await locateDelysoftAddress("Calle Prueba 123", call), null);
  assert.equal(await locateDelysoftAddress("Sin puerta", call), null);
});
test("recognizes official street titles and Francisco abbreviation without fuzzy matching", async () => {
  const point = { latitude: -34.91, longitude: -56.16, approximate: false, quoteable: true, zone: { id: "z", name: "Test", fee: 95 } };
  for (const [ticket,label] of [
    ["Urquiza 3031 / 408, entre A y B","Gral. Urquiza 3031"],
    ["Hugo Antuna 3533, entre A y B","Doctor Hugo Antuña 3533"],
    ["Pedro Francisco Berro 666 / 701","Pedro Fco. Berro 666"],
    ["Bulevar España 2700","Bvar. España 2700"],
    ["C. Cnel. Brandzen 1964","Coronel Brandzen 1964"],
    ["18 de Julio 1000","Av. 18 de Julio 1000"],
    ["Pouey 2637, entre A y B","Doctor Enrique Pouey 2637"],
  ]) {
    const calls = [];
    const result = await locateDelysoftAddress(ticket,async (name) => {
      calls.push(name);
      return name === "buscar_direccion_envios" ? { sesion_id: "s", busqueda_id: "b", sugerencias: [{ placeId: "exact", label }] } : { direccion: point };
    });
    assert.equal(result?.zone.fee,95,`${ticket} should match ${label}`);
    assert.equal(calls.length,2);
  }
});
test("rejects another door and street; checks coverage for multiple precise candidates", async () => {
  let suggestions = [{ placeId: "wrong-door", label: "Gral. Urquiza 3032" }];
  let quoted = 0;
  const point = { latitude: -34.91, longitude: -56.16, approximate: false, quoteable: false, zone: null };
  const call = async (name) => {
    if (name === "buscar_direccion_envios") return { sesion_id: "s", busqueda_id: "b", sugerencias: suggestions };
    quoted++; return { direccion: point };
  };
  assert.equal(await locateDelysoftAddress("Urquiza 3031",call),null);
  suggestions = [{ placeId: "other-street", label: "Otra Calle 3031" }];
  assert.equal(await locateDelysoftAddress("Urquiza 3031",call),null);
  suggestions = [{ placeId: "a", label: "General Urquiza 3031" },{ placeId: "b", label: "Urquiza 3031" }];
  assert.equal(await locateDelysoftAddress("Urquiza 3031",call),null);
  assert.equal(quoted,2);
  suggestions = [{ placeId: "a", label: "General Urquiza 3031" }];
  assert.equal(await locateDelysoftAddress("Urquiza 3031",call),null);
  assert.equal(quoted,3);
});

test("live receipt accepts numeric strings and ignores unused movement identifiers", async () => {
  const p = page();
  const order = p.pedidos[0];
  order.id = String(order.id);
  order.numero = String(order.numero);
  order.revision = String(order.revision);
  order.movimientos = [{id: 0}];
  const result = await readDelysoftLive(async () => p, "2026-12-04");
  assert.equal(result.orders[0].id, order.id);
  assert.equal(result.orders[0].number, Number(order.numero));
  assert.deepEqual(result.orders[0].movements, []);
  p.pedidos[0].id = "invalid";
  await assert.rejects(readDelysoftLive(async () => p, "2026-12-04"), /pedido\.id/);
});

test("a comanda with an invalid number does not block valid comandas on the same page", async () => {
  const p = page();
  const valid = p.pedidos[0];
  p.pedidos.unshift({ ...valid, id: 999, numero: 0 });
  p.pedidos.push({ ...valid, id: 1000, numero: " 014 " });
  const result = await readDelysoftLive(async () => p, "2026-12-04");
  assert.equal(result.invalidOrderNumbers, 1);
  assert.deepEqual(result.orders.map(order => order.number), [valid.numero, 14]);
});

test("invalid ticket alerts only count comandas after the last closure", async () => {
  const p = page();
  const base = p.pedidos[0];
  p.pedidos = [
    { ...base, id: 901, numero: 0, fecha_local: "2026-12-04T11:59:59" },
    { ...base, id: 902, numero: 0, fecha_local: "2026-12-04T12:00:00" },
    { ...base, id: 903, numero: 0 },
    { ...base, id: 904, numero: 1, fecha_local: "2026-12-04T12:00:01" },
  ];
  delete p.pedidos[2].fecha_local;
  const closedAt = "2026-12-04T15:00:00Z";
  assert.equal((await readDelysoftLive(async () => p, "2026-12-04", undefined, closedAt)).invalidOrderNumbers, 0);
  p.pedidos.push({ ...base, id: 905, numero: 0, fecha_local: "2026-12-04T12:00:02" });
  const after = await readDelysoftLive(async () => p, "2026-12-04", undefined, closedAt);
  assert.equal(after.invalidOrderNumbers, 1);
  assert.equal(after.orders.length, 1);
});

test('explicit prior non-credit movement IDs survive live parsing without trusting display numbers or malformed movements',async()=>{
 const p=page();p.pedidos[0].movimientos=[{id:123,nota_credito:false},{id:'124',nota_credito:false},{id:125,nota_credito:true},{id:126},{id:0,nota_credito:false},null];
 const result=await readDelysoftLive(async()=>p,'2026-12-04');assert.deepEqual(result.orders[0].previousSourceIds,['123','124']);assert.deepEqual(result.orders[0].movements,[]);
});

 test("a replacement invoice keeps the comanda and address despite a historical credit note",async()=>{
 const p=page(),original=structuredClone(p.pedidos[0]);
 Object.assign(p.pedidos[0],{id:23456,revision:3,nota_credito:false,cancelado:false,devuelto:false,movimientos:[{id:12345,nota_credito:false},{id:12346,nota_credito:true}]});
 const result=await readDelysoftLive(async()=>p,"2026-12-04");
 assert.equal(result.orders.length,1);const current=result.orders[0];
 assert.equal(current.id,"23456");assert.equal(current.number,Number(original.numero));assert.equal(current.address,original.direccion_entrega);
 assert.equal(current.creditNote,false);assert.equal(current.cancelled,false);assert.deepEqual(current.previousSourceIds,["12345"]);
 });
 test("the same comanda and address cannot invent an invoice predecessor",async()=>{
 const p=page();Object.assign(p.pedidos[0],{id:23456,movimientos:[]});
 const result=await readDelysoftLive(async()=>p,"2026-12-04");assert.deepEqual(result.orders[0].previousSourceIds,[]);
 });

test('cashbox changes are retained on an unchanged order response even with an old order capture',async()=>{
 const p=page();p.caja={estado:'cerrada',turno:null};p.estado='sin_cambios';p.pedidos=[];
 const result=await readDelysoftLive(async()=>p,'2026-12-04',p.version);assert.deepEqual(result.cashbox,{state:'cerrada',turn:null});assert.equal(result.orders.length,0);
});
test('a cashbox disagreement across pages cannot trigger a closure from a partial snapshot',async()=>{
 const a=page(),b=page();a.caja={estado:'abierta',turno:'mediodia'};b.caja={estado:'cerrada',turno:null};a.siguiente_cursor=a.version+':1';let calls=0;
 await assert.rejects(readDelysoftLive(async()=>++calls%2?a:b,'2026-12-04'),/cambió/);
});
