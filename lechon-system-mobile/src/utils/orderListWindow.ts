export const ORDER_PAGE_SIZE = 20;

export function getVisibleOrders<T>(orders: readonly T[], page: number) {
  return orders.slice(0, page * ORDER_PAGE_SIZE);
}
