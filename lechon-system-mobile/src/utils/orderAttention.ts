import type { OrderDirectoryDto } from '../hooks/useOrders';

export const attentionLabels = {
  'No DP': '🚨 No DP',
  'Time TBD': '⏳ Time TBD',
  'No Location': '📍 No Address',
  'Incomplete Draft': '⚠️ Incomplete Draft',
} as const;

export type AttentionFlag = keyof typeof attentionLabels;

export function needsDownpayment(order: Pick<OrderDirectoryDto,
  'grandTotal' | 'balanceDue' | 'downpayment' | 'isTrustedCustomer' | 'isCancelled' | 'needsDownpayment'>) {
  return !order.isCancelled && order.grandTotal > 0 && order.balanceDue > 0 &&
    (order.needsDownpayment ?? (order.downpayment <= 0 && !order.isTrustedCustomer));
}
