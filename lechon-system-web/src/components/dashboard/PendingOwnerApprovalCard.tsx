import { WalkInBadge } from "@/components/WalkInBadge";
import { PersonalFbBadge } from "@/components/PersonalFbBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { PendingOwnerConfirmationDto } from "@/hooks/useDashboard";
import { getApprovalCardDetails } from "@/utils/approvalCard";

export function PendingOwnerApprovalCard({
  order, canConfirm, isConfirming, onConfirm, onView,
}: {
  order: PendingOwnerConfirmationDto;
  canConfirm: boolean;
  isConfirming: boolean;
  onConfirm: () => void;
  onView: () => void;
}) {
  const details = getApprovalCardDetails(order);
  const { freebies, promoSummary } = details;
  const promoStyle = freebies?.includes("🚫 No")
    ? "border-rose-300 bg-rose-100 text-rose-800"
    : freebies?.includes("Raw Innards") || freebies?.includes(":")
      ? "border-amber-300 bg-amber-100 text-amber-900"
      : "border-emerald-300 bg-emerald-100 text-emerald-900";

  return (
    <article className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-bold text-stone-950">{details.title}</h3>
          <WalkInBadge source={order.source} customerName={order.customerName} facebookName={order.facebookName} />
          <PersonalFbBadge source={order.source} />
          <div className="text-xs text-stone-600">{[order.facebookName, order.contactNumber].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[10px] font-semibold uppercase text-stone-600">Grand Total</div>
          <strong className="text-lg tabular-nums text-stone-950">{details.total}</strong>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <div className="text-[10px] font-semibold uppercase text-stone-600">Target Delivery</div>
          <div className="font-bold text-stone-950">{details.schedule}</div>
        </div>
        <Badge variant="outline" className="border-sky-300 bg-sky-100 text-sky-950">{details.departure}</Badge>
      </div>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={order.downpayment > 0
            ? "border-emerald-300 bg-emerald-100 text-emerald-900"
            : "border-amber-300 bg-amber-100 text-amber-950"}>
            {details.deposit}
          </Badge>
          <strong className="text-sm tabular-nums text-stone-950">{details.balance}</strong>
        </div>
        <div className="mt-1 text-xs text-stone-700">{details.fulfillment}</div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {details.items.map((item, index) => (
          <Badge key={`${item}-${index}`} variant="outline" className="bg-stone-50 text-stone-900">{item}</Badge>
        ))}
        {promoSummary && <Badge variant="outline" className={`h-auto max-w-full whitespace-normal ${promoStyle}`}>{promoSummary}</Badge>}
      </div>
      <div className="mt-auto space-y-2">
        <div className="text-[11px] text-stone-600">{details.encodedBy}</div>
        <div className="flex flex-wrap gap-2">
          {canConfirm && (
            <Button type="button" disabled={isConfirming} onClick={onConfirm} className="flex-1 bg-emerald-700 text-white hover:bg-emerald-800">
              ✓ Confirm Order
            </Button>
          )}
          <Button type="button" variant="outline" className="flex-1" onClick={onView}>View / Edit</Button>
        </div>
      </div>
    </article>
  );
}
