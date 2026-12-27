import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { createHash } from "node:crypto";
import {isDelysoftPickup} from "../utils/delysoft-demo.ts";
const issueModule={};new Function("require","exports",ts.transpileModule(await readFile("utils/delysoft-source-issues.ts","utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(()=>({isDelysoftPickup}),issueModule);
const {missingDeliveryAddresses}=issueModule;

const code = ts.transpileModule(await readFile(new URL("../app/api/delysoft/sync/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
async function invoke({ role = "operations", auth = true, enabled = true, deliveryOnly = true, stateError = false, recent = false, stale = false, unchanged = false, rpcError = false, fullRead = false, observations = false, cashbox = false, cashboxStatus = {available:true}, boxFailure = false } = {}) {
  const calls = [], rpcCalls = [], clientTokens = [];
  const capturedAt = new Date(Date.now() - (stale ? 3600000 : 1000)).toISOString();
  const state = { enabled, delivery_only: deliveryOnly, version: "a".repeat(64), captured_at: capturedAt, last_run_at: recent ? new Date().toISOString() : null };
  const tables = { profiles: { role }, delysoft_sync_state: state, operating_shift_closures: { id: "closure" }, orders: [], delysoft_order_imports: [] };
  const db = {
    auth: { getClaims: async () => ({ data: auth ? { claims: { sub: "staff" } } : null }) },
    from(table) {
      const result = () => ({ data: tables[table], error: stateError && table === "delysoft_sync_state" ? { code: "PGRST205" } : null, count: 0 });
      const q = { select() { return q; }, eq() { return q; }, order() { return q; }, limit() { return q; }, is() { return q; }, not() { return q; }, or() { return q; }, in() { return q; }, maybeSingle: async () => result(), then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); } };
      return q;
    },
    rpc: async (name, args) => { rpcCalls.push({ name, args }); return { data: { imported: 2, excluded: 4 }, error: rpcError ? {} : null }; },
  };
  const exports = {};
  new Function("require", "exports", code)((path) => {
    if(path.endsWith("delysoft-cashbox-server"))return {loadCashboxState:async()=>cashbox?{revision:1,state:"abierta",initialized:true,source_version:"a".repeat(64),pending_event:null,checked_at:null}:null,observeCashbox:async()=>{if(boxFailure)throw new Error("box unavailable");return cashbox?cashboxStatus:{available:false};},readCashboxStatus:async()=>cashboxStatus};
    if (path === "node:crypto") return { createHash };
    if (path.endsWith("delysoft-source-issues")) return { missingDeliveryAddresses };
    if (path.endsWith("supabase/server")) return { createClient: async (token) => { clientTokens.push(token); return db; } };
    if (path.endsWith("supabase/jwks")) return { SUPABASE_JWKS: {} };
    if (path.endsWith("misushi-mcp")) return { callMisushiTool: () => {} };
    if (path.endsWith("delysoft-live")) return { readDelysoftLive: async (...args) => { calls.push(args); return { capturedAt, version: (unchanged ? "a" : "b").repeat(64), orders: unchanged && !observations ? [] : [{ id: "123", address: "Server source", phone: null, ...(observations ? { notes: "SOLICITA POS" } : {}) }, { id: "124", address: "Other source", phone: "090000000" }] }; } };
    if (path.endsWith("delysoft-address")) return { locateDelysoftAddress: async () => null };
    throw new Error(path);
  }, exports);
  const response = await exports.POST(new Request("http://localhost/api/delysoft/sync", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer test-token", ...(fullRead ? { "X-Delysoft-Full-Read": "1" } : {}) }, body: JSON.stringify({ orders: [{ id: "client-forged" }], local: "other", modo: "demo" }) }));
  return { status: response.status, result: await response.json(), calls, rpcCalls, clientTokens };
}
test("anonymous/courier cannot activate the receiver", async () => {
  for (const opts of [{ auth: false }, { role: "courier" }]) { const r = await invoke(opts); assert.ok([401,403].includes(r.status)); assert.equal(r.calls.length+r.rpcCalls.length,0); }
});
test("a prepared but disabled/missing database never calls Misushi or imports", async () => {
  for (const opts of [{ enabled: false }, { stateError: true }]) { const r = await invoke(opts); assert.equal(r.result.enabled,false); assert.equal(r.calls.length+r.rpcCalls.length,0); }
});
test("only server-read data is imported with persistent version and closure protection", async () => {
  const r = await invoke(); assert.equal(r.status,200);
  assert.deepEqual(r.clientTokens,["test-token"]);
  assert.equal(r.calls[0][2],"a".repeat(64));
  assert.deepEqual(r.rpcCalls[0].args.p_orders,[{ id: "123", address: "Server source", phone: "" }, { id: "124", address: "Other source", phone: "090000000" }]);
  assert.equal(r.rpcCalls[0].args.p_expected_closure,"closure"); assert.equal(r.result.excluded,4);
});
test("the old importer cannot write again before the delivery-only upgrade", async () => {
  const r = await invoke({ deliveryOnly: false }); assert.equal(r.status,503); assert.equal(r.calls.length+r.rpcCalls.length,0);
});
test("stale PC1 data never writes orders; a database failure is not reported as success", async () => {
  const stale = await invoke({ stale: true }); assert.equal(stale.status,503); assert.equal(stale.rpcCalls.length,0);
  assert.equal(stale.result.code,"PC1_STALE");
  assert.ok(Number.isFinite(Date.parse(stale.result.capturedAt)));
  assert.equal((await invoke({ rpcError:true })).status,502);
});
test("another tablet's recent consultation does not download the snapshot again", async () => {
  const r = await invoke({ recent:true }); assert.equal(r.status,200); assert.equal(r.result.unchanged,true); assert.equal(r.calls.length,0);
  assert.equal(r.result.version,"a".repeat(64));
  assert.match(r.result.dataVersion,/^[a-f0-9]{64}$/);
});

test("an unchanged confirmed source can be idle without rejecting it or importing old data",async()=>{
  const r=await invoke({stale:true,unchanged:true});assert.equal(r.status,200);assert.equal(r.result.idle,true);assert.equal(r.result.unchanged,true);assert.equal(r.result.version,"a".repeat(64));assert.equal(r.rpcCalls.length,0);assert.equal(r.result.imported,0);
});

test("a successful new version is returned so screens can detect newly committed orders",async()=>{
  const r=await invoke();assert.equal(r.result.version,"b".repeat(64));assert.equal(r.result.imported,2);
});

test("a new screen requests a complete server snapshot for source issue diagnostics",async()=>{
  const r=await invoke({fullRead:true,recent:true});assert.equal(r.status,200);assert.equal(r.calls.length,1);assert.equal(r.calls[0][2],undefined);assert.equal(r.result.missingAddressCount,0);
});

test("a full fresh read enriches observations without waiting for a new ticket revision", async()=>{
 const r=await invoke({fullRead:true,unchanged:true,observations:true});
 assert.equal(r.status,200);assert.equal(r.rpcCalls.length,1);assert.equal(r.rpcCalls[0].args.p_orders[0].notes,"SOLICITA POS");
 const stale=await invoke({fullRead:true,unchanged:true,observations:true,stale:true});
 assert.equal(stale.status,200);assert.equal(stale.rpcCalls.length,0);
});

test('closed or pending cashbox stops importing without disabling reception or losing source data',async()=>{
 for(const cashboxStatus of [{available:true,state:'cerrada',blocked:true},{available:true,state:'abierta',blocked:true,eventStatus:'pending',eventId:'event'}]){
 const r=await invoke({cashbox:true,cashboxStatus});assert.equal(r.status,200);assert.equal(r.result.enabled,true);assert.equal(r.result.cashbox.blocked,true);assert.equal(r.rpcCalls.length,0);assert.equal(r.result.imported,0);
 }
});
test('a cashbox-only transition is processed even if the order capture is old, without replaying stale orders',async()=>{
 const r=await invoke({cashbox:true,stale:true,cashboxStatus:{available:true,changed:true,state:'abierta',turn:'nocturna'}});assert.equal(r.status,200);assert.equal(r.result.cashbox.changed,true);assert.equal(r.rpcCalls.length,0);
});
test('first open cashbox baseline allows the existing importer and a box failure never imports past an uncertain boundary',async()=>{
 const baseline=await invoke({cashbox:true,cashboxStatus:{available:true,baseline:true,state:'abierta',blocked:false}});assert.equal(baseline.status,200);assert.equal(baseline.rpcCalls.length,1);
 const failure=await invoke({cashbox:true,boxFailure:true});assert.equal(failure.status,502);assert.equal(failure.rpcCalls.length,0);
});
