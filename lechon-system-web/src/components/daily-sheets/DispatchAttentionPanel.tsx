import { useState } from "react";
import { ChevronDown, Pencil } from "lucide-react";
import { PersonalFbBadge } from "@/components/PersonalFbBadge";
import { WalkInBadge } from "@/components/WalkInBadge";
import { Button } from "@/components/ui/button";
import OrderDetailsModal from "@/components/ui/orders/OrderDetailsModal";
import type { DailySheetAttentionDraft } from "@/hooks/useSchedules";
import { getHeavyweightSize } from "@/utils/heavyweightSizes";
import { DispatchSizeBadge } from "./DispatchSizeBadge";

const reasonLabels: Record<string, string> = {
  "Time TBD": "⏳ Time TBD",
  "No Location": "📍 No Location",
  "No DP": "🚨 No DP",
  "Incomplete Draft": "⚠️ Incomplete Draft",
};

const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

export function DispatchAttentionPanel({ drafts, dateLabel, canEditOrders = true }: {
  drafts: DailySheetAttentionDraft[];
  dateLabel: string;
  canEditOrders?: boolean;
}) {
  const [expanded, setExpanded] = useState(true);
  const [editOrderId, setEditOrderId] = useState<number | null>(null);

  return (
    <section className="mt-4 rounded-xl border border-amber-300 bg-amber-50/60 print:hidden">
      <h2>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="dispatch-attention-drafts"
          onClick={() => setExpanded((current) => !current)}
          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-bold text-amber-950"
        >
          <span>⚠️ Incomplete Drafts &amp; Needs Attention ({dateLabel}) ({drafts.length})</span>
          <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
        </button>
      </h2>
      <div id="dispatch-attention-drafts" hidden={!expanded} className="overflow-x-auto">
        <table className="w-full border-t border-amber-200 bg-white text-left text-xs text-stone-800">
          <thead className="bg-amber-100 text-[10px] uppercase tracking-wide text-amber-950">
            <tr>
              <th scope="col" className="px-3 py-2">Order #</th>
              <th scope="col" className="px-3 py-2">Customer</th>
              <th scope="col" className="px-3 py-2">Items / Sizes</th>
              <th scope="col" className="px-3 py-2">Missing Info</th>
              <th scope="col" className="px-3 py-2 text-right">Est. Total</th>
              {canEditOrders && <th scope="col" className="px-3 py-2">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200">
            {drafts.map((draft) => (
              <tr key={draft.orderId}>
                <th scope="row" className="whitespace-nowrap px-3 py-2 font-mono font-bold">#{draft.orderReference}</th>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                    <span>{draft.customerName}</span>
                    <WalkInBadge source={draft.source} customerName={draft.customerName} facebookName={draft.facebookName} />
                    <PersonalFbBadge source={draft.source} />
                  </div>
                  {draft.facebookName && draft.facebookName.toLowerCase() !== draft.customerName.toLowerCase() && (
                    <div className="text-stone-600">{draft.facebookName}</div>
                  )}
                  {draft.contactNumber && <div className="text-stone-600">{draft.contactNumber}</div>}
                </td>
                <td className="px-3 py-2">
                  {draft.items?.length ? (
                    <div className="flex flex-wrap items-center gap-1">
                      {draft.items.map(({ name, quantity }) => getHeavyweightSize(name) ? (
                        <DispatchSizeBadge key={name} name={name} quantity={quantity} />
                      ) : (
                        <span key={name} className="rounded bg-stone-100 px-1.5 py-0.5">{quantity}× {name}</span>
                      ))}
                    </div>
                  ) : draft.itemsSummary || "—"}
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    {draft.missingReasons.map((reason) => (
                      <span key={reason} className="whitespace-nowrap rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-950">
                        {reasonLabels[reason] ?? reason}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{peso.format(draft.estimatedTotal)}</td>
                {canEditOrders && <td className="px-3 py-2">
                  <Button type="button" size="sm" variant="outline" className="h-8 whitespace-nowrap text-xs" onClick={() => setEditOrderId(draft.orderId)}>
                    <Pencil className="h-3 w-3" /> Edit / Complete
                  </Button>
                </td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEditOrders && editOrderId !== null && (
        <OrderDetailsModal orderId={editOrderId} isOpen initiallyEditing onClose={() => setEditOrderId(null)} />
      )}
    </section>
  );
}
