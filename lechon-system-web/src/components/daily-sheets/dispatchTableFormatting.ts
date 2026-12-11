import type { RoastingScheduleItem } from "@/hooks/useSchedules";

export const dispatchEditableCellClass = "cursor-pointer transition-colors hover:bg-amber-100/70 group";

export const formatDispatchTime = (timeString?: string) => {
  if (!timeString) return "-";

  try {
    if (timeString.length <= 8 && timeString.includes(":")) {
      const [hours, minutes] = timeString.split(":");
      const hourNum = parseInt(hours, 10);
      const ampm = hourNum >= 12 ? "PM" : "AM";
      const formattedHour = hourNum % 12 || 12;
      return `${formattedHour}:${minutes} ${ampm}`;
    }

    const dateObj = new Date(timeString);
    if (isNaN(dateObj.getTime())) return "Invalid";

    return dateObj.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "Error";
  }
};

export const formatDispatchWeight = (weight?: string | null): string => {
  if (!weight || weight === "-") return "-";
  return weight
    .replace(/\s*kg\b/gi, "")
    .replace(/\.00\b/g, "")
    .replace(/\.0\b/g, "")
    .trim() || "-";
};

export function getDispatchFulfillment(item: RoastingScheduleItem) {
  const isStorePickup =
    item.fulfillment === 0 ||
    item.fulfillmentType === "Pickup" ||
    item.fulfillmentType === 0 ||
    item.deliveryMethod === "Pickup" ||
    item.deliveryMethod === "Store Pickup" ||
    item.riderName === "Store Pickup";

  const isLalamove =
    item.fulfillment === 2 ||
    item.fulfillmentType === "Lalamove" ||
    item.fulfillmentType === 2 ||
    item.deliveryMethod === "Lalamove" ||
    item.riderName === "Lalamove" ||
    item.riderName === "Lalamove Courier";
  return { isStorePickup, isLalamove };
}
