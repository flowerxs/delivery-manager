const empty: readonly number[] = [];
let snapshot = empty;
const listeners = new Set<() => void>();

export function publishDelysoftReview(numbers: readonly number[]) {
  if (snapshot.length === numbers.length && snapshot.every((n, i) => n === numbers[i])) return;
  snapshot = [...numbers];
  listeners.forEach(listener => listener());
}

export function subscribeDelysoftReview(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function delysoftReviewSnapshot() { return snapshot; }
export function emptyDelysoftReview() { return empty; }
