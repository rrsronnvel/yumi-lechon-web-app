import { RemittanceVarianceBadge } from "@/components/manifest/RemittanceVarianceBadge";
import { namedRider, peso } from "@/utils/splitMoto";

export function RiderRemittanceDetails({ order }: {
  order: {
    expectedNetRemittance?: number | null;
    remittanceVariance?: number | null;
    remittanceVarianceNote?: string | null;
    riderShortageCollected?: boolean;
    riderRemittedAmount?: number | null;
    riderSignedBy?: string | null;
    assignedRiderName?: string | null;
    settlementCustodyStatus?: string | null;
  };
}) {
  const variance = order.remittanceVariance ?? 0;
  if (variance === 0) return null;

  const riderName = namedRider(order.riderSignedBy) || namedRider(order.assignedRiderName);
  const actualAfterHandover = order.settlementCustodyStatus === "Settled" ? order.riderRemittedAmount : null;

  return (
    <div className="space-y-1 rounded-lg border border-stone-200 bg-stone-50 p-2 text-xs text-stone-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">Rider Remittance{riderName && ` • ${riderName}`}</span>
        <RemittanceVarianceBadge
          variance={variance}
          expectedAmount={order.expectedNetRemittance ?? 0}
          collected={order.riderShortageCollected}
        />
      </div>
      {actualAfterHandover != null && <p>Actual remittance {peso(actualAfterHandover)}</p>}
      {order.remittanceVarianceNote && <p className="break-words">{order.remittanceVarianceNote}</p>}
    </div>
  );
}
