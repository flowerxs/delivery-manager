import type {CashboxStatus} from "./delysoft-cashbox";
export type DelysoftStatus = {
  cashbox?:CashboxStatus;
  enabled?: boolean; paused?: boolean; code?: string; message?: string; error?: string;
  capturedAt?: string; sourceReadAt?: string; lastSuccessAt?: string; version?: string; dataVersion?: string; idle?: boolean; unchanged?: boolean;
  imported?: number; updated?: number; excluded?: number; located?: number;
  needsReview?: number; reviewNumbers?: number[];
  invalidOrderNumbers?: number;
  missingAddressCount?: number; missingAddressNumbers?: number[];
};

type Options = {
  userId: string;
  getSession: () => Promise<{ user: { id: string }; access_token: string } | null>;
  fetch: typeof fetch;
  visible: () => boolean;
  status: (update: (previous: DelysoftStatus) => DelysoftStatus) => void;
  changed: () => void;
  schedule?: (callback: () => void, delay: number) => unknown;
  cancel?: (timer: unknown) => void;
};

/** Receive then signal committed data changes, independently of Supabase Realtime. */
export function startDelysoftReceiver(options: Options) {
  // Native browser fetch requires the Window/global receiver, not the options object.
  const request = options.fetch.bind(globalThis);
  const schedule = options.schedule ?? ((callback, delay) => setTimeout(callback, delay));
  const cancel = options.cancel ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const lifetime = new AbortController();
  let disposed = false;
  let timer: unknown;
  let pending: Promise<boolean> | null = null;
  let enabled = true;
  let lastVersion: string | undefined;
  let lastDataVersion: string | undefined;
  let firstSuccess = true;
  let lastCashboxSignature:string|undefined;

  async function receive(force: boolean) {
    const session = await options.getSession();
    if (disposed) return true;
    if (session?.user.id !== options.userId) throw new Error("La sesión del mostrador venció. Volvé a iniciar sesión.");
    const response = await request("/api/delysoft/sync", {
      method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, ...(firstSuccess || force ? { "X-Delysoft-Full-Read": "1" } : {}) },
      signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(60000)]),
      cache: "no-store",
    });
    const result = await response.json() as DelysoftStatus;
    if (disposed) return true;
    if (result.paused) {
      enabled = false;
      options.status(() => ({ ...result, enabled: false, paused: true, message: result.error }));
      return true;
    }
    if (!response.ok && result.code === "PC1_STALE") {
      enabled = true;
      options.status(previous => ({ ...previous, ...result, enabled: true, paused: false }));
      return false;
    }
    if (!response.ok) throw new Error(result.error || "No se pudo consultar Delysoft.");
    enabled = result.enabled === true;
    options.status(previous => ({ ...previous, ...result, code: undefined, error: undefined, paused: false, lastSuccessAt: enabled ? result.sourceReadAt ?? previous.lastSuccessAt : undefined }));
    if (enabled) {
      const cashboxSignature=result.cashbox?JSON.stringify([result.cashbox.state,result.cashbox.turn,result.cashbox.blocked,result.cashbox.eventId,result.cashbox.eventStatus,result.cashbox.summary?.token]):undefined;
      const changed = (cashboxSignature!==undefined&&cashboxSignature!==lastCashboxSignature)||firstSuccess || (result.version !== undefined && result.version !== lastVersion)
        || (result.dataVersion !== undefined && result.dataVersion !== lastDataVersion)
        || [result.imported, result.updated, result.excluded, result.located].some(n => typeof n === "number" && n > 0);
      lastCashboxSignature=cashboxSignature??lastCashboxSignature;
      lastVersion = result.version ?? lastVersion;
      lastDataVersion = result.dataVersion ?? lastDataVersion;
      firstSuccess = false;
      if (changed) options.changed();
    }
    return !result.invalidOrderNumbers;
  }

  function cycle(force = false): Promise<boolean> {
    if (disposed) return Promise.resolve(true);
    if (pending) return pending;
    if (timer !== undefined) cancel(timer);
    // Defer work one microtask so even a synchronous failure releases pending correctly.
    pending = Promise.resolve().then(async () => {
      if (disposed) return true;
      try { return force || options.visible() ? await receive(force) : true; }
      catch (error) {
        if (!disposed) options.status(previous => ({ ...previous, code: undefined, error: error instanceof Error ? error.message : "No se pudo consultar Delysoft." }));
        return false;
      } finally {
        pending = null;
        if (!disposed) timer = schedule(() => { void cycle(); }, enabled ? 15000 : 60000);
      }
    });
    return pending;
  }
  void cycle();
  return {
    refresh: () => cycle(true),
    resume: () => { if (options.visible()) void cycle(); },
    dispose: () => { disposed = true; if (timer !== undefined) cancel(timer); lifetime.abort(); },
  };
}
