export const PAYMENT_METHODS = [
  { value: "pos", label: "POS" }, { value: "cash", label: "EFECTIVO" },
  { value: "qr", label: "QR" }, { value: "transfer", label: "TRANSFERENCIA" },
  { value: "paid", label: "PAGO" },
] as const;
export type PaymentMethod = typeof PAYMENT_METHODS[number]["value"];
export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return PAYMENT_METHODS.some(method => method.value === value);
}
export function paymentLabel(value: unknown) {
  return PAYMENT_METHODS.find(method => method.value === value)?.label ?? "Sin registrar";
}
export function paymentPayload(ids: string[], choices: Record<string, unknown>): Record<string, PaymentMethod> {
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error("Revisá los pedidos seleccionados.");
  const result: Record<string, PaymentMethod> = {};
  for (const id of ids) {
    const method = choices[id];
    if (!isPaymentMethod(method)) throw new Error("Elegí una opción de pago para cada pedido.");
    result[id] = method;
  }
  return result;
}

/** Only explicit, unambiguous payment instructions can skip the staff question. */
export function detectPaymentMethod(notes: unknown): PaymentMethod | null {
  if (typeof notes !== "string" || !notes.trim()) return null;
  const text = notes.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(?:no|sin|evitar)(?:\s+[a-z]+){0,3}\s+(?:pos|tarjeta|efectivo|qr|transferencia|pagado|pago)\b/.test(text)) return null;
  const methods = new Set<PaymentMethod>();
  if (/\b(?:pos|tarjeta|debito)\b/.test(text) || /\bcredito\b/.test(text.replace(/nota\s+(?:de\s+)?credito/g, ""))) methods.add("pos");
  if (/\b(?:efectivo|cash)\b/.test(text)) methods.add("cash");
  if (/\bqr\b/.test(text)) methods.add("qr");
  if (/\b(?:transferencia|transferido)\b/.test(text)) methods.add("transfer");
  if (/\b(?:pagado|abonado|ya\s+pago|pago\s+(?:confirmado|online))\b/.test(text) || /^\s*(?:\[)?pago(?:\])?[.!\s]*$/.test(text)) methods.add("paid");
  return methods.size === 1 ? [...methods][0] : null;
}
export function inferredPayments(orders: {id: string; delivery_notes?: string | null}[]) {
  const result: Record<string, PaymentMethod> = {};
  for (const order of orders) { const method = detectPaymentMethod(order.delivery_notes); if (method) result[order.id] = method; }
  return result;
}
