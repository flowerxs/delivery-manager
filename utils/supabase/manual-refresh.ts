export const REPORTED_REFRESH_FAILURE = Symbol("reportedRefreshFailure");

type Refresh = () => Promise<unknown>;
const listeners = new Map<Refresh, boolean>();
let pending: Promise<boolean> | null = null;

export function registerManualRefresh(refresh: Refresh, beforeScreens = false) {
  listeners.set(refresh, beforeScreens);
  return () => { listeners.delete(refresh); };
}

export function requestManualRefresh(timeoutMs = 70000): Promise<boolean> {
  if (pending) return pending;
  if (!listeners.size) return Promise.reject(new Error("La pantalla todavía está cargando. Intentá actualizar nuevamente."));
  let timeout: ReturnType<typeof setTimeout>;
  const registered = [...listeners];
  const work = (async () => {
    // Receive new orders before reading screens, even if Realtime is reconnecting.
    // Still refresh saved data when the external source is temporarily unavailable.
    const results: PromiseSettledResult<unknown>[] = [];
    for (const beforeScreens of [true, false]) {
      results.push(...await Promise.allSettled(registered.filter(([, first]) => first === beforeScreens)
        .map(async ([refresh]) => refresh())));
    }
    if (results.some((result) => result.status === "rejected" || result.value === false)) {
      throw new Error("No se pudieron actualizar todos los datos. Revisá el aviso de la pantalla o tu conexión.");
    }
    return !results.some(result => result.status === "fulfilled" && result.value === REPORTED_REFRESH_FAILURE);
  })();
  const deadline = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new Error("La consulta está tardando demasiado. Revisá tu conexión e intentá de nuevo.")), timeoutMs);
  });
  pending = Promise.race([work, deadline]).finally(() => {
    clearTimeout(timeout);
    pending = null;
  });
  return pending;
}
