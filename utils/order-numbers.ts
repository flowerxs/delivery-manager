/** Keep internal sequence/unique constraints; show the ticket number for imported orders. */
export function withDelysoftNumbers<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withDelysoftNumbers) as T;
  if (!value || typeof value !== "object") return value;
  const result = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withDelysoftNumbers(entry)]));
  if (typeof result.order_number === "number" && typeof result.delysoft_order_number === "number") result.order_number = result.delysoft_order_number;
  return result as T;
}
