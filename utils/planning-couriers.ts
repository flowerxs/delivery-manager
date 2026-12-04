// A null slot is an unassigned itinerary, never a courier account or an assignment.
export function planningCourierSlots(availableIds: readonly string[]): Array<string | null> {
  return availableIds.length ? [...availableIds] : [null];
}
