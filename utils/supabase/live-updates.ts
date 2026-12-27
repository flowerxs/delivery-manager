"use client";

import { useEffect, useRef } from "react";
import { createClient } from "./client";
import { registerManualRefresh } from "./manual-refresh";

const TABLES = ["orders", "delivery_routes", "route_orders", "courier_shifts", "profiles"];

/** Load once, then refresh only on database events or a manual request. */
export function useOperationalUpdates(refresh: () => Promise<unknown>, tables = TABLES) {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; }, [refresh]);
  const signature = tables.join(",");
  useEffect(() => {
    let disposed = false;
    let chain: Promise<unknown> = Promise.resolve();
    let changedWhileHidden = false;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    function refreshNow() {
      const task = chain.catch(() => undefined).then(() => disposed ? undefined : latest.current());
      chain = task;
      return task;
    }
    async function run() {
      if (disposed) return;
      if (document.visibilityState === "hidden") { changedWhileHidden = true; return; }
      changedWhileHidden = false;
      try { await refreshNow(); }
      catch { /* Pages own their errors; another event or manual request retries. */ }
    }
    function schedule() {
      if (disposed) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => void run(), 150);
    }
    const db = createClient();
    const unregister = registerManualRefresh(() => {
      clearTimeout(debounce);
      return refreshNow();
    });
    let channel = db.channel(`operations-${crypto.randomUUID()}`);
    for (const table of signature.split(",")) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, schedule);
    }
    channel.subscribe((status) => { if (status === "SUBSCRIBED") schedule(); });
    schedule();
    const applyPendingChange = () => {
      if (changedWhileHidden && document.visibilityState === "visible") schedule();
    };
    document.addEventListener("visibilitychange", applyPendingChange);
    window.addEventListener("operaciones:actualizar", schedule);
    return () => {
      disposed = true;
      unregister();
      clearTimeout(debounce);
      document.removeEventListener("visibilitychange", applyPendingChange);
      window.removeEventListener("operaciones:actualizar", schedule);
      void db.removeChannel(channel);
    };
  }, [signature]);
}
