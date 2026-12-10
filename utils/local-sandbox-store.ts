import { paymentPayload } from "./order-payments";
import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";

type Row = Record<string, unknown>;
export type SandboxState = { tables: Record<string, Row[]> };
export type SandboxRequest = { path: string; query: string; method: string; body: Row | Row[] | null; accept?: string; prefer?: string };
const statePath = path.join(process.cwd(), ".codex", "local-sandbox.json");
let queue: Promise<unknown> = Promise.resolve();

function matches(row: Row, params: URLSearchParams) {
  for (const [key, raw] of params) {
    if (["select", "order", "limit", "offset"].includes(key)) continue;
    if (key.includes(".") || key === "or") throw new Error("Este filtro no está habilitado en la prueba local.");
    const value = row[key];
    const equal = (expected: string) => expected === "null" ? value == null : String(value) === expected;
    if (raw.startsWith("eq.") && !equal(raw.slice(3))) return false;
    if (raw.startsWith("neq.") && equal(raw.slice(4))) return false;
    if (raw.startsWith("is.") && !equal(raw.slice(3))) return false;
    if (raw.startsWith("not.is.") && equal(raw.slice(7))) return false;
    if (raw.startsWith("in.(") && !raw.slice(4, -1).split(",").map(s => s.replace(/^"|"$/g, "")).includes(String(value))) return false;
    if (!["eq.", "neq.", "is.", "not.is.", "in.("].some(prefix => raw.startsWith(prefix))) throw new Error("Filtro no disponible en la prueba local.");
  }
  return true;
}
function joined(state: SandboxState, table: string, rows: Row[]) {
  const orders = state.tables.orders ?? [];
  const links = state.tables.route_orders ?? [];
  if (table === "delivery_routes") return rows.map(r => ({ ...r, route_orders: links.filter(l => l.route_id === r.id).map(l => ({ ...l, orders: orders.find(o => o.id === l.order_id) ?? null })) }));
  if (table === "route_orders") return rows.map(l => ({ ...l, orders: orders.find(o => o.id === l.order_id) ?? null }));
  return rows;
}
function recalculate(state: SandboxState, courierId: unknown) {
  const shift = state.tables.courier_shifts.find(s => s.courier_id === courierId && s.ended_at == null);
  if (!shift) return;
  const ledger = state.tables.courier_shift_orders.filter(o => o.courier_shift_id === shift.id);
  shift.delivery_fee_total = ledger.reduce((n, o) => n + Number(o.delivery_fee ?? 0), 0);
  shift.assigned_order_count = ledger.length;
  shift.orders_without_fee_count = ledger.filter(o => o.delivery_fee == null).length;
  shift.delivery_zone_totals = Object.fromEntries([...new Set(ledger.map(o => String(o.zone)))].map(zone => [zone, { name: zone, total: ledger.filter(o => o.zone === zone).reduce((n, o) => n + Number(o.delivery_fee ?? 0), 0) }]));
}
function rpc(state: SandboxState, name: string, args: Row, actor: string) {
  const t = state.tables;
  if (name === "assign_delivery_route_with_payment" || name === "assign_delivery_route_with_pos" || name === "assign_delivery_route_with_delysoft") {
    if (!Array.isArray(args.p_order_ids)) throw new Error("Elegí los pedidos.");
    const payments = paymentPayload(args.p_order_ids as string[], (args.p_payment_methods ?? {}) as Record<string, unknown>);
    const pos = t.courier_shifts.find(s => s.courier_id === args.p_courier_id && s.ended_at == null)?.pos_number;
    if (name !== "assign_delivery_route_with_payment" && Object.values(payments).includes("pos") && !pos) throw new Error("Elegí el POS del cadete desde Cadetes.");
    const routeId = rpc(state, "assign_delivery_route", args, actor) as string;
    const rows = t.order_payment_methods ??= [];
    for (const id of args.p_order_ids) {
      const previous = rows.find(p => p.order_id === id);
      const value = { order_id: id, route_id: routeId, method: payments[String(id)], pos_number: payments[String(id)] === "pos" ? pos : null, assigned_by: actor, assigned_at: new Date().toISOString() };
      if (previous) Object.assign(previous, value); else rows.push(value);
    }
    return routeId;
  }
  if (name === "assign_delivery_route") {
    const ids = args.p_order_ids;
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) throw new Error("Elegí pedidos de prueba.");
    const shift = t.courier_shifts.find(s => s.courier_id === args.p_courier_id && s.ended_at == null && s.is_available);
    if (!shift) throw new Error("El cadete no está disponible en la prueba.");
    const active = t.delivery_routes.filter(r => r.courier_id === args.p_courier_id && ["assigned", "on_route"].includes(String(r.status)));
    if (active.length > 1 || active.some(r => r.status === "on_route")) throw new Error("El cadete ya salió del local.");
    const orders = ids.map(id => t.orders.find(o => o.id === id));
    if (orders.some(o => !o || o.status !== "ready" || o.fulfillment_type !== "delivery" || o.deleted_at || !Number.isFinite(o.delivery_latitude) || !Number.isFinite(o.delivery_longitude))) throw new Error("Un pedido cambió o no tiene ubicación.");
    const route = active[0] ?? { id: randomUUID(), courier_id: args.p_courier_id, status: "assigned", assigned_by: actor, created_at: new Date().toISOString() };
    if (!active.length) t.delivery_routes.push(route);
    let stop = t.route_orders.filter(r => r.route_id === route.id).length;
    for (const order of orders as Row[]) {
      order.status = "assigned";
      t.route_orders.push({ route_id: route.id, order_id: order.id, stop_number: ++stop });
      t.courier_shift_orders.push({ id: randomUUID(), courier_shift_id: shift.id, courier_id: args.p_courier_id, order_id: order.id, order_number: order.order_number, delivery_fee: order.delivery_fee, zone: order.zone });
    }
    recalculate(state, args.p_courier_id);
    return route.id;
  }
  if (name === "close_delivery_route") {
    const route = t.delivery_routes.find(r => r.id === args.p_route_id && ["assigned", "on_route"].includes(String(r.status)));
    if (!route || !["complete", "cancel"].includes(String(args.p_action))) throw new Error("La vuelta ya cambió.");
    const links = t.route_orders.filter(l => l.route_id === route.id);
    const expected = args.p_expected_order_ids;
    if (!Array.isArray(expected) || expected.length !== links.length || links.some(l => !expected.includes(l.order_id))) throw new Error("La vuelta cambió. Actualizá.");
    const pending = t.orders.filter(o => links.some(l => l.order_id === o.id) && o.status !== "delivered");
    if (args.p_action === "complete" && pending.length && args.p_confirm_delivered !== true) throw new Error("Confirmá la entrega de los pedidos de prueba.");
    for (const order of pending) order.status = args.p_action === "cancel" ? "ready" : "delivered";
    if (args.p_action === "cancel") {
      const reverted = new Set(pending.map(o => o.id));
      t.courier_shift_orders = t.courier_shift_orders.filter(o => !reverted.has(o.order_id));
      t.route_orders = t.route_orders.filter(l => l.route_id !== route.id || !reverted.has(l.order_id));
    }
    route.status = args.p_action === "cancel" ? "cancelled" : "completed";
    recalculate(state, route.courier_id);
    return null;
  }
  if (name === "locate_delysoft_order" || name === "locate_delysoft_order_with_memory") {
    const order=t.orders.find(o=>o.id===args.p_order_id);
    if(!order||order.delivery_address!==args.p_expected_address||!["pending","preparing","ready"].includes(String(order.status))||t.route_orders.some(r=>r.order_id===order.id))throw new Error("El pedido cambió o ya tiene una vuelta.");
    if(typeof args.p_latitude!=="number"||args.p_latitude< -35.1||args.p_latitude> -34.5||!Number.isFinite(args.p_latitude)||typeof args.p_longitude!=="number"||args.p_longitude< -56.6||args.p_longitude> -55.7||!Number.isFinite(args.p_longitude)||typeof args.p_fee!=="number"||!Number.isFinite(args.p_fee)||args.p_fee<0||args.p_fee>10000||typeof args.p_zone_id!=="string"||!args.p_zone_id||typeof args.p_zone_name!=="string"||!args.p_zone_name)throw new Error("La ubicación o tarifa no es válida.");
    if(args.p_memory_key!=null&&(!/^[a-f0-9]{64}$/.test(String(args.p_memory_key))||!/^[a-f0-9]{64}$/.test(String(args.p_canonical_key))||typeof args.p_door!=="string"||!(/^[1-9][0-9]{0,4}( bis)?$/).test(args.p_door)||typeof args.p_canonical_query!=="string"||!args.p_canonical_query.endsWith(" "+args.p_door+", Montevideo")))throw new Error("La corrección no es válida.");
    Object.assign(order,{delivery_latitude:args.p_latitude,delivery_longitude:args.p_longitude,delivery_zone_id:args.p_zone_id,zone:args.p_zone_name,delivery_fee:args.p_fee});
    if(name==="locate_delysoft_order_with_memory"&&args.p_memory_key!=null){
      const memories=t.verified_delivery_addresses??=[];const previous=memories.find(m=>m.memory_key===args.p_memory_key);
      if(previous)Object.assign(previous,{conflicted:previous.conflicted||previous.canonical_key!==args.p_canonical_key,verified_by:actor,verified_at:new Date().toISOString()});
      else memories.push({memory_key:args.p_memory_key,canonical_key:args.p_canonical_key,canonical_query:args.p_canonical_query,door:args.p_door,conflicted:false,verified_by:actor,verified_at:new Date().toISOString()});
    }
    return null;
  }
  if (name === "link_courier_delysoft") {
    const profile=t.profiles.find(p=>p.id===args.p_courier_id&&p.role==="courier");
    if(!profile) throw new Error("El cadete no existe.");
    if((profile.delysoft_courier_id??null)!==args.p_expected_id) throw new Error("La vinculación cambió. Actualizá.");
    if(args.p_delysoft_courier_id!=null&&(!Number.isInteger(args.p_delysoft_courier_id)||Number(args.p_delysoft_courier_id)<1||Number(args.p_delysoft_courier_id)>32767)) throw new Error("Elegí un cadete válido.");
    if(args.p_delysoft_courier_id!=null&&t.profiles.some(p=>p.id!==profile.id&&p.delysoft_courier_id===args.p_delysoft_courier_id))throw new Error("Ese nombre ya está vinculado a otro cadete.");
    profile.delysoft_courier_id=args.p_delysoft_courier_id;return null;
  }
  if (name === "check_in_courier_with_pos") {
    let shift = t.courier_shifts.find(s => s.courier_id === args.p_courier_id && s.ended_at == null);
    if (args.p_pos_number != null && (!Number.isInteger(args.p_pos_number) || Number(args.p_pos_number) < 1 || Number(args.p_pos_number) > 99)) throw new Error("POS inválido.");
    if (args.p_pos_number != null && t.courier_shifts.some(s => s.courier_id !== args.p_courier_id && s.ended_at == null && s.is_available && s.pos_number === args.p_pos_number)) throw new Error("Ese POS ya lo tiene otro cadete.");
    if (shift && shift.shift_code !== args.p_shift_code) throw new Error("El cadete ya tiene otro turno.");
    if (shift?.pos_number !== args.p_pos_number && t.delivery_routes.some(r => r.courier_id === args.p_courier_id && ["assigned","on_route"].includes(String(r.status)))) throw new Error("Terminá la vuelta antes de cambiar el POS.");
    if (!shift) { shift = { id: randomUUID(), courier_id: args.p_courier_id, shift_code: args.p_shift_code, ended_at: null, started_at: new Date().toISOString() }; t.courier_shifts.push(shift); }
    shift.pos_number = args.p_pos_number; shift.is_available = true; recalculate(state,args.p_courier_id); return shift.id;
  }
  if (name === "check_in_courier_from_store" || name === "end_courier_shift") {
    const shift = t.courier_shifts.find(s => name === "end_courier_shift" ? s.id === args.p_shift_id : s.courier_id === args.p_courier_id && s.ended_at == null);
    if (!shift) throw new Error("Turno no disponible en la prueba local.");
    if (t.delivery_routes.some(r => r.courier_id === shift.courier_id && ["assigned", "on_route"].includes(String(r.status)))) throw new Error("Primero cerrá la vuelta de prueba.");
    shift.is_available = name !== "end_courier_shift";
    if (name === "end_courier_shift") shift.ended_at = new Date().toISOString();
    return shift.id;
  }
  if (name === "manage_local_order") {
    const order = t.orders.find(o => o.id === args.p_order_id);
    if (!order || ["assigned", "on_route", "delivered"].includes(String(order.status))) throw new Error("El pedido ya cambió o tiene una vuelta.");
    if (args.p_action === "pickup" || args.p_action === "delivery") order.fulfillment_type = args.p_action === "pickup" ? "pickup" : "delivery";
    else if (args.p_action === "delete") order.deleted_at = new Date().toISOString();
    else if (args.p_action === "restore") order.deleted_at = null;
    else throw new Error("Acción no disponible.");
    return null;
  }
  throw new Error("Esta acción no está habilitada en la prueba local. No se modificó la base compartida.");
}

