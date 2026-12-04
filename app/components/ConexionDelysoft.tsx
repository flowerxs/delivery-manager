"use client";

import { useEffect, useState } from "react";
import { createClient } from "../../utils/supabase/client";
import { registerManualRefresh } from "../../utils/supabase/manual-refresh";

type Status = { enabled?: boolean; paused?: boolean; code?: string; message?: string; error?: string; capturedAt?: string; needsReview?: number; reviewNumbers?: number[] };

/** One importer per staff app shell. Database events update screens; forms and routes are untouched. */
export default function ConexionDelysoft({ userId }: { userId: string }) {
  const [status, setStatus] = useState<Status>({ message: "Conectando Delysoft…" });
  useEffect(() => {
    let disposed = false, enabled = true, cycling = false;
    let pending: Promise<boolean> | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const db = createClient();
    async function receive() {
      if (disposed) return true;
      if (pending) return pending;
      pending = (async () => {
        try {
          const { data: { session } } = await db.auth.getSession();
          if (session?.user.id !== userId) return false;
          const response = await fetch("/api/delysoft/sync", {
            method: "POST", headers: { Authorization: `Bearer ${session.access_token}` },
            signal: AbortSignal.timeout(60000),
          });
          const result = await response.json() as Status;
          if (result.paused) {
            enabled = false;
            if (!disposed) setStatus({ enabled: false, paused: true, message: result.error });
            return true;
          }
          if (!response.ok && result.code === "PC1_STALE") {
            enabled = true;
            if (!disposed) setStatus((previous) => ({ ...previous, ...result, enabled: true, paused: false }));
            return false;
          }
          if (!response.ok) throw new Error(result.error || "No se pudo consultar Delysoft.");
          enabled = result.enabled === true;
          if (!disposed) setStatus((previous) => ({ ...previous, ...result, code: undefined, error: undefined, paused: false }));
          return true;
        } catch (error) {
          if (!disposed) setStatus((previous) => ({ ...previous, code: undefined, error: error instanceof Error ? error.message : "No se pudo consultar Delysoft." }));
          return false;
        } finally { pending = null; }
      })();
      return pending;
    }
    async function cycle(force = false): Promise<boolean> {
      if (cycling) return pending ?? true;
      cycling = true;
      clearTimeout(timer);
      try {
        const result = force || document.visibilityState === "visible" ? await receive() : true;
        if (!disposed && enabled) timer = setTimeout(() => void cycle(), 30000);
        return result;
      } finally { cycling = false; }
    }
    const onVisible = () => { if (document.visibilityState === "visible") void cycle(); };
    const unregister = registerManualRefresh(() => cycle(true), true);
    document.addEventListener("visibilitychange", onVisible);
    void cycle();
    return () => { disposed = true; clearTimeout(timer); unregister(); document.removeEventListener("visibilitychange", onVisible); };
  }, [userId]);

  const time = status.capturedAt ? new Date(status.capturedAt).toLocaleTimeString("es-UY", { timeZone: "America/Montevideo", hour: "2-digit", minute: "2-digit" }) : null;
  return <div className="border-b border-[#E8DCE7] bg-[#FAF7F1] px-4 py-2 text-sm text-[#3A0F3D]">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-5 gap-y-1">
      <p role="status">{status.error ? status.code === "PC1_STALE" ? `⚠ PC1 sin lectura reciente${time ? ` · última captura ${time}` : ""}` : "⚠ Delysoft: conexión interrumpida" : status.enabled ? `● Delysoft conectado${time ? ` · lectura ${time}` : ""} · sin PedidosYa` : status.message}</p>
      {status.enabled && <span className="text-xs text-[#765E73]">{status.error ? "Reintentando la recepción automáticamente" : "Recepción automática con esta app abierta"}</span>}
    </div>
    {status.error && <p role="alert" className="mx-auto mt-1 max-w-7xl">{status.error}</p>}
    {!!status.needsReview && <p role="alert" className="mx-auto mt-1 max-w-7xl font-semibold">Revisá en Delysoft {status.reviewNumbers?.length ? status.reviewNumbers.map((n) => `#${n}`).join(", ") : `${status.needsReview} pedido(s)`}: cambiaron después de asignarlos. La vuelta y sus cobros se conservan hasta que el local decida.</p>}
  </div>;
}
