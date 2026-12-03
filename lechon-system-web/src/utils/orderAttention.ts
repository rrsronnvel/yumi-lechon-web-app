import type { OrderDirectoryDto } from "@/hooks/useOrdersDirectory";

export const attentionLabels = {
  "No DP": "🚨 No DP",
  "Time TBD": "⏳ Time TBD",
  "No Location": "📍 No Address",
  "Incomplete Draft": "⚠️ Incomplete Draft",
} as const;

export type AttentionFlag = keyof typeof attentionLabels;

export function getRadarAttentionFlags(order: {
  totalAmount: number;
  balanceDue?: number;
  daysUntil?: number;
  attentionFlags?: AttentionFlag[];
}): AttentionFlag[] {
  if (order.daysUntil !== undefined && (order.daysUntil < 0 || order.daysUntil > 7)) return [];
  const flags = order.attentionFlags ?? ["No DP"];
  return order.totalAmount > 0 && (order.balanceDue ?? order.totalAmount) > 0
    ? flags : flags.filter((flag) => flag !== "No DP");
}

export function getAttentionUrgency(daysUntil: number) {
  if (daysUntil === 0) return "🚨 Due Today";
  if (daysUntil === 1) return "🚨 Due Tomorrow";
  return `⚠️ Due in ${daysUntil} days`;
}

export function needsDownpayment(order: Pick<OrderDirectoryDto,
  "grandTotal" | "balanceDue" | "downpayment" | "isTrustedCustomer" | "isCancelled" | "needsDownpayment">) {
  return !order.isCancelled && order.grandTotal > 0 && order.balanceDue > 0 &&
    (order.needsDownpayment ?? (order.downpayment <= 0 && !order.isTrustedCustomer));
}
