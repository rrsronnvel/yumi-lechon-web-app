import type { CSSProperties, ReactNode } from "react";
import { Pencil } from "lucide-react";
import type { RoastingScheduleItem } from "@/hooks/useSchedules";
import { formatPromoBadge, parsePromoCustomization, parsePromoSplits, PROMO_FREEBIE_ITEMS, sanitizeFreebiesSummary } from "@/utils/freebiesHelper";
import { formatDispatchLocation } from "@/utils/fulfillmentAddress";
import { sanitizeMojibake } from "@/utils/sanitizeDisplayText";
import { dispatchEditableCellClass } from "./dispatchTableFormatting";

export function DispatchKitchenTable({ clean, priorityLabel = "Priority", children }: {
  clean: boolean;
  priorityLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className={`w-full overflow-x-auto rounded-md border-2 border-black ${clean ? "no-scrollbar" : ""} print:overflow-visible bg-white shadow-xs`}>
      <table className={`w-full table-fixed border-collapse text-left text-xs ${clean ? "min-w-[960px]" : "min-w-[1100px]"}`}>
        <colgroup>
          <col className="w-[8%] min-w-[115px]" />{/* 1. No. */}
          <col className="w-[5.5%] min-w-[96px]" />{/* 2. Tahi */}
          <col className="w-[5.5%] min-w-[96px]" />{/* 3. Salang */}
          <col className={clean ? "w-[6.5%] min-w-[82px]" : "w-[6%] min-w-[68px]"} />{/* 4. Priority */}
          <col className="w-[9.5%] min-w-[96px]" />{/* 5. Size and head badge */}
          <col className="w-[4.5%]" />{/* 6. Weight */}
          <col className="w-[10%] min-w-[104px]" />{/* 7. Departure / Pickup */}
          <col className="w-[9%]" />{/* 8. Customer Name */}
          <col className="w-[10%]" />{/* 9. Remarks */}
          <col className="w-[8.5%]" />{/* 10. Location */}
          <col className="w-[4%]" />{/* 11. Add-ons */}
          <col className="w-[5.5%] min-w-[96px]" />{/* 12. Delivery Time */}
          <col className="w-[14%] min-w-[123px]" />{/* 13. Rider Name */}
        </colgroup>

        {/* High-Contrast Bold Table Header */}
        <thead data-export-thead="true" className="bg-black text-white print:table-header-group">
          <tr className="border-b-2 border-black">
            <th className="px-2 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700 min-w-[115px] whitespace-nowrap font-mono font-bold">No.</th>
            <th className="min-w-[96px] whitespace-nowrap px-3 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700 bg-red-950 text-red-300">Tahi</th>
            <th className="min-w-[96px] whitespace-nowrap px-3 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Salang</th>
            <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">{priorityLabel}</th>
            <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700 whitespace-nowrap">Size</th>
            <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Weight</th>
            <th scope="col" className="min-w-[104px] whitespace-normal px-1.5 py-2.5 text-center font-black uppercase leading-tight text-[11px] border-r border-slate-700 bg-amber-950 text-amber-300">Departure /<br />Pickup</th>
            <th className="px-1.5 py-2.5 text-left font-black uppercase text-[11px] border-r border-slate-700">Customer</th>
            <th className="px-1.5 py-2.5 text-left font-black uppercase text-[11px] border-r border-slate-700">Remarks</th>
            <th className="px-1.5 py-2.5 text-left font-black uppercase text-[11px] border-r border-slate-700">Location</th>
            <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Add-ons</th>
            <th className="min-w-[96px] whitespace-nowrap px-3 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Delivery</th>
            <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px]">Rider</th>
          </tr>
        </thead>
        {children}
      </table>
    </div>
  );
}