export function applySandboxRequest(state: SandboxState, request: SandboxRequest, actor: string): Response {
  if (request.path.startsWith("rpc/")) {
    if (request.method !== "POST" || !request.body || Array.isArray(request.body)) throw new Error("Operación no válida.");
    return Response.json(rpc(state, request.path.slice(4), request.body, actor));
  }
  const table = request.path;
  if (!Object.hasOwn(state.tables, table)) throw new Error("Tabla no disponible en la prueba local.");
  const params = new URLSearchParams(request.query);
  let rows = state.tables[table].filter(row => matches(row, params));
  const mutable = ["orders", "delivery_routes", "route_orders", "courier_locations"];
  if (request.method !== "GET" && request.method !== "HEAD") {
    if (!mutable.includes(table)) throw new Error("Esta tabla es de solo lectura en la prueba local.");
    if (request.method === "PATCH") {
      if (!request.body || Array.isArray(request.body)) throw new Error("Datos no válidos.");
      rows.forEach(row => Object.assign(row, request.body));
    } else if (request.method === "POST") {
      const body = Array.isArray(request.body) ? request.body : [request.body];
      if (body.some(row => !row || typeof row !== "object")) throw new Error("Datos no válidos.");
      let number = Math.max(0, ...state.tables.orders.map(o => Number(o.order_number)));
      rows = (body as Row[]).map(row => ({ ...(table === "orders" ? { order_number: ++number, fulfillment_type: "delivery", deleted_at: null, status: "preparing" } : {}), ...row, id: row.id ?? randomUUID(), created_at: row.created_at ?? new Date().toISOString() }));
      state.tables[table].push(...rows);
    } else if (request.method === "DELETE") state.tables[table] = state.tables[table].filter(row => !rows.includes(row));
    else throw new Error("Método no disponible.");
  }
  const order = params.get("order");
  if (order) {
    const [key, direction] = order.split(",")[0].split(".");
    rows.sort((a, b) => String(a[key]).localeCompare(String(b[key]), "es", { numeric: true }) * (direction === "desc" ? -1 : 1));
  }
  const total = rows.length;
  rows = rows.slice(Number(params.get("offset") ?? 0), params.has("limit") ? Number(params.get("offset") ?? 0) + Number(params.get("limit")) : undefined);
  const result = joined(state, table, rows);
  if (request.accept?.includes("vnd.pgrst.object")) {
    if (result.length !== 1) return Response.json({ code: "PGRST116", details: `The result contains ${result.length} rows`, message: "JSON object requested, multiple (or no) rows returned" }, { status: 406 });
    return Response.json(result[0]);
  }
  if (request.method === "HEAD") return new Response(null, { headers: { "Content-Range": `0-${Math.max(total - 1, 0)}/${total}` } });
  return Response.json(result, { headers: { "Content-Range": `0-${Math.max(total - 1, 0)}/${total}` } });
}

export function handleSandboxRequest(request: SandboxRequest, actor: string): Promise<Response> {
  const operation = queue.catch(() => undefined).then(async () => {
    const state = JSON.parse(await readFile(statePath, "utf8")) as SandboxState;
    const response = applySandboxRequest(state, request, actor);
    if (response.ok && request.method !== "GET" && request.method !== "HEAD") {
      const temporary = `${statePath}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(state, null, 2));
      await rename(temporary, statePath);
    }
    return response;
  });
  queue = operation;
  return operation;
}
