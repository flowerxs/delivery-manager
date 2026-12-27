export type DelysoftSourcePoint={latitude:number;longitude:number;origin:'delysoft_web'};
export type SourcePointStatus='available'|'not_provided'|'invalid'|'needs_confirmation'|'excluded';
/** A web pin is origin data, not a guarantee of an exact door, coverage or shipping price. */
export function readDelysoftSourcePoint(raw:Record<string,unknown>,eligible:boolean){
 if(!Object.hasOwn(raw,'latitud')&&!Object.hasOwn(raw,'longitud')&&!Object.hasOwn(raw,'origen_coordenadas'))return {};
 let sourcePointStatus:SourcePointStatus='not_provided';let sourcePoint:DelysoftSourcePoint|null=null;
 const lat=raw.latitud,lng=raw.longitud;
 if(!eligible)sourcePointStatus='excluded';
 else if(lat==null&&lng==null)sourcePointStatus='not_provided';
 else if(raw.direccion_entrega_dudosa!=null&&String(raw.direccion_entrega_dudosa).trim())sourcePointStatus='needs_confirmation';
 else if(raw.origen_direccion_entrega==='ficha_cliente'||!raw.direccion_entrega||raw.origen_coordenadas!=='delysoft_web')sourcePointStatus='needs_confirmation';
 else if(typeof lat!=='number'||typeof lng!=='number'||!Number.isFinite(lat)||!Number.isFinite(lng)||lat< -35.1||lat> -34.5||lng< -56.6||lng> -55.7)sourcePointStatus='invalid';
 else {sourcePoint={latitude:lat,longitude:lng,origin:'delysoft_web'};sourcePointStatus='available';}
 return {sourcePoint,sourcePointStatus};
}

export type DelysoftMovement = { id: string; revision: number; total: number; creditNote: boolean; date: string | null };
export type DelysoftDemoOrder = {
  id: string; number: number; revision: number; total: number; address: string;
  notes?: string | null;
  modality?: string | null;
  sourceCourierId?: number | null;
  doubtfulAddress?: string;
  sourcePoint?:DelysoftSourcePoint|null; sourcePointStatus?:SourcePointStatus;
  customer: string | null; phone: string | null; cancelled: boolean; returned: boolean;
  creditNote: boolean; movements: DelysoftMovement[];
};
export type DelysoftDemoPage = {
  version: string; unchanged: boolean; capturedAt: string | null; nextCursor: string | null;
  orders: DelysoftDemoOrder[];
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Delysoft devolvió datos no válidos.");
  return value as Record<string, unknown>;
}
export function delysoftPositiveInteger(value: unknown): number | null {
  const number = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number > 0 ? number : null;
}

