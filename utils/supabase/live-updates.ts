"use client";

import { useEffect, useRef } from "react";
import { createClient } from "./client";

const TABLES = ["orders", "delivery_routes", "route_orders", "courier_shifts", "profiles"];

/** Load once, then refresh only on database events or a manual request. */
export function useOperationalUpdates(refresh: () => Promise<unknown>, tables = TABLES) {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; }, [refresh]);
  const signature = tables.join(",");
  useEffect(() => {
    let disposed = false;
    let running = false;
    let queued = false;
    let changedWhileHidden = false;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    async function run() {
      if (disposed) return;
      if (document.visibilityState === "hidden") { changedWhileHidden = true; return; }
      changedWhileHidden = false;
      if (running) { queued = true; return; }
      running = true;
      try { await latest.current(); }
      catch { /* Pages own their errors; another event or manual request retries. */ }
      finally {
        running = false;
        if (queued && !disposed) { queued = false; schedule(); }
      }
    }
    function schedule() {
      if (disposed) return;
      clearTimeout(debounce);
      debounce = setTimeout(() => void run(), 150);
    }
    const db = createClient();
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
      clearTimeout(debounce);
      document.removeEventListener("visibilitychange", applyPendingChange);
      window.removeEventListener("operaciones:actualizar", schedule);
      void db.removeChannel(channel);
    };
  }, [signature]);
}
