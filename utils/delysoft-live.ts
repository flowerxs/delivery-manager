import {parseDelysoftCashbox,type DelysoftCashbox} from "./delysoft-cashbox";
import { isDelysoftPickup, delysoftPositiveInteger, parseDelysoftDemo, type DelysoftDemoOrder } from "./delysoft-demo";

export type LiveOrder = DelysoftDemoOrder & { date: string; previousSourceIds?: string[]; cashboxOrderState?: "active" | "holding" | "review"; cashboxOrderId?: number; cashboxReentered?: boolean };
export type LiveSnapshot = { version: string; capturedAt: string; orders: LiveOrder[]; invalidOrderNumbers?: number; cashboxMetadataComplete?: boolean; cashbox?: DelysoftCashbox };
type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;

class SnapshotChanged extends Error {
  constructor() { super("La lectura de Delysoft cambió mientras se recibían los pedidos. Se volverá a intentar sin duplicar pedidos."); this.name = "DelysoftSnapshotChangedError"; }
}
class ReadingUnavailable extends Error {
  constructor() { super("PC1 todavía no ofrece una lectura disponible. La app volverá a consultarla automáticamente; los pedidos guardados se conservan."); this.name = "DelysoftReadingUnavailableError"; }
}

/** A confirmed Delysoft dispatch marker, not a guess based on the customer's name. */
export function isPedidosYa(address: string) {
  const normalized = address.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
  return /\bCADETERIA[\s:–—-]+PYA\b|\bPEDIDOS[\s_-]*YA\b/.test(normalized);
}

/** An empty address is not a delivery. A telephone, client name or ticket number is never a type discriminator. */
export function isNonDelivery(address: string, modality?: string | null, notes?: string | null) {
  const marker = address.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase()
    .replace(/^\s*\[ENTREGA\]\s*/, "").replace(/^[\s–—-]+|[\s–—-]+$/g, "");
  return isDelysoftPickup(address, modality, notes) || !marker || marker === "SIN DIRECCION"
    || /^(?:RETIRA(?: EN EL LOCAL)?|RETIRO(?: EN EL LOCAL)?|MOSTRADOR|MESA(?:\s+(?:NRO\.?\s*)?\d+)?)$/.test(marker);
}

export function montevideoDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Montevideo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  return ["year", "month", "day"].map((key) => parts.find((p) => p.type === key)!.value).join("-");
}

/** Only explicit non-credit movements prove an earlier source ID; display numbers never do. */
function previousSourceIds(raw: Record<string, unknown>): string[] {
 const movements=raw.movimientos;
 if(!Array.isArray(movements)||movements.length>200)return [];
 return [...new Set(movements.flatMap(value=>{
  if(!value||typeof value!=="object"||Array.isArray(value))return [];
  const movement=value as Record<string,unknown>,id=delysoftPositiveInteger(movement.id);
  return id!==null&&movement.nota_credito===false?[String(id)]:[];
 }))];
}

/** Read the complete snapshot before any write; never mix versions or accept partial pagination. */
export async function readDelysoftLive(call: Call, day = montevideoDate(), since?: string, closedAt?: string): Promise<LiveSnapshot> {
  // PC1 can publish a new snapshot between page requests. Throw away the incomplete
  // read and restart once; the caller performs no writes until a full version is ready.
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await readSnapshot(call, day, since, closedAt); }
    catch (error) { if (!(error instanceof SnapshotChanged || error instanceof ReadingUnavailable) || attempt === 1) throw error; }
  }
  throw new SnapshotChanged();
}

