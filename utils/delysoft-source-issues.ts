import { isDelysoftPickup } from "./delysoft-demo";
import type { LiveOrder } from "./delysoft-live";

/** Missing data with contact is ambiguous, not proof of either a delivery or a table. */
export function missingDeliveryAddresses(orders: readonly LiveOrder[]) {
  return orders.filter(order => !isDelysoftPickup(order.address, order.modality, order.notes) && !order.cancelled && !order.returned && !order.creditNote
    && (!order.address.trim() || order.address.trim().toLowerCase() === "sin dirección")
    && Boolean(order.customer?.trim()) && Boolean(order.phone?.trim()));
}
