import {loadCashboxState,observeCashbox,readCashboxStatus} from "../../../../utils/delysoft-cashbox-server";
import { createClient } from "../../../../utils/supabase/server";
import { SUPABASE_JWKS } from "../../../../utils/supabase/jwks";
import { callMisushiTool } from "../../../../utils/misushi-mcp";
import { readDelysoftLive } from "../../../../utils/delysoft-live";
import { createHash } from "node:crypto";
import { missingDeliveryAddresses } from "../../../../utils/delysoft-source-issues";

export const maxDuration = 60;

export async function POST(request: Request) {
  // One budget covers pagination, retries and geocoding, rather than 25s per page.
  // Leave time to commit and respond before the browser's 60s deadline.
  const budget = AbortSignal.timeout(50000);
  const callWithinBudget = <T,>(name: string, args: Record<string, unknown>) => callMisushiTool<T>(name, args, budget);
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const db = await createClient(token);
  const { data: auth } = await db.auth.getClaims(token, { jwks: SUPABASE_JWKS });
  const userId = auth?.claims?.sub;
  if (typeof userId !== "string") return Response.json({ error: "Iniciá sesión con la cuenta del local." }, { status: 401 });
  const { data: profile, error: profileError } = await db.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (profileError) return Response.json({ error: "No se pudieron comprobar los permisos." }, { status: 503 });
  if (!["admin", "operations"].includes(profile?.role ?? "")) return Response.json({ error: "Solo el personal del local puede recibir pedidos de Delysoft." }, { status: 403 });

  const headers = { "Cache-Control": "no-store" };
  const fullRead = request.headers.get("X-Delysoft-Full-Read") === "1";
  const { data: state, error: stateError } = await db.from("delysoft_sync_state").select("*").eq("local", "MISUSHI_MVD").maybeSingle();
  if (stateError && !["42P01", "PGRST205"].includes(stateError.code)) return Response.json({ error: "No se pudo comprobar la conexión de Delysoft en Supabase." }, { status: 503, headers });
  if (stateError || !state) return Response.json({ enabled: false, message: "Delysoft preparado · falta aplicar la conexión en Supabase." }, { headers });
  if (!state.enabled) return Response.json({ enabled: false, message: "Delysoft preparado · pendiente de activación." }, { headers });
  if (!state.delivery_only) return Response.json({ paused: true, error: "Recepción pausada: falta aplicar el filtro de mesas y retiros en Supabase." }, { status: 503, headers });
  // Detect committed order changes even if another device received/geocoded them first.
  // The response carries only a hash, never an extra copy of customer data.
  async function dataVersion() {
    const { data, error } = await db.from("orders").select("*").order("id", { ascending: true });
    if (error) { console.warn("[delysoft-sync] data revision unavailable", { code: error.code }); return undefined; }
    return createHash("sha256").update(JSON.stringify(data ?? [])).digest("hex");
  }
  let cashboxRow:Awaited<ReturnType<typeof loadCashboxState>>;
  try{cashboxRow=await loadCashboxState(db);}catch{return Response.json({error:"No se pudo comprobar la caja. Los pedidos se conservan."},{status:503,headers});}
  // A second tablet must not hammer the reader after the first one has just synced.
  if (!fullRead && ((state.last_run_at && Date.now() - Date.parse(state.last_run_at) < 10000) || (cashboxRow?.checked_at && Date.now()-Date.parse(cashboxRow.checked_at)<10000))) {
    try{return Response.json({ enabled: true, unchanged: true, idle: false, version: state.version, dataVersion: await dataVersion(), capturedAt: state.captured_at, ...(cashboxRow?{cashbox:await readCashboxStatus(db)}:{}) }, { headers });}catch{return Response.json({error:"No se pudo consultar el aviso de caja. Los pedidos se conservan."},{status:503,headers});}
  }
  try {
    const { data: closure, error: closureError } = await db.from("operating_shift_closures").select("id,closed_at").order("closed_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
    if (closureError) {
      console.error("[delysoft-sync] closure", { code: closureError.code, message: closureError.message });
      throw new Error("closure");
    }
    // Request filters are fixed on the server. Never trust a client-supplied list or date.
    const snapshot = await readDelysoftLive(callWithinBudget, undefined, fullRead || cashboxRow?.rebuild_after ? undefined : (cashboxRow?.initialized&&(cashboxRow.state==="cerrada"||cashboxRow.pending_event)?cashboxRow.source_version:state.version) ?? undefined, closure?.closed_at ?? undefined);
    const cashbox=await observeCashbox(db,snapshot.cashbox,snapshot.version,cashboxRow);
    if(cashbox.blocked||cashbox.changed||cashbox.retry)return Response.json({enabled:true,sourceReadAt:new Date().toISOString(),version:snapshot.version,capturedAt:snapshot.capturedAt,dataVersion:await dataVersion(),cashbox,unchanged:false,imported:0,updated:0,excluded:0},{headers});
    const age = Date.now() - Date.parse(snapshot.capturedAt);
    const unchanged = snapshot.version === state.version && !cashboxRow?.rebuild_after;
    if (snapshot.invalidOrderNumbers) console.warn("[delysoft-sync] orders without valid numbers", { count: snapshot.invalidOrderNumbers });
    const missingAddresses = missingDeliveryAddresses(snapshot.orders.filter(order => order.cashboxOrderState !== "holding"));
    const addressIssues = fullRead || !unchanged ? {
      missingAddressCount: missingAddresses.length,
      missingAddressNumbers: missingAddresses.slice(0, 10).map(order => order.number),
    } : {};
    if (age > 15 * 60000 && !unchanged && (snapshot.capturedAt!==state.captured_at||!cashbox.available)) return Response.json({ code: "PC1_STALE", capturedAt: snapshot.capturedAt, error: "Misushi responde, pero no hay una captura reciente de PC1. Si entraron o cambiaron pedidos después de esa hora, revisá Delysoft y el lector en PC1. Los pedidos guardados se conservan." }, { status: 503, headers });
    if (age < -5 * 60000) return Response.json({ error: "La fecha de lectura de PC1 no es válida. Revisá el reloj del equipo y el lector." }, { status: 503, headers });
    // A full read also enriches observations on tickets already imported at this revision.
    // Never replay stale snapshots just to backfill metadata.
    const refreshObservations = fullRead && age <= 15 * 60000 && snapshot.orders.some(order => Object.hasOwn(order, "notes") || !!order.doubtfulAddress || !!order.sourcePoint || order.cashboxReentered === true);
    const turn = snapshot.cashbox?.state === "abierta" ? snapshot.cashbox.turn : null;
    const { data: result, error } = (age>15*60000 || (unchanged && !refreshObservations)) ? { data: { imported: 0, updated: 0, excluded: 0, review: 0 }, error: null } : await db.rpc(turn ? "reconcile_delysoft_cashbox_orders" : "import_delysoft_orders", {
      // The existing orders table requires a non-null phone. Missing contact stays empty,
      // not a made-up number; this also works with the SQL already installed by the store.
      p_orders: snapshot.orders.filter(order => turn || order.cashboxOrderState !== "holding").map((order) => ({ ...order, phone: order.phone ?? "" })), p_version: snapshot.version, p_captured_at: snapshot.capturedAt,
      p_expected_closure: closure?.id ?? null,
      ...(turn ? { p_turn: turn, p_metadata_complete: snapshot.cashboxMetadataComplete === true } : {}),
    });
    if (error) {
      console.error("[delysoft-sync] import", { code: error.code, message: error.message });
      throw new Error("import");
    }
    if (result?.awaitingOrders) return Response.json({
      code: "PC1_STALE", capturedAt: snapshot.capturedAt,
      error: "La caja cambió. Esperando una captura completa de pedidos de PC1 para actualizar el despacho.",
    }, { status: 503, headers });
    if (!unchanged) {
      console.info("[delysoft-sync] import completed", {
        imported: result?.imported ?? 0,
        updated: result?.updated ?? 0,
        excluded: result?.excluded ?? 0,
        review: result?.review ?? 0,
        invalidNumbers: snapshot.invalidOrderNumbers ?? 0,
      });
    }
    // Address searches run independently: source pagination cannot consume their time budget.
    const { data: review, count: needsReview } = await db.from("delysoft_order_imports").select("source_id,orders!inner(delysoft_order_number)", { count: "exact" }).eq("disposition", "review").eq("orders.fulfillment_type", "delivery").is("orders.deleted_at", null).not("order_id", "is", null).limit(20);
    const reviewNumbers = (review ?? []).flatMap((item) => {
      const order = item.orders as unknown as { delysoft_order_number: number } | null;
      return order ? [order.delysoft_order_number] : [];
    });
    return Response.json({ enabled: true, cashbox, sourceReadAt: new Date().toISOString(), version: snapshot.version, dataVersion: await dataVersion(), capturedAt: snapshot.capturedAt, unchanged, idle: age > 15 * 60000, ...result, needsReview: needsReview ?? 0, reviewNumbers, ...addressIssues, invalidOrderNumbers: snapshot.invalidOrderNumbers }, { headers });
  } catch (error) {
    console.error("[delysoft-sync] failed", error instanceof Error ? error.message : "unknown");
    if (error instanceof Error && ["DelysoftSnapshotChangedError", "DelysoftReadingUnavailableError"].includes(error.name)) {
      return Response.json({ error: error.message }, { status: 503, headers });
    }
    return Response.json({ error: "No se pudieron recibir los pedidos de Delysoft. Se volverá a intentar; los pedidos guardados se conservan." }, { status: 502, headers });
  }
}
