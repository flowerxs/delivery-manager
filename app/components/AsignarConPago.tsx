"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { PAYMENT_METHODS, paymentPayload, inferredPayments, type PaymentMethod } from "../../utils/order-payments";

type Order = { id: string; order_number: number; customer_name: string; delivery_address: string; delivery_notes?: string | null };
export default function AsignarConPago({ orders, courierName, onCancel, onConfirm, children }: {
  orders: Order[]; courierName: string; onCancel: () => void;
  onConfirm: (payments: Record<string, PaymentMethod>) => Promise<string | null>;
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sending = useRef(false);
  const titleId = useId();
  const [choices, setChoices] = useState<Record<string, PaymentMethod>>(() => inferredPayments(orders));
  const automatic = inferredPayments(orders);
  const missing = orders.filter(order => !automatic[order.id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const effective = { ...choices, ...automatic };
  const complete = orders.length > 0 && orders.every(order => effective[order.id]);
  async function confirm() {
    if (sending.current) return;
    let payments: Record<string, PaymentMethod>;
    try { payments = paymentPayload(orders.map(o => o.id), effective); }
    catch (e) { setError(e instanceof Error ? e.message : "Revisá las opciones de pago."); return; }
    sending.current = true; setBusy(true); setError("");
    try {
      const problem = await onConfirm(payments);
      if (problem) setError(problem);
    } catch { setError("No se pudo asignar. Intentá nuevamente."); }
    finally { sending.current = false; setBusy(false); }
  }
  return <dialog ref={dialog} className="assignment-payment-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!sending.current) onCancel(); }}>
    <form onSubmit={event => { event.preventDefault(); void confirm(); }}>
      <header><div><h2 id={titleId}>Asignar a {courierName}</h2><p>{missing.length ? "Completá el pago de los pedidos sin indicación clara." : "Pagos tomados de las observaciones."}</p></div><button type="button" aria-label="Cerrar ventana de pagos" disabled={busy} onClick={onCancel}>×</button></header>
      <div className="assignment-payment-body">
        {children}
        {Object.keys(automatic).length > 0 && <p className="assignment-detected-payments">{orders.filter(order => automatic[order.id]).map(order => `#${order.order_number}: ${PAYMENT_METHODS.find(m => m.value === automatic[order.id])?.label}`).join(" · ")}</p>}
        <fieldset disabled={busy} className="assignment-payment-orders"><legend className="sr-only">Pago de los pedidos</legend>{missing.map(order => <fieldset key={order.id} className="assignment-payment-order"><legend>#{String(order.order_number).padStart(3, "0")} <span>{order.customer_name}</span></legend><p title={order.delivery_address}>{order.delivery_address}</p><div className="assignment-payment-options">{PAYMENT_METHODS.map(method => <label key={method.value}><input type="radio" name={titleId + order.id} value={method.value} checked={choices[order.id] === method.value} onChange={() => { setChoices(current => ({ ...current, [order.id]: method.value })); setError(""); }} /><span>{method.label}</span></label>)}</div></fieldset>)}</fieldset>
        {missing.length > 1 && choices[missing[0]?.id] && <button type="button" className="assignment-copy-payment" disabled={busy} onClick={() => setChoices(current => ({ ...current, ...Object.fromEntries(missing.map(order => [order.id, current[missing[0].id]])) }))}>Usar {PAYMENT_METHODS.find(m => m.value === choices[missing[0].id])?.label} en los pendientes</button>}
        {error && <p role="alert" className="dispatch-warning">{error}</p>}
      </div>
      <footer><button type="button" disabled={busy} onClick={onCancel}>Volver</button><button type="submit" disabled={busy || !complete}>{busy ? "Asignando…" : "Confirmar asignación"}</button></footer>
    </form>
  </dialog>;
}
