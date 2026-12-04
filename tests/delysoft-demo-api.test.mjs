import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { parseDelysoftDemo, mergeDelysoftOrders } from "../utils/delysoft-demo.ts";

const fixture = JSON.parse(await readFile(new URL("./fixtures/delysoft-demo.json", import.meta.url), "utf8"));
const source = await readFile(new URL("../app/api/delysoft/demo/route.ts", import.meta.url), "utf8");
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
async function invoke(body, { role = "operations", authenticated = true, pages = [fixture] } = {}) {
  const calls = [];
  const client = {
    auth: { getClaims: async () => ({ data: authenticated ? { claims: { sub: "staff" } } : null }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role }, error: null }) }) }) }),
  };
  const moduleExports = {};
  new Function("require", "exports", code)((path) => {
    if (path.endsWith("supabase/server")) return { createClient: async () => client };
    if (path.endsWith("supabase/jwks")) return { SUPABASE_JWKS: {} };
    if (path.endsWith("delysoft-demo")) return { parseDelysoftDemo, mergeDelysoftOrders };
    if (path.endsWith("misushi-mcp")) return { callMisushiTool: async (name, args) => { calls.push({ name, args }); return structuredClone(pages[Math.min(calls.length - 1, pages.length - 1)]); } };
    throw new Error(`Unexpected import ${path}`);
  }, moduleExports);
  const result = await moduleExports.POST(new Request("http://localhost/api/delysoft/demo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: result.status, data: await result.json(), calls };
}
test("only calls the demo tool and forwards the last version", async () => {
  const result = await invoke({ version: fixture.version, modo: "vivo", local: "other" });
  assert.equal(result.status, 200);
  assert.deepEqual(result.calls[0], { name: "pedidos_delysoft_en_directo", args: { local: "MISUSHI_MVD", modo: "demo", pedido: 70, incluir_contacto: true, limite: 50, desde_version: fixture.version } });
});
test("anonymous and courier accounts cannot query contacts", async () => {
  const anon = await invoke({}, { authenticated: false }), courier = await invoke({}, { role: "courier" });
  assert.equal(anon.status, 401); assert.equal(courier.status, 403);
  assert.equal(anon.calls.length + courier.calls.length, 0);
});
test("invalid version is rejected before contacting Misushi", async () => {
  const result = await invoke({ version: "invalid" });
  assert.equal(result.status, 400); assert.equal(result.calls.length, 0);
});
test("pagination keeps the same filters and does not merge snapshots", async () => {
  const first = structuredClone(fixture), second = structuredClone(fixture);
  first.siguiente_cursor = `${fixture.version}:1`;
  second.pedidos[0].id = 99999;
  const result = await invoke({}, { pages: [first, second] });
  assert.equal(result.status, 200); assert.equal(result.data.orders.length, 2);
  assert.equal(result.calls[1].args.cursor, first.siguiente_cursor);
  assert.equal(result.calls[1].args.pedido, 70);
  second.version = "a".repeat(64);
  assert.equal((await invoke({}, { pages: [first, second] })).status, 502);
});
test("repeated cursors cannot create an infinite request loop", async () => {
  const page = structuredClone(fixture); page.siguiente_cursor = `${fixture.version}:1`;
  const result = await invoke({}, { pages: [page] });
  assert.equal(result.status, 502); assert.equal(result.calls.length, 2);
});