function integer(value: unknown, field: string) {
  const number = delysoftPositiveInteger(value);
  if (number === null) {
    throw new Error(`Delysoft devolvió un identificador no válido (${field}).`);
  }
  return number;
}
function amount(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Delysoft devolvió un importe no válido.");
  return value;
}
function text(value: unknown, limit = 500): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > limit) throw new Error("Delysoft devolvió un texto no válido.");
  return value.trim() || null;
}
function flag(value: unknown) {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new Error("Delysoft devolvió un estado no válido.");
  return value;
}
/** Explicit pickup instructions; "llevar POS" is a delivery instruction. */
export function isDelysoftPickup(address: string, modality?: string | null, notes?: string | null) {
  const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
  if (/^(?:RETIRO|RETIRA|PICKUP|TAKE[\s-]*AWAY|PARA LLEVAR|LLEVAR|MYS|MESA|MOSTRADOR)$/.test(normalize(modality ?? ""))) return true;
  const marker = normalize(address).replace(/^\s*\[ENTREGA\]\s*/, "").replace(/^[\s–—-]+|[\s–—-]+$/g, "");
  if (/^(?:LLEVAR|MOSTRADOR|MESA(?:\s+(?:NRO\.?\s*)?\d+)?)$/.test(marker)) return true;
  const note = normalize(notes ?? "").replace(/\bNO\s+(?:RETIRA|RETIRAR|RETIRO)\b/g, "");
  const pickup = /\b(?:TAKE[\s-]*AWAY|MYS|PARA\s+LLEVAR|RETIRA(?:R)?(?!\s+(?:EL\s+)?POS\b)|RETIRO(?:\s+EN\s+EL\s+LOCAL)?)\b/;
  return pickup.test(note) || /(?:^|[\n;,\[\]])\s*LLEVAR\s*(?:$|[\n;,\[\]])/.test(note)
    || /\b(?:TAKE[\s-]*AWAY|MYS|PARA\s+LLEVAR)\b/.test(marker)
    || /^(?:RETIRA(?:R)?(?:\s+EN\s+EL\s+LOCAL)?|RETIRO(?:\s+EN\s+EL\s+LOCAL)?)$/.test(marker);

}
export function parseDelysoftDemo(value: unknown, incluirMovimientos = true): DelysoftDemoPage {
  const page = record(value);
  if (page.local !== "MISUSHI_MVD" || page.modo !== "demo" || page.fuente !== "delysoft_pc1") {
    throw new Error("La respuesta no corresponde a la demo de Misushi Montevideo.");
  }
  if (typeof page.version !== "string" || !/^[a-f0-9]{64}$/.test(page.version)) throw new Error("Delysoft devolvió una versión no válida.");
  if (page.estado !== "disponible" && page.estado !== "sin_cambios") throw new Error("La demo de Delysoft todavía no está disponible.");
  const nextCursor = text(page.siguiente_cursor, 100);
  if (nextCursor && !new RegExp(`^${page.version}:[1-9][0-9]{0,5}$`).test(nextCursor)) throw new Error("Delysoft devolvió una continuación no válida.");
  const unchanged = page.estado === "sin_cambios";
  const rawOrders = page.pedidos ?? (unchanged ? [] : null);
  if (!Array.isArray(rawOrders) || rawOrders.length > 50) throw new Error("Delysoft devolvió una lista no válida.");
  const orders = rawOrders.map((value): DelysoftDemoOrder => {
    const order = record(value);
    const movements = incluirMovimientos ? order.movimientos ?? [] : [];
    if (!Array.isArray(movements) || movements.length > 200) throw new Error("Delysoft devolvió movimientos no válidos.");
    const address=text(order.direccion_entrega)??"Sin dirección";
    const orderNotes = text(order.observaciones_pedido, 4000);
    const combinedNotes = text(order.observaciones, 4000);
    const notes = combinedNotes && orderNotes && !combinedNotes.includes(orderNotes)
      ? `${orderNotes}\n${combinedNotes}`.slice(0, 4000)
      : combinedNotes ?? orderNotes;
    const modality=typeof order.modalidad_entrega==="string"?order.modalidad_entrega.trim():null;
    const marker=address.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase();
    const excludedChannel=order.origen_direccion_entrega==="pedidos_ya"||/\bCADETERIA[\s:–—-]+PYA\b|\bPEDIDOS[\s_-]*YA\b/.test(marker);
    const sourceLocation=readDelysoftSourcePoint(order,modality==="envio"&&address!=="Sin dirección"&&!excludedChannel&&!isDelysoftPickup(address,modality,notes));
    return {
      ...sourceLocation,
      ...(!text(order.direccion_entrega) && text(order.direccion_entrega_dudosa, 180) && !excludedChannel && !isDelysoftPickup(address, modality, notes) && [null, "envio", "sin_clasificar"].includes(modality) ? { doubtfulAddress: text(order.direccion_entrega_dudosa, 180)! } : {}),
      id: String(integer(order.id, "pedido.id")), number: integer(order.numero, "pedido.numero"), revision: integer(order.revision, "pedido.revision"),
      total: amount(order.total), address: text(order.direccion_entrega) ?? "Sin dirección",
      ...(Object.hasOwn(order, "observaciones") || Object.hasOwn(order, "observaciones_pedido") ? { notes } : {}),
      ...(Object.hasOwn(order, "modalidad_entrega") ? { modality: text(order.modalidad_entrega, 80) } : {}),
      ...(Object.hasOwn(order, "cadete_id_delysoft") ? { sourceCourierId: typeof order.cadete_id_delysoft === "number" && Number.isSafeInteger(order.cadete_id_delysoft) && order.cadete_id_delysoft >= 0 ? order.cadete_id_delysoft : null } : {}),
      customer: text(order.cliente, 200), phone: text(order.celular, 80) ?? text(order.telefono, 80),
      cancelled: flag(order.cancelado), returned: flag(order.devuelto), creditNote: flag(order.nota_credito),
      movements: movements.map((value): DelysoftMovement => {
        const movement = record(value);
        return { id: String(integer(movement.id, "movimiento.id")), revision: integer(movement.revision, "movimiento.revision"), total: amount(movement.total), creditNote: flag(movement.nota_credito), date: text(movement.fecha_local, 50) };
      }),
    };
  });
  return { version: page.version, unchanged, capturedAt: text(page.capturado_en, 60), nextCursor, orders };
}

export function mergeDelysoftOrders(pages: DelysoftDemoPage[]): DelysoftDemoOrder[] {
  const byId = new Map<string, DelysoftDemoOrder>();
  for (const page of pages) for (const order of page.orders) {
    if (!byId.has(order.id) || byId.get(order.id)!.revision < order.revision) byId.set(order.id, order);
  }
  return [...byId.values()];
}
