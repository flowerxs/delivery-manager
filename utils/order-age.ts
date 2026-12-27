type OrderAge = { id: string; created_at?: string };

function timestamp(order: OrderAge) {
  const value = Date.parse(order.created_at ?? "");
  return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

/** Compare original order entry times, never ticket numbers or the last edit time. */
export function compareOrderAge(a: OrderAge, b: OrderAge) {
  return timestamp(a) - timestamp(b);
}

export function olderOrdersLeftBehind<T extends OrderAge>(ready: readonly T[], selectedIds: readonly string[]): T[] {
  const selected = new Set(selectedIds);
  const times = ready.filter((p) => selected.has(p.id)).map(timestamp).filter((time) => time !== Number.MAX_SAFE_INTEGER);
  if (!times.length) return [];
  const newestSelected = Math.max(...times);
  return ready.filter((p) => !selected.has(p.id) && timestamp(p) < newestSelected).sort(compareOrderAge);
}