export function DispatchRemarksCell({ item, isClean, style, onEdit }: {
  item: RoastingScheduleItem;
  isClean: boolean;
  style?: CSSProperties;
  onEdit?: () => void;
}) {
  const freebiesSummary = sanitizeFreebiesSummary(item.freebiesSummary);
  const promoCustomization = parsePromoCustomization(item.freebiesConfigJson);
  const promoSplits = parsePromoSplits(item.freebiesConfigJson);
  const isDiscountPromo =
    item.promoPackageCode === "DEC_OPT3_LESS_2K" ||
    item.promoPackageCode === "REGULAR_LESS_2K" ||
    (promoSplits.length > 0 && promoSplits.every((r) => r.discountAmount > 0)) ||
    (Boolean(item.promoPackageCode) &&
      promoSplits.length === 0 &&
      /sarsa\s*only|no\s*whole\s*lechon\s*freebies/i.test(freebiesSummary || ""));
  const promoBadge = formatPromoBadge(
    item.promoPackageCode,
    item.promoPackageLabel,
    promoCustomization.customized,
    isDiscountPromo ? 2000 : 0,
  );
  const sanitizedRemarks = sanitizeMojibake(item.remarks);
  return (
    <td
      style={style}
      onClick={onEdit}
      className={`px-1.5 py-2 text-slate-800 border-r border-slate-300 text-[10.5px] sm:text-[11px] font-medium leading-tight break-words ${onEdit ? dispatchEditableCellClass : ""}`}
      title={[promoBadge, freebiesSummary && freebiesSummary !== promoBadge ? freebiesSummary : null, sanitizedRemarks].filter(Boolean).join(" • ") || undefined}
    >
      <div className="flex items-start justify-between gap-1">
        <div className="space-y-1">
          {promoBadge && (
            <span
              className={`inline-flex rounded-full border px-1.5 py-0.5 text-[9px] font-bold ${
                isDiscountPromo
                  ? "bg-rose-100 text-rose-800 border-rose-300"
                  : promoSplits.length > 0
                    ? "bg-amber-100 text-amber-950 border-amber-300"
                    : "bg-emerald-100 text-emerald-800 border-emerald-300"
              }`}
            >
              {promoBadge}
            </span>
          )}
          {promoSplits.length > 0 && (
            <span className="flex flex-wrap gap-1">
              {promoSplits.map((split, idx) => (
                <span
                  key={`${split.promoPackageCode}-${idx}`}
                  className={`inline-flex rounded border px-1 py-0.5 text-[8.5px] font-bold ${
                    isClean
                      ? split.discountAmount > 0
                        ? "border-black bg-rose-50 text-black"
                        : "border-black bg-emerald-50 text-black"
                      : split.discountAmount > 0
                        ? "border-rose-300 bg-rose-50 text-rose-900"
                        : "border-emerald-300 bg-emerald-50 text-emerald-900"
                  }`}
                >
                  {split.pigCount}× {split.promoPackageLabel || split.promoPackageCode}
                  {split.rawInnards ? " • 🥩 Raw" : ""}
                </span>
              ))}
            </span>
          )}
          {promoCustomization.customized && promoSplits.length === 0 && (
            <span className="flex flex-wrap gap-0.5">
              {PROMO_FREEBIE_ITEMS.filter((name) => (promoCustomization.counts[name] ?? 0) > 0).map((name) => (
                <span key={name} className="inline-flex rounded border border-violet-200 bg-violet-50 px-1 py-0.5 text-[8px] font-semibold text-violet-900">
                  {promoCustomization.counts[name]}x {name}
                </span>
              ))}
            </span>
          )}
          {freebiesSummary && freebiesSummary !== promoBadge && (
            <span
              className={`inline-flex rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${
                freebiesSummary.includes("🚫 No")
                  ? "bg-rose-100 text-rose-800 border-rose-300"
                  : freebiesSummary.includes("Raw Innards") ||
                      freebiesSummary.includes(":")
                    ? "bg-amber-100 text-amber-900 border-amber-300"
                    : "bg-emerald-100 text-emerald-800 border-emerald-300"
              }`}
            >
              {freebiesSummary}
            </span>
          )}
          {(sanitizedRemarks || (!freebiesSummary && !promoBadge && promoSplits.length === 0 && !promoCustomization.customized)) && (
            <span className="block break-words">{sanitizedRemarks || "-"}</span>
          )}
        </div>
        {onEdit && (
          <button type="button" aria-label={`Edit remarks for ${item.orderReference || item.customerName || item.id}`}
            className="mt-0.5 shrink-0 rounded-sm text-amber-600 opacity-40 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2">
            <Pencil aria-hidden="true" className="size-2.5" />
          </button>
        )}
      </div>
    </td>
  );
}

export function DispatchLocationCell({ item, isStorePickup, style }: {
  item: RoastingScheduleItem;
  isStorePickup: boolean;
  style?: CSSProperties;
}) {
  const locationDisplay = formatDispatchLocation(item.location, isStorePickup, "Store Counter");
  return (
    <td
      style={style}
      className="px-1.5 py-2 text-slate-800 border-r border-slate-300 text-[10.5px] sm:text-[11px] font-medium leading-tight break-words"
      title={locationDisplay.isMissing ? "Missing delivery address" : locationDisplay.text}
    >
      <div className={locationDisplay.isMissing ? "italic text-amber-800 font-semibold" : undefined}>
        {locationDisplay.text}
      </div>
      {item.landmark && (
        <div className="text-[9.5px] text-amber-800 font-semibold mt-0.5">
          🧭 {item.landmark}
        </div>
      )}
    </td>
  );
}

export function DispatchFulfillmentBadge({ isStorePickup }: { isStorePickup: boolean }) {
  return isStorePickup ? (
    <span className="bg-amber-50 text-amber-900 border border-amber-300 px-1.5 py-0.5 rounded text-[10.5px] font-bold whitespace-nowrap inline-flex items-center justify-center leading-none">
      🏪 Store Pickup
    </span>
  ) : (
    <span className="bg-orange-50 text-orange-800 border border-orange-300 px-1.5 py-0.5 rounded text-[10.5px] font-bold whitespace-nowrap inline-flex items-center justify-center leading-none">
      📦 Lalamove
    </span>
  );
}
