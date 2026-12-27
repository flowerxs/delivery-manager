"use client";

import DelysoftCashboxNotice from "./DelysoftCashboxNotice";
import {publishCashboxStatus} from "../../utils/delysoft-cashbox-events";
import { publishDelysoftReview, emptyDelysoftReview } from "../../utils/delysoft-review";
import { useEffect, useRef, useState } from "react";
import { createClient } from "../../utils/supabase/client";
import { registerManualRefresh, REPORTED_REFRESH_FAILURE } from "../../utils/supabase/manual-refresh";

import { startDelysoftReceiver, type DelysoftStatus } from "../../utils/delysoft-receiver";

/** One importer per staff app shell. Database events update screens; forms and routes are untouched. */
export default function ConexionDelysoft({ userId }: { userId: string }) {
  const [status, setStatus] = useState<DelysoftStatus>({ message: "Conectando Delysoft…" });
  const reintentar = useRef<(() => Promise<boolean>) | null>(null);
  const [reintentando, setReintentando] = useState(false);
  useEffect(() => {
    const db = createClient();
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("ronda-delysoft-updates") : null;
    const announce = () => window.dispatchEvent(new Event("operaciones:actualizar"));
    const receiver = startDelysoftReceiver({
      userId,
      getSession: async () => (await db.auth.getSession()).data.session,
      fetch,
      visible: () => document.visibilityState === "visible",
      status: setStatus,
      changed: () => { announce(); channel?.postMessage("changed"); window.dispatchEvent(new Event("delysoft:recibido")); },
    });
    if (channel) channel.onmessage = event => { if (event.data === "changed") { announce(); window.dispatchEvent(new Event("delysoft:recibido")); } };
    reintentar.current = receiver.refresh;
    const unregister = registerManualRefresh(async () => (await receiver.refresh()) ? true : REPORTED_REFRESH_FAILURE, true);
    document.addEventListener("visibilitychange", receiver.resume);
    window.addEventListener("delysoft:caja",receiver.resume);
    window.addEventListener("online", receiver.resume);
    return () => {
      reintentar.current = null;
      receiver.dispose(); unregister(); channel?.close();
      document.removeEventListener("visibilitychange", receiver.resume);
      window.removeEventListener("delysoft:caja",receiver.resume);
      window.removeEventListener("online", receiver.resume);
    };
  }, [userId]);

  async function intentarRecepcion() {
    setReintentando(true);
    try {
      await reintentar.current?.();
    } finally {
      setReintentando(false);
    }
  }

  useEffect(()=>{if(status.cashbox)publishCashboxStatus(status.cashbox);},[status.cashbox]);
  useEffect(()=>()=>publishCashboxStatus(null),[]);

  const ultimaConsulta = status.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleTimeString("es-UY", {
    timeZone: "America/Montevideo", hour: "2-digit", minute: "2-digit",
  }) : null;
  useEffect(() => {
    publishDelysoftReview(status.reviewNumbers ?? emptyDelysoftReview());
  }, [status.reviewNumbers]);
  useEffect(() => () => publishDelysoftReview(emptyDelysoftReview()), []);

  const time = status.capturedAt ? new Date(status.capturedAt).toLocaleTimeString("es-UY", { timeZone: "America/Montevideo", hour: "2-digit", minute: "2-digit" }) : null;
  const pendientes = status.invalidOrderNumbers ?? 0;
  if (!status.error && !status.paused && !pendientes) {
    return <><DelysoftCashboxNotice /><div className="delysoft-statusbar mx-auto w-full max-w-7xl px-4 py-1.5 text-sm" role="status">
      {status.enabled && ultimaConsulta ? <>
        <span aria-hidden="true" className="mr-2 inline-block size-2 rounded-full bg-emerald-500 align-middle" />
        <strong>Delysoft conectado</strong>
        <span> · Última lectura {ultimaConsulta}</span>
        {status.idle && time && <span> · Sin cambios desde la captura de las {time}</span>}
      </> : status.message ?? "Consultando Delysoft…"}
    </div></>;
  }
  return <><DelysoftCashboxNotice /><section className="delysoft-statusbar px-4 py-2 text-sm" aria-label="Recepción de pedidos">
    <div className="delysoft-reception-alert mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 rounded-lg px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p role="alert" className="font-bold">{status.paused ? "Recepción de Delysoft pausada" : status.error ? "No entran pedidos nuevos de Delysoft" : `${pendientes} ${pendientes === 1 ? "comanda sin número válido" : "comandas sin número válido"}`}</p>
        <p>{ultimaConsulta ? `Última consulta exitosa ${ultimaConsulta}` : "Los pedidos guardados siguen disponibles."}</p>
        {!status.error && !!pendientes && <p>Las demás comandas se recibieron. Revisá en Delysoft las que quedaron sin número.</p>}
        {status.error && <details className="mt-1">
          <summary className="w-fit cursor-pointer underline underline-offset-2">Ver detalle</summary>
          <p className="mt-1 break-words">{status.error}{time && status.code !== "PC1_STALE" ? ` · Última captura ${time}` : ""}</p>
        </details>}
      </div>
      {!status.paused && <button type="button" className="min-h-11 shrink-0 rounded-lg border px-3 font-semibold" disabled={reintentando} onClick={() => void intentarRecepcion()}>{reintentando ? "Consultando…" : "Reintentar"}</button>}
    </div>
  </section></>;
}
