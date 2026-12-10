const createdClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  hour: "numeric",
  minute: "2-digit",
});

export function formatCreatedTime(value?: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : createdClock.format(date);
}

interface CreatedOrder {
  assistedByAdmin?: string | null;
  items?: { quantity: number; minimumWeightKg?: number; categoryName: string }[];
}

export function getCreatedOrderTally(orders: readonly CreatedOrder[]) {
  const admins = new Map<string, number>();
  let whole = 0;
  let bellies = 0;
  for (const order of orders) {
    const admin = order.assistedByAdmin?.trim() || "Unassigned";
    admins.set(admin, (admins.get(admin) ?? 0) + 1);
    for (const item of order.items ?? []) {
      if (/belly/i.test(item.categoryName)) bellies += item.quantity;
      else if ((item.minimumWeightKg ?? 0) > 0) whole += item.quantity;
    }
  }
  return {
    total: orders.length,
    whole,
    bellies,
    admins: [...admins].sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b)),
  };
}

export function matchesCreatedOrderSearch(order: {
  id: number;
  orderReference?: string;
  customerName: string;
  facebookName?: string | null;
  contactNumber?: string;
}, search: string): boolean {
  const term = search.trim().replace(/^#+/, "").toLowerCase();
  return !term || [order.id, order.orderReference, order.customerName, order.facebookName, order.contactNumber]
    .some(value => value != null && String(value).toLowerCase().includes(term));
}
