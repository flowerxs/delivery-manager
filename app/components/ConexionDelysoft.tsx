"use client";

import { publishDelysoftReview, emptyDelysoftReview } from "../../utils/delysoft-review";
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
  useEffect(() => {
    publishDelysoftReview(status.reviewNumbers ?? emptyDelysoftReview());
  }, [status.reviewNumbers]);
  useEffect(() => () => publishDelysoftReview(emptyDelysoftReview()), []);

  const time = status.capturedAt ? new Date(status.capturedAt).toLocaleTimeString("es-UY", { timeZone: "America/Montevideo", hour: "2-digit", minute: "2-digit" }) : null;
  if (!status.error && !status.paused) return null;
  return <div className="delysoft-statusbar border-b border-[#E8DCE7] px-4 py-2 text-sm">
    {status.error && <div className="mx-auto mt-1 flex max-w-7xl flex-wrap items-center justify-between gap-2 rounded-lg bg-[#FDEAE5] px-3 py-2">
      <p role="alert">{status.error}{time && status.code !== "PC1_STALE" ? ` · Última captura ${time}` : ""}{ultimaConsulta ? ` · Última consulta exitosa ${ultimaConsulta}` : ""}</p>
      {!status.paused && <button type="button" className="min-h-11 rounded-lg border border-[#3A0F3D] px-3 font-semibold" disabled={reintentando} onClick={() => void intentarRecepcion()}>{reintentando ? "Consultando…" : "Reintentar"}</button>}
    </div>}
  </div>;
}