async function readSnapshot(call: Call, day: string, since?: string, closedAt?: string): Promise<LiveSnapshot> {
  const orders = new Map<string, LiveOrder>();
  const cutoff = closedAt ? Date.parse(closedAt) : Number.NEGATIVE_INFINITY;
  let invalidOrderNumbers = 0;
  let sourceOrderCount = 0;
  let cashbox:DelysoftCashbox|undefined;
  const held = new Map<string, LiveOrder>();
  let cashboxMetadataComplete = true;
  const currentCashboxCandidates = new Set<number>();
  const cursors = new Set<string>();
  let cursor: string | null = null, version = "", capturedAt = "";
  for (let count = 0; count < 20; count++) {
    const value = await call("pedidos_delysoft_en_directo", {
      local: "MISUSHI_MVD", modo: "vivo", incluir_contacto: true, limite: 50,
      ...(cursor ? { cursor } : {}),
      ...(!cursor && since ? { desde_version: since } : {}),
    });
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Lectura de Delysoft no válida.");
    const raw = value as Record<string, unknown>;
    const box=parseDelysoftCashbox(raw.caja);
    if(!cursor)cashbox=box;
    else if(box&&cashbox&&JSON.stringify(box)!==JSON.stringify(cashbox))throw new SnapshotChanged();
    if (!["disponible", "sin_cambios"].includes(String(raw.estado))) {
      if (cursor) throw new SnapshotChanged();
      throw new ReadingUnavailable();
    }
    if (raw.modo !== "vivo") throw new Error("PC1 todavía no ofrece una lectura disponible.");
    // An absent or malformed display number must not stop the rest of this snapshot.
    // Keep malformed envelopes under strict validation and never fabricate a number.
    if (Array.isArray(raw.pedidos) && raw.pedidos.length <= 50 && raw.estado !== "sin_cambios") {
      for (const entry of raw.pedidos) {
        if (!entry || typeof entry !== "object" || entry.estado_caja_pedido !== "en_espera") continue;
        const id = delysoftPositiveInteger(entry.id);
        const revision = delysoftPositiveInteger(entry.revision);
        if (id === null || revision === null || held.has(String(id))) throw new SnapshotChanged();
        held.set(String(id), {
          id: String(id), revision, number: 0, date: "", total: 0, address: "",
          customer: null, phone: null, cancelled: false, returned: false, creditNote: false,
          movements: [], cashboxOrderState: "holding",
        });
      }
    }
    if (Array.isArray(raw.pedidos)) sourceOrderCount += raw.pedidos.length;
    const originals = Array.isArray(raw.pedidos) && raw.pedidos.length <= 50 ? raw.pedidos.filter(order => {
      if (raw.estado !== "sin_cambios" && order?.estado_caja_pedido === "en_espera") return false;
      if (!order || typeof order !== "object" || Array.isArray(order) || delysoftPositiveInteger(order.numero) !== null) return true;
      const date = order.fecha_local;
      const timestamp = typeof date === "string" && date.startsWith(`${day}T`) ? Date.parse(`${date}-03:00`) : NaN;
      // An undated comanda cannot be attributed to a new shift after a closure.
      if (timestamp > cutoff || (!closedAt && typeof date !== "string")) invalidOrderNumbers++;
      return raw.estado === "sin_cambios";
    }) : raw.pedidos;
    const page = parseDelysoftDemo({ ...raw, pedidos: originals, modo: "demo" }, false);
    if (!page.capturedAt || !Number.isFinite(Date.parse(page.capturedAt))) throw new Error("Falta la fecha de lectura de PC1.");
    if (version && (page.version !== version || page.capturedAt !== capturedAt)) throw new SnapshotChanged();
    version = page.version; capturedAt = page.capturedAt;
    if (page.unchanged) {
      if (cursor || !since || page.version !== since || page.nextCursor || page.orders.length) throw new Error("Delysoft devolvió una respuesta sin cambios no válida.");
      return { version, capturedAt, orders: [], ...(cashbox?{cashbox}:{}) };
    }
    const validOrders = originals as Record<string, unknown>[];
    for (const [i, order] of page.orders.entries()) {
      const date = validOrders[i].fecha_local;
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(date) || !Number.isFinite(Date.parse(`${date}-03:00`))) throw new Error("Fecha del pedido no válida.");
      const state = validOrders[i].estado_caja_pedido;
      const box = validOrders[i].caja_pedido as { id?: unknown; turno?: unknown } | null;
      const boxId = delysoftPositiveInteger(box?.id);
      const currentTurn = cashbox?.state === "abierta" ? cashbox.turn : null;
      const hasBox = (state === "en_caja" || state === "reingresado") &&
        boxId !== null && (box?.turno === "mediodia" || box?.turno === "nocturna");
      if (!date.startsWith(`${day}T`) && !(state === "reingresado" && hasBox && box?.turno === currentTurn)) continue;
      if (!hasBox) cashboxMetadataComplete = false;
      if (hasBox && box?.turno === currentTurn && state === "en_caja" && date.startsWith(`${day}T`)) {
        currentCashboxCandidates.add(boxId);
      }
      const cashboxOrderState = hasBox && currentTurn
        ? (box?.turno === currentTurn ? "review" : "holding")
        : "review";
      const previous = orders.get(order.id);
      if (!previous || previous.revision < order.revision) orders.set(order.id, { ...order, date, cashboxOrderState, ...(state === "reingresado" ? { cashboxReentered: true } : {}), ...(boxId !== null ? { cashboxOrderId: boxId } : {}), previousSourceIds: previousSourceIds(validOrders[i]) });
    }
    cursor = page.nextCursor;
    if (!cursor) {
      if ([...held.keys()].some(id => orders.has(id))) throw new SnapshotChanged();
      const currentBoxId = currentCashboxCandidates.size === 1 ? [...currentCashboxCandidates][0] : null;
      const classified: LiveOrder[] = [...orders.values()].map(order => {
        if (order.cashboxOrderState !== "review" || currentBoxId === null || order.cashboxOrderId === undefined) return order;
        return { ...order, cashboxOrderState: order.cashboxOrderId === currentBoxId ? "active" : "holding" };
      });
      return { version, capturedAt, orders: [...classified, ...held.values()],
        invalidOrderNumbers, cashboxMetadataComplete: cashboxMetadataComplete && !invalidOrderNumbers &&
          (currentBoxId !== null || (sourceOrderCount === 0 && cashbox?.state === "abierta")),
        ...(cashbox ? { cashbox } : {}) };
    }
    if (cursors.has(cursor)) throw new Error("Delysoft repitió una página.");
    cursors.add(cursor);
  }
  throw new Error("La lectura supera el límite de páginas. No se importó una lista incompleta.");
}
