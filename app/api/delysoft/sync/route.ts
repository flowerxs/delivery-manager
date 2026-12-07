import { createClient } from "../../../../utils/supabase/server";
import { SUPABASE_JWKS } from "../../../../utils/supabase/jwks";
import { callMisushiTool } from "../../../../utils/misushi-mcp";
import { readDelysoftLive } from "../../../../utils/delysoft-live";
import { locateDelysoftAddress } from "../../../../utils/delysoft-address";
import { createHash } from "node:crypto";
import { missingDeliveryAddresses } from "../../../../utils/delysoft-source-issues";

export const maxDuration = 60;

export async function POST(request: Request) {
  if (process.env.VERCEL_ENV === "preview") {
    return Response.json({ enabled: false, message: "Vista previa · recepción real pausada." }, {
      headers: { "Cache-Control": "no-store" },
    });
  }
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
  // A second tablet must not hammer the reader after the first one has just synced.
  if (!fullRead && state.last_run_at && Date.now() - Date.parse(state.last_run_at) < 10000) {
    return Response.json({ enabled: true, unchanged: true, idle: false, version: state.version, dataVersion: await dataVersion(), capturedAt: state.captured_at }, { headers });
  }
  let capturedAt: string | null = null;
  let etapa = "base";
  async function registrar(resultado: string, importados = 0, ubicados = 0) {
    try {
      const { error } = await db.rpc("record_delysoft_sync_event", {
        p_outcome: resultado, p_captured_at: capturedAt,
        p_imported: importados, p_located: ubicados,
      });
      if (error && !["PGRST202", "42883"].includes(error.code)) {
        console.warn("[delysoft-sync] monitoring write failed", { code: error.code });
      }
    } catch {
      console.warn("[delysoft-sync] monitoring unavailable");
    }
  }
  try {
    const { data: closure, error: closureError } = await db.from("operating_shift_closures").select("id").order("closed_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
    if (closureError) {
      console.error("[delysoft-sync] closure", { code: closureError.code, message: closureError.message });
      throw new Error("closure");
    }
    // Request filters are fixed on the server. Never trust a client-supplied list or date.
    etapa = "fuente";
    const snapshot = await readDelysoftLive(callWithinBudget, undefined, fullRead ? undefined : state.version ?? undefined);
    capturedAt = snapshot.capturedAt;
    const age = Date.now() - Date.parse(snapshot.capturedAt);
    const unchanged = snapshot.version === state.version;
    const missingAddresses = missingDeliveryAddresses(snapshot.orders);
    const addressIssues = fullRead || !unchanged ? {
      missingAddressCount: missingAddresses.length,
      missingAddressNumbers: missingAddresses.slice(0, 10).map(order => order.number),
    } : {};
    if (age > 15 * 60000 && !unchanged) {
      await registrar("pc1_atrasada");
      return Response.json({ code: "PC1_STALE", capturedAt: snapshot.capturedAt, error: "Misushi responde, pero no hay una captura reciente de PC1. Si entraron o cambiaron pedidos después de esa hora, revisá Delysoft y el lector en PC1. Los pedidos guardados se conservan." }, { status: 503, headers });
    }
    if (age < -5 * 60000) {
      await registrar("reloj_pc1");
      return Response.json({ error: "La fecha de lectura de PC1 no es válida. Revisá el reloj del equipo y el lector." }, { status: 503, headers });
    }
    etapa = "base";
    const { data: result, error } = unchanged ? { data: { imported: 0, updated: 0, excluded: 0, review: 0 }, error: null } : await db.rpc("import_delysoft_orders", {
      // The existing orders table requires a non-null phone. Missing contact stays empty,
      // not a made-up number; this also works with the SQL already installed by the store.
      p_orders: snapshot.orders.map((order) => ({ ...order, phone: order.phone ?? "" })), p_version: snapshot.version, p_captured_at: snapshot.capturedAt,
      p_expected_closure: closure?.id ?? null,
    });
    if (error) {
      console.error("[delysoft-sync] import", { code: error.code, message: error.message });
      throw new Error("import");
    }
    // Only exact locations are accepted automatically. A bad address cannot stop new orders.
    const { data: unlocated, error: locationQueueError } = await db.from("delysoft_order_imports")
      .select("source_id,orders!inner(id,delivery_address,delivery_latitude,status)").eq("disposition", "imported").eq("orders.fulfillment_type", "delivery").is("orders.deleted_at", null)
      .or("delivery_latitude.is.null,delivery_longitude.is.null,delivery_fee.is.null,delivery_zone_id.is.null", { referencedTable: "orders" }).in("orders.status", ["preparing", "ready"])
      .order("location_attempted_at", { ascending: true, nullsFirst: true }).order("source_id", { ascending: true }).limit(3);
    // Rotate attempts so a few ambiguous addresses cannot block the rest of the queue.
    if (locationQueueError) console.warn("[delysoft-sync] location queue unavailable", { code: locationQueueError.code });
    if (unlocated?.length) {
      const { error: rotationError } = await db.rpc("mark_delysoft_location_attempts", { p_source_ids: unlocated.map((item) => item.source_id) });
      if (rotationError) console.warn("[delysoft-sync] location queue was not rotated", { code: rotationError.code });
    }
    let located = 0;
    await Promise.all((unlocated ?? []).map(async (entry) => {
      const order = entry.orders as unknown as { id: string; delivery_address: string };
      try {
        const point = await locateDelysoftAddress(order.delivery_address, callWithinBudget);
        if (point) {
          const { error: locationError } = await db.rpc("locate_delysoft_order", {
            p_order_id: order.id, p_expected_address: order.delivery_address,
            p_latitude: point.latitude, p_longitude: point.longitude, p_zone_id: point.zone.id, p_zone_name: point.zone.name, p_fee: point.zone.fee,
          });
          if (locationError) console.warn("[delysoft-sync] location was not saved", { code: locationError.code });
          else located++;
        }
      } catch { /* Staff can select the address manually. Retry on a later source consultation. */ }
    }));
    const { data: review, count: needsReview } = await db.from("delysoft_order_imports").select("source_id,orders!inner(delysoft_order_number)", { count: "exact" }).eq("disposition", "review").eq("orders.fulfillment_type", "delivery").is("orders.deleted_at", null).not("order_id", "is", null).limit(20);
    const reviewNumbers = (review ?? []).flatMap((item) => {
      const order = item.orders as unknown as { delysoft_order_number: number } | null;
      return order ? [order.delysoft_order_number] : [];
    });
    await registrar(age > 15 * 60000 ? "sin_cambios" : "ok", result?.imported ?? 0, located);
    return Response.json({ enabled: true, version: snapshot.version, dataVersion: await dataVersion(), capturedAt: snapshot.capturedAt, unchanged, idle: unchanged && age > 15 * 60000, ...result, located, needsReview: needsReview ?? 0, reviewNumbers, ...addressIssues }, { headers });
  } catch (error) {
    await registrar(etapa === "fuente" ? "error_fuente" : "error_base");
    console.error("[delysoft-sync] failed", error instanceof Error ? error.message : "unknown");
    if (error instanceof Error && ["DelysoftSnapshotChangedError", "DelysoftReadingUnavailableError"].includes(error.name)) {
      return Response.json({ error: error.message }, { status: 503, headers });
    }
    return Response.json({ error: "No se pudieron recibir los pedidos de Delysoft. Se volverá a intentar; los pedidos guardados se conservan." }, { status: 502, headers });
  }
}
