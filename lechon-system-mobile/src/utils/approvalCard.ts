import type { PendingOwnerConfirmationDto } from "../hooks/useFloorAction";
import { sanitizeFreebiesSummary } from "./freebiesHelper.ts";

const dateFormat = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });
const amountFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 2 });

function bookingDate(value?: string | null): Date | null {
  if (!value) return null;
  // The booking API stores Philippine wall time and may omit the offset.
  const stamp = new Date(/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : value + "+08:00");
  return Number.isNaN(stamp.getTime()) ? null : stamp;
}

export function getApprovalCardDetails(order: PendingOwnerConfirmationDto) {
  const target = bookingDate(order.targetDeliveryTime);
  const pickup = order.fulfillment === 0;
  const departure = order.isTimeTbd ? null : bookingDate(pickup ? order.targetDeliveryTime : order.riderDepartureTime);
  const departureClock = departure ? timeFormat.format(departure) : "Pending";
  const departureLabel = departure && target && dateFormat.format(departure) !== dateFormat.format(target)
    ? dateFormat.format(departure) + " · " + departureClock : departureClock;
  const money = (value: number) => "₱" + amountFormat.format(value);

  const freebies = sanitizeFreebiesSummary(order.freebiesSummary);
  const promo = sanitizeFreebiesSummary(order.promoPackageLabel);
  const promoSummary = promo && !freebies?.includes(promo) ? [promo, freebies].filter(Boolean).join(" · ") : freebies;

  return {
    freebies,
    promoSummary,
    title: "#" + order.orderReference.replace(/^#/, "") + " · " + order.customerName,
    total: money(order.grandTotal),
    schedule: target ? dateFormat.format(target) + " · " + (order.isTimeTbd ? "Time TBD" : timeFormat.format(target)) : "Date pending",
    departure: (pickup ? "🏪 Pickup: " : "🛵 Dep: ") + departureLabel,
    deposit: order.downpayment > 0
      ? "💵 DP: " + money(order.downpayment) + (order.downpaymentMethod && order.downpaymentMethod !== "None" ? " · " + order.downpaymentMethod : "")
      : "⚠️ NO DP",
    balance: money(order.balanceDue ?? Math.max(0, order.grandTotal - order.downpayment)) + " Due",
    fulfillment: [pickup ? "Store Pickup" : order.fulfillment === 2 ? "Lalamove" : "Delivery", order.deliveryAddress].filter(Boolean).join(" · "),
    items: order.itemsSummary.split(", ").filter(Boolean),
    encodedBy: ["Encoded by " + order.createdBy, order.assistedByAdmin && "Assisted by " + order.assistedByAdmin].filter(Boolean).join(" · "),
  };
}
