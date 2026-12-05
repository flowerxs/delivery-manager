import type { SupabaseClient } from "@supabase/supabase-js";

export async function markKitchenOrderReady(db: SupabaseClient, id: string) {
  // Compare-and-set: a concurrent assignment, deletion or pickup must never be overwritten.
  const { data, error } = await db.from("orders").update({ status: "ready" })
    .eq("id", id).in("status", ["pending", "preparing"])
    .eq("fulfillment_type", "delivery").is("deleted_at", null)
    .select("id").maybeSingle();
  if (error) throw new Error("No se pudo marcar listo. Intentá de nuevo.");
  if (!data) throw new Error("El pedido cambió en otro dispositivo. Actualizá para ver su estado.");
}
