"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "../../utils/supabase/client";
import { registerManualRefresh } from "../../utils/supabase/manual-refresh";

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
      changed: () => { announce(); channel?.postMessage("changed"); },
    });
    if (channel) channel.onmessage = event => { if (event.data === "changed") announce(); };
    reintentar.current = receiver.refresh;
    const unregister = registerManualRefresh(receiver.refresh, true);
    document.addEventListener("visibilitychange", receiver.resume);
    window.addEventListener("online", receiver.resume);
    return () => {
      reintentar.current = null;
      receiver.dispose(); unregister(); channel?.close();
      document.removeEventListener("visibilitychange", receiver.resume);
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

  const ultimaConsulta = status.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleTimeString("es-UY", {
    timeZone: "America/Montevideo", hour: "2-digit", minute: "2-digit",
  }) : null;
  const time = status.capturedAt ? new Date(status.capturedAt).toLocaleTimeString("es-UY", { timeZone: "America/Montevideo", hour: "2-digit", minute: "2-digit" }) : null;
  return <div className="delysoft-statusbar border-b border-[#E8DCE7] bg-[#FAF7F1] px-4 py-2 text-sm text-[#3A0F3D]">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-5 gap-y-1">
      <p role="status">{status.error ? status.code === "PC1_STALE" ? `⚠ PC1 sin lectura reciente${time ? ` · última captura ${time}` : ""}` : "⚠ Delysoft: conexión interrumpida" : status.enabled ? `● Delysoft conectado${time ? ` · ${status.idle ? "sin cambios desde" : "lectura"} ${time}` : ""} · sin PedidosYa` : status.message}</p>
      {status.enabled && <span className={status.error ? "text-xs text-[#765E73]" : "tablet-support-copy text-xs text-[#765E73]"}>{status.error ? "Reintentando la recepción automáticamente" : "Recepción automática con esta app abierta"}</span>}
    </div>
    {status.error && <div className="mx-auto mt-1 flex max-w-7xl flex-wrap items-center justify-between gap-2 rounded-lg bg-[#FDEAE5] px-3 py-2">
      <p role="alert">{status.error}{time && status.code !== "PC1_STALE" ? ` · Última captura ${time}` : ""}{ultimaConsulta ? ` · Última consulta exitosa ${ultimaConsulta}` : ""}</p>
      {!status.paused && <button type="button" className="min-h-11 rounded-lg border border-[#3A0F3D] px-3 font-semibold" disabled={reintentando} onClick={() => void intentarRecepcion()}>{reintentando ? "Consultando…" : "Reintentar"}</button>}
    </div>}
    {(!!status.missingAddressCount || !!status.needsReview) && <div className="delysoft-issues mx-auto max-w-7xl">
      {!!status.missingAddressCount && <details className="delysoft-issue"><summary>⚠ {status.missingAddressCount} sin dirección<span>Ver detalle</span></summary><p role="alert">Sin dirección en la conexión: {status.missingAddressNumbers?.map(n => `#${n}`).join(", ")}{status.missingAddressCount > (status.missingAddressNumbers?.length ?? 0) ? ` y ${status.missingAddressCount - (status.missingAddressNumbers?.length ?? 0)} más` : ""}. Comprobá si son para reparto antes de cargarlos. La conexión no permite ubicarlos automáticamente.</p></details>}
      {!!status.needsReview && <details className="delysoft-issue"><summary>⚠ {status.needsReview} para revisar<span>Ver detalle</span></summary><p role="alert">Revisá en Delysoft {status.reviewNumbers?.length ? status.reviewNumbers.map(n => `#${n}`).join(", ") : `${status.needsReview} pedido(s)`}: cambiaron después de asignarlos. La vuelta y sus cobros se conservan hasta que el local decida.</p></details>}
    </div>}
  </div>;
}
