const STORE_PICKUP_PLACEHOLDERS = new Set([
  "store pickup",
  "walk-in store pickup",
  "store counter",
  "pickup",
]);

/**
 * Returns true if the given address string is a literal Store Pickup placeholder
 * (e.g. "Store Pickup", "store  pickup", "Store Counter") rather than a real customer address.
 */
export function isStorePickupAddressPlaceholder(value?: string | null): boolean {
  if (!value) return false;
  const normalized = value.trim().replace(/\s+/g, " ").toLowerCase();
  return STORE_PICKUP_PLACEHOLDERS.has(normalized);
}

/**
 * Clears stale Store Pickup placeholders when an order's fulfillment is Delivery (1) or Lalamove (2).
 * Real addresses are always preserved intact (including when switching between Delivery and Lalamove).
 */
export function sanitizeAddressForFulfillment(
  value: string | null | undefined,
  fulfillment: number,
): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  if ((fulfillment === 1 || fulfillment === 2) && isStorePickupAddressPlaceholder(trimmed)) {
    return "";
  }
  return trimmed;
}

/**
 * Formats a location cell for Daily Sheets (Kitchen View, Rider View, etc.).
 * Delivery / Lalamove orders NEVER display a "Store Pickup" placeholder — if missing/blank,
 * returns `{ text: "No address", isMissing: true }` (or `"-"` when compact/clean fallback is preferred).
 */
export function formatDispatchLocation(
  location: string | null | undefined,
  isStorePickup: boolean,
  emptyPickupLabel: "Store Counter" | "Store Pickup" = "Store Counter",
): { text: string; isMissing: boolean } {
  const trimmed = (location ?? "").trim();
  const isEmptyOrDash = !trimmed || trimmed === "-";

  if (isStorePickup) {
    if (isEmptyOrDash || isStorePickupAddressPlaceholder(trimmed)) {
      return { text: emptyPickupLabel, isMissing: false };
    }
    return { text: trimmed, isMissing: false };
  }

  if (isEmptyOrDash || isStorePickupAddressPlaceholder(trimmed)) {
    return { text: "No address", isMissing: true };
  }

  return { text: trimmed, isMissing: false };
}
