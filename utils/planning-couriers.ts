// Plan three geographic groups even if riders have not checked in yet.
// A null slot is an unassigned itinerary, never a courier account or an assignment.
export function planningCourierSlots(availableIds: readonly string[]): Array<string | null> {
  const ids = [...new Set(availableIds)].slice(0, 3);
  return [...ids, ...Array<null>(3 - ids.length).fill(null)];
}
