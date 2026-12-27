"use client";

import { useEffect, useId, useRef, useState } from "react";
import {fitDialogToVisibleViewport} from "../../utils/dialog-visible-viewport";
import { createClient } from "../../utils/supabase/client";
import { delysoftAddressParts, sameDelysoftDoor } from "../../utils/delysoft-address";

type Suggestion = { placeId: string; label: string; detail: string };
export default function VerificarDireccionDelysoft({ id, address, number, compacto = false, disabled = false, dudosa = false }: { id: string; address: string; number: string; compacto?: boolean; disabled?: boolean; dudosa?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [editing,setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { const element=dialog.current; if(open) { if(element&&!element.open)element.showModal(); } else element?.close(); },[open]);
  useEffect(()=>{if(open&&dialog.current)return fitDialogToVisibleViewport(dialog.current);},[open]);
  const originalDoor = delysoftAddressParts(address)?.number;
  const originalQuery = delysoftAddressParts(address)?.query ?? address.replace(/^\s*\[entrega\]\s*/i, "");
  const [query, setQuery] = useState(originalQuery);
  const [search, setSearch] = useState<{ sessionId: string; searchId: string; suggestions: Suggestion[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [canRetry, setCanRetry] = useState(false);
  useEffect(() => {
    if (!open || query.trim().length < 3) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const { data: { session } } = await createClient().auth.getSession();
          if (!session) throw new Error("Volvé a iniciar sesión.");
          if (controller.signal.aborted) return;
          setSearch(null); setError(""); setCanRetry(false); setSearching(true);
          const revisandoTicket = !dudosa && query.trim() === originalQuery && Boolean(delysoftAddressParts(address));
          const response = await fetch("/api/misushi-address", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({
            action: revisandoTicket ? "resolve" : "search",
            query: revisandoTicket && address.trim().length <= 180 ? address.trim() : query.trim(),
            ...(revisandoTicket ? {orderId:id,expectedAddress:address} : {}),
          }), signal: controller.signal });
          const result = await response.json();
          if (controller.signal.aborted) return;
          if (!response.ok) {
            setCanRetry(response.status >= 500);
            throw new Error(result.error || "No se pudo buscar la dirección.");
          }
          if (result.resolved) {
            const { data: saved, error: saveError } = await createClient().rpc("locate_delysoft_order", { p_order_id: id, p_expected_address: address, p_latitude: result.latitude, p_longitude: result.longitude, p_zone_id: result.zone.id, p_zone_name: result.zone.name, p_fee: result.zone.fee });
            if (saveError || saved === false) throw new Error("El pedido cambió o ya tiene una vuelta. Actualizá y volvé a verificar.");
            if (!controller.signal.aborted) { setOpen(false); window.dispatchEvent(new Event("operaciones:actualizar")); }
            return;
          }
          setSearch(result);
          setCanRetry(result.quoteUnavailable === true);
          setError(result.resolutionMessage ?? (result.quoteUnavailable ? "Se encontró una sugerencia para la puerta. La cobertura y la tarifa siguen pendientes." :
            result.suggestions?.length ? "" : "Probá con la calle y el número de puerta."));
        } catch (failure) { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "No se pudo buscar."); }
        finally { if(!controller.signal.aborted)setSearching(false); }
      })();
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, query, id, address, originalQuery, lookupAttempt, dudosa]);
  const expectedDoor = delysoftAddressParts(query)?.number;
  const changedBis = Boolean(originalDoor?.endsWith(" bis") && originalDoor !== expectedDoor);
  const noMatchingBis = Boolean(expectedDoor?.endsWith(" bis") && search?.suggestions.length
    && !search.suggestions.some((item) => sameDelysoftDoor(query, item.label)));

  async function select(item: Suggestion) {
    if (!search || busy || changedBis || (expectedDoor?.endsWith(" bis") && !sameDelysoftDoor(query, item.label))) return;
    setBusy(true); setError(""); setCanRetry(false);
    try {
      const db = createClient();
      const { data: { session } } = await db.auth.getSession();
      if (!session) throw new Error("Volvé a iniciar sesión.");
      const response = await fetch("/api/misushi-address", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ action: "quote", sessionId: search.sessionId, searchId: search.searchId, placeId: item.placeId, expectedQuery: query.trim(), orderId:id, expectedAddress:address }), signal: AbortSignal.timeout(30000) });
      const result = await response.json();
      if (!response.ok) {
        setCanRetry(response.status >= 500);
        throw new Error(result.error || "No se pudo verificar la dirección.");
      }
      if (!result.quoteable || !result.zone) throw new Error("Elegí una dirección dentro de la cobertura de Misushi.");
      const { data: saved, error: saveError } = result.saved ? {data:true,error:null} : await db.rpc("locate_delysoft_order", { p_order_id: id, p_expected_address: address, p_latitude: result.latitude, p_longitude: result.longitude, p_zone_id: result.zone.id, p_zone_name: result.zone.name, p_fee: result.zone.fee });
      if (saveError || saved === false) throw new Error("El pedido cambió o ya tiene una vuelta. Actualizá y volvé a verificar.");
      setOpen(false);
      window.dispatchEvent(new Event("operaciones:actualizar"));
    } catch (failure) { setError(failure instanceof Error ? failure.message : "No se pudo guardar."); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" disabled={disabled} aria-label={`Verificar dirección del pedido ${number}`} onClick={() => { setQuery(originalQuery); setSearch(null); setError(""); setCanRetry(false); setEditing(false); setOpen(true); }} className={compacto?"service-verify-address":"min-h-12 rounded-xl border border-[#FF8F7A] px-3 py-2 font-semibold"}>{dudosa ? "Confirmar dirección dudosa" : "Verificar dirección"}</button>
    <dialog ref={dialog} onCancel={event => { if(busy)event.preventDefault(); else {setOpen(false);setSearching(false);} }} aria-labelledby={titleId} className="service-address-dialog rounded-3xl border border-[#E8DCE7] bg-[#FFFFFF] text-[#3A0F3D] backdrop:bg-black/60">
      <header className="address-verification-heading"><h2 id={titleId}>Ubicar pedido #{number}</h2><button type="button" autoFocus disabled={busy} onClick={() => {setOpen(false);setSearching(false);}} aria-label="Cerrar verificación">×</button></header>
      <form className="address-verification-search" onSubmit={event=>{event.preventDefault();input.current?.blur();setEditing(false);setLookupAttempt(value=>value+1);}}>
        <label htmlFor={inputId}>Calle y número</label>
        <div><input ref={input} id={inputId} type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false} value={query} maxLength={180} onFocus={()=>setEditing(true)} onChange={event=>{setQuery(event.target.value);setSearch(null);setSearching(false);}} disabled={busy}/><button type="submit" disabled={busy||query.trim().length<3}>Buscar</button></div>
      </form>
      <div className="address-verification-body">
        <details className="address-ticket"><summary>Ver dirección del ticket</summary><p>{address}</p></details>
        <p className="address-verification-help">El apartamento, el BIS y las indicaciones del ticket se conservan.</p>
        {(changedBis || noMatchingBis) && <p role="status" className="mt-3">
          {changedBis ? "Conservá el número bis de la comanda." : "El mapa no ofrece una coincidencia para esta puerta bis."} Si el mostrador confirma la dirección, usá Preparar manualmente en Inicio.
        </p>}
        {(busy || searching) && <p role="status" className="mt-3">Buscando la puerta y verificando el envío…</p>}
        {error && <div className="mt-3"><p role="alert">{error}</p>{canRetry && <button type="button" disabled={busy} className="mt-2 min-h-11 rounded-lg border px-3 font-semibold" onClick={()=>{input.current?.blur();setEditing(false);setCanRetry(false);setError("");setSearch(null);setLookupAttempt(value=>value+1);}}>Reintentar verificación</button>}</div>}
        <div className="address-verification-results">{search?.suggestions.map(item=><button type="button" disabled={busy||changedBis||(expectedDoor?.endsWith(" bis")&&!sameDelysoftDoor(query,item.label))} onClick={()=>{input.current?.blur();setEditing(false);void select(item);}} key={item.placeId}><strong>{item.label}</strong><span>{item.detail}</span></button>)}</div>
      </div>
      {editing && <footer className="address-verification-keyboard"><button type="button" onClick={()=>{input.current?.blur();setEditing(false);}}>Ocultar teclado</button></footer>}
    </dialog>
  </>;
}
