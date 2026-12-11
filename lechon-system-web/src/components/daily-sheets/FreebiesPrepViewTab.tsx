import { useState } from "react";
import { toast } from "sonner";
import {
  Soup,
  UtensilsCrossed,
  Trash2,
  PlusCircle,
} from "lucide-react";
import { sanitizeMojibake } from "@/utils/sanitizeDisplayText";
import { WalkInBadge } from "@/components/WalkInBadge";
import {
  useFreebiesPrep,
  useDeletePrepRequestMutation,
  FreebiePrepRosterRowDto,
  PackItemPillDto,
} from "@/hooks/useFreebiesPrep";
import { Button } from "@/components/ui/button";
import { formatPromoBadge, parsePromoSplits } from "@/utils/freebiesHelper";
import { resolveCleanPrepGridCols } from "@/utils/dispatchExportPagination";

export interface FreebiesPrepViewTabProps {
  mode?: "edit" | "clean";
  selectedDate?: string;
  canEdit?: boolean;
  onAddStorePaluto?: () => void;
  /** Controls which sections render (used by multi-page PNG export). */
  sectionMode?: "both" | "totals-only" | "roster-only";
  /** Enlarges Section 1 cards when rendered as a dedicated Page 1 Totals Board. */
  totalsBoardMode?: "default" | "dedicated-page";
  /** Inclusive 0-based start index into the flat roster table entries. */
  rowStart?: number | null;
  /** Exclusive 0-based end index into the flat roster table entries. */
  rowEnd?: number | null;
  /** Whether to render the table footer (only true on final page when paginated). */
  showFooter?: boolean;
}

interface ShiftCountSummary {
  morningCount: number;
  afternoonCount: number;
}

interface PrepCategoryCard {
  key: string;
  title: string;
  total: number;
  unit: string;
  counts: ShiftCountSummary;
  line1: string;
  line2: string;
  warningLine?: string | null;
  isRawInnards?: boolean;
  editContainerClass: string;
  editTitleClass: string;
  editTotalClass: string;
  editUnitClass: string;
  editBodyClass: string;
  editSubClass: string;
}

type FreebiesTableEntry =
  | { kind: "row"; row: FreebiePrepRosterRowDto; groupKey?: string }
  | { kind: "tbd-divider"; groupKey: string };

function ShiftBreakdown({
  counts,
  clean,
  dedicatedPage,
}: {
  counts: ShiftCountSummary;
  clean: boolean;
  dedicatedPage: boolean;
}) {
  const pillSizeClass = dedicatedPage
    ? "px-3 py-2 text-sm"
    : clean
    ? "px-2 py-1.5 text-xs"
    : "px-1.5 py-1 text-[8px]";
  const valueSizeClass = dedicatedPage
    ? "text-2xl"
    : clean
    ? "text-base"
    : "text-[10px]";

  return (
    <div
      className={dedicatedPage ? "mt-3 grid grid-cols-1 gap-2" : "mt-2 grid grid-cols-1 gap-1.5"}
      aria-label="Morning and afternoon prep split"
    >
      <span
        className={`inline-flex min-w-0 items-center justify-between gap-2 rounded font-black leading-tight ${pillSizeClass} ${
          clean
            ? "border-2 border-black bg-amber-100 text-black"
            : "border border-amber-400 bg-amber-200 text-amber-950"
        }`}
      >
        <span>☀️ AM (≤12:30 PM):</span>
        <span className={`font-mono font-black ${valueSizeClass}`}>{counts.morningCount ?? 0}</span>
      </span>
      <span
        className={`inline-flex min-w-0 items-center justify-between gap-2 rounded font-black leading-tight ${pillSizeClass} ${
          clean
            ? "border-2 border-black bg-sky-100 text-black"
            : "border border-indigo-400 bg-sky-200 text-indigo-950"
        }`}
      >
        <span>🌤️ PM (12:31 PM+):</span>
        <span className={`font-mono font-black ${valueSizeClass}`}>{counts.afternoonCount ?? 0}</span>
      </span>
    </div>
  );
}

export function FreebiesPrepViewTab({
  mode = "edit",
  selectedDate,
  onAddStorePaluto,
  sectionMode = "both",
  totalsBoardMode = "default",
  rowStart,
  rowEnd,
  showFooter = true,
}: FreebiesPrepViewTabProps) {
  const { data, isLoading, isError } = useFreebiesPrep(selectedDate);
  const deleteMutation = useDeletePrepRequestMutation();
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const isClean = mode === "clean";
  const isDedicatedTotalsPage = isClean && totalsBoardMode === "dedicated-page";
  const showTotalsSection = sectionMode !== "roster-only";
  const showRosterSection = sectionMode !== "totals-only";

  if (isLoading) {
    return (
      <div className="p-8 text-center text-stone-500 font-medium">
        Loading freebies & kitchen prep roster…
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="p-8 text-center text-red-500 font-medium">
        Failed to load freebies & prep schedule.
      </div>
    );
  }

  const { summary, roster = [] } = data;

  const isDecember = selectedDate
    ? Number(selectedDate.slice(0, 10).split("-")[1]) === 12
    : false;

  const showDecemberCards =
    isDecember ||
    (summary.friedChicken?.total ?? 0) > 0 ||
    (summary.shanghai?.total ?? 0) > 0 ||
    (summary.bopis?.total ?? 0) > 0;

  const baseCards: PrepCategoryCard[] = [
    {
      key: "sarsa",
      title: "Sarsa (Sauce)",
      total: summary.sarsa.total,
      unit: "bottles",
      counts: summary.sarsa,
      line1: `${summary.sarsa.wholeFreebies} Whole + ${summary.sarsa.bellyFreebies} Belly`,
      line2: `+${summary.sarsa.paidAddOns} Add-on +${summary.sarsa.paluto} Paluto`,
      warningLine:
        summary.sarsa.noFreebiesSarsaGuaranteed > 0
          ? `(${summary.sarsa.noFreebiesSarsaGuaranteed} Guaranteed for Less ₱2k)`
          : null,
      editContainerClass: "border border-amber-300 bg-amber-50/70 shadow-xs",
      editTitleClass: "text-amber-900",
      editTotalClass: "text-amber-950",
      editUnitClass: "text-amber-800",
      editBodyClass: "text-amber-900",
      editSubClass: "text-amber-800",
    },
    {
      key: "pancit",
      title: "Pancit (Bilao)",
      total: summary.pancit.total,
      unit: "bilaos",
      counts: summary.pancit,
      line1: `${summary.pancit.freebies} Freebies`,
      line2: `+${summary.pancit.paidAddOns} Add-on +${summary.pancit.paluto} Paluto`,
      editContainerClass: "border border-orange-300 bg-orange-50/70 shadow-xs",
      editTitleClass: "text-orange-900",
      editTotalClass: "text-orange-950",
      editUnitClass: "text-orange-800",
      editBodyClass: "text-orange-900",
      editSubClass: "text-orange-800",
    },
    {
      key: "palabok",
      title: "Palabok (Bilao)",
      total: summary.palabok.total,
      unit: "bilaos",
      counts: summary.palabok,
      line1: `${summary.palabok.freebies} Freebies`,
      line2: `+${summary.palabok.paidAddOns} Add-on +${summary.palabok.paluto} Paluto`,
      editContainerClass: "border border-yellow-400 bg-yellow-50/70 shadow-xs",
      editTitleClass: "text-yellow-900",
      editTotalClass: "text-yellow-950",
      editUnitClass: "text-yellow-800",
      editBodyClass: "text-yellow-900",
      editSubClass: "text-yellow-800",
    },
    {
      key: "spaghetti",
      title: "Spaghetti",
      total: summary.spaghetti.total,
      unit: "bilaos",
      counts: summary.spaghetti,
      line1: `${summary.spaghetti.freebies} Freebies`,
      line2: `+${summary.spaghetti.paidAddOns} Add-on +${summary.spaghetti.paluto} Paluto`,
      editContainerClass: "border border-rose-300 bg-rose-50/70 shadow-xs",
      editTitleClass: "text-rose-900",
      editTotalClass: "text-rose-950",
      editUnitClass: "text-rose-800",
      editBodyClass: "text-rose-900",
      editSubClass: "text-rose-800",
    },
    {
      key: "dinuguan",
      title: "Dinuguan (Cooked)",
      total: summary.dinuguan.total,
      unit: "tubs",
      counts: summary.dinuguan,
      line1: `${summary.dinuguan.freebies} Freebies`,
      line2: `+${summary.dinuguan.paidAddOns} Add-on +${summary.dinuguan.paluto} Paluto`,
      warningLine:
        summary.dinuguan.excludedRawInnardsOrders > 0
          ? `⚠️ ${summary.dinuguan.excludedRawInnardsOrders} pig(s) excluded (Raw requested)`
          : null,
      editContainerClass: "border border-stone-300 bg-stone-100/90 shadow-xs",
      editTitleClass: "text-stone-800",
      editTotalClass: "text-stone-900",
      editUnitClass: "text-stone-700",
      editBodyClass: "text-stone-800",
      editSubClass: "text-stone-700",
    },
    {
      key: "puto",
      title: "Puto (Steamed)",
      total: summary.puto.total,
      unit: "packs",
      counts: summary.puto,
      line1: `${summary.puto.freebies} Freebies`,
      line2: `+${summary.puto.paidAddOns} Add-on +${summary.puto.paluto} Paluto`,
      editContainerClass: "border border-sky-300 bg-sky-50/70 shadow-xs",
      editTitleClass: "text-sky-900",
      editTotalClass: "text-sky-950",
      editUnitClass: "text-sky-800",
      editBodyClass: "text-sky-900",
      editSubClass: "text-sky-800",
    },
    {
      key: "coke15L",
      title: "1.5L Coke",
      total: summary.coke15L.total,
      unit: "bottles",
      counts: summary.coke15L,
      line1: `${summary.coke15L.freebies} Free + ${summary.coke15L.bellySwaps} Belly Swaps`,
      line2: `+${summary.coke15L.paidAddOns} Add-on +${summary.coke15L.paluto} Paluto`,
      editContainerClass: "border border-red-300 bg-red-50/70 shadow-xs",
      editTitleClass: "text-red-900",
      editTotalClass: "text-red-950",
      editUnitClass: "text-red-800",
      editBodyClass: "text-red-900",
      editSubClass: "text-red-800",
    },
    {
      key: "rawInnardsHilaw",
      title: "🥩 Raw Innards (Hilaw)",
      total: summary.rawInnardsHilaw.total,
      unit: "bags",
      counts: summary.rawInnardsHilaw,
      line1: "DO NOT COOK AS DINUGUAN",
      line2: `${summary.rawInnardsHilaw.bags} Walang Dinuguan`,
      isRawInnards: true,
      editContainerClass: "border-2 border-purple-400 bg-purple-50/80 shadow-xs",
      editTitleClass: "text-purple-950",
      editTotalClass: "text-purple-950",
      editUnitClass: "text-purple-900",
      editBodyClass: "text-purple-950",
      editSubClass: "text-purple-800",
    },
  ];

  const decemberCards: PrepCategoryCard[] = showDecemberCards
    ? [
        {
          key: "friedChicken",
          title: "🍗 Fried Chicken",
          total: summary.friedChicken?.total ?? 0,
          unit: "bilaos",
          counts: summary.friedChicken ?? { morningCount: 0, afternoonCount: 0 },
          line1: `${summary.friedChicken?.freebies ?? 0} Freebies`,
          line2: `+${summary.friedChicken?.paidAddOns ?? 0} Add-on +${summary.friedChicken?.paluto ?? 0} Paluto`,
          editContainerClass: "border border-amber-400 bg-amber-50/70 shadow-xs",
          editTitleClass: "text-amber-950",
          editTotalClass: "text-amber-950",
          editUnitClass: "text-amber-800",
          editBodyClass: "text-amber-900",
          editSubClass: "text-amber-800",
        },
        {
          key: "shanghai",
          title: "🥟 Shanghai",
          total: summary.shanghai?.total ?? 0,
          unit: "packs",
          counts: summary.shanghai ?? { morningCount: 0, afternoonCount: 0 },
          line1: `${summary.shanghai?.freebies ?? 0} Freebies`,
          line2: `+${summary.shanghai?.paidAddOns ?? 0} Add-on +${summary.shanghai?.paluto ?? 0} Paluto`,
          editContainerClass: "border border-teal-300 bg-teal-50/70 shadow-xs",
          editTitleClass: "text-teal-950",
          editTotalClass: "text-teal-950",
          editUnitClass: "text-teal-800",
          editBodyClass: "text-teal-900",
          editSubClass: "text-teal-800",
        },
        {
          key: "bopis",
          title: "🍲 Bopis",
          total: summary.bopis?.total ?? 0,
          unit: "tubs",
          counts: summary.bopis ?? { morningCount: 0, afternoonCount: 0 },
          line1: `${summary.bopis?.freebies ?? 0} Freebies`,
          line2: `+${summary.bopis?.paidAddOns ?? 0} Add-on +${summary.bopis?.paluto ?? 0} Paluto`,
          editContainerClass: "border border-orange-300 bg-orange-50/70 shadow-xs",
          editTitleClass: "text-orange-950",
          editTotalClass: "text-orange-950",
          editUnitClass: "text-orange-800",
          editBodyClass: "text-orange-900",
          editSubClass: "text-orange-800",
        },
      ]
    : [];

  const allCards = [...baseCards, ...decemberCards];
  const nonZeroCards = allCards.filter((card) => card.total > 0);
  // In Clean View / PNG export, hide 0-count category cards unless EVERY category is 0.
  const displayedCards = isClean && nonZeroCards.length > 0 ? nonZeroCards : allCards;
  const cleanGridCols = resolveCleanPrepGridCols(displayedCards.length);

  const handleDeletePaluto = async (id: number) => {
    if (isClean || deleteMutation.isPending) return;
    const confirmed = window.confirm(
      "Are you sure you want to delete this Store Paluto / Kitchen Prep request?"
    );
    if (!confirmed) return;

    setDeletingId(id);
    try {
      await deleteMutation.mutateAsync(id);
      toast.success("Store Paluto request deleted.");
    } catch (err) {
      toast.error("Failed to delete Store Paluto request.", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  // Split into confirmed and time-TBD rows, then build flat entry list for clean pagination
  const scheduledRows = roster.filter((r) => !r.isTimeTbd);
  const timeTbdRows = roster.filter((r) => !!r.isTimeTbd);

  const allTableEntries: FreebiesTableEntry[] = [
    ...scheduledRows.map((row): FreebiesTableEntry => ({ kind: "row", row })),
    ...(timeTbdRows.length > 0
      ? [
          { kind: "tbd-divider" as const, groupKey: "tbd-header" },
          ...timeTbdRows.map(
            (row, idx): FreebiesTableEntry => ({
              kind: "row",
              row,
              groupKey: idx === 0 ? "tbd-header" : undefined,
            }),
          ),
        ]
      : []),
  ];

  const visibleEntries =
    rowStart != null && rowEnd != null
      ? allTableEntries.slice(rowStart, rowEnd)
      : allTableEntries;
  const rowIndexOffset = rowStart ?? 0;

  // Helper for pill rendering (enlarged high-contrast pills in Clean View for older staff)
  const renderPill = (pill: PackItemPillDto, idx: number) => {
    if (pill.badgeType === "NoFreebies" || pill.label.includes("NO FREEBIES")) {
      return (
        <span
          key={idx}
          className={
            isClean
              ? "inline-flex items-center rounded px-2 py-1 border-2 border-black bg-rose-50 text-xs font-black text-black uppercase leading-tight"
              : "inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-900 shadow-xs"
          }
        >
          {pill.label}
        </span>
      );
    }

    if (
      pill.badgeType === "Special" &&
      (pill.label.includes("Raw Innards") || pill.label.includes("Hilaw"))
    ) {
      return (
        <span
          key={idx}
          className={
            isClean
              ? "inline-flex items-center rounded px-2 py-1 border-2 border-black bg-purple-100 text-xs font-black text-black leading-tight"
              : "inline-flex items-center gap-1 rounded border border-purple-400 bg-purple-100 px-2 py-0.5 text-xs font-bold text-purple-950 shadow-xs"
          }
        >
          {pill.label}
        </span>
      );
    }

    if (pill.badgeType === "Special" && pill.label.includes("Bilao Swapped")) {
      return (
        <span
          key={idx}
          className={
            isClean
              ? "inline-flex items-center rounded px-2 py-1 border-2 border-black bg-amber-50 text-xs font-black text-black leading-tight"
              : "inline-flex items-center gap-1 rounded border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold text-red-950"
          }
        >
          {pill.label}
        </span>
      );
    }

    if (pill.badgeType === "PaidAddOn") {
      return (
        <span
          key={idx}
          className={
            isClean
              ? "inline-flex items-center rounded px-2 py-1 border-2 border-black bg-emerald-50 text-xs font-black text-black leading-tight"
              : "inline-flex items-center gap-1 rounded border border-emerald-400 bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-950"
          }
        >
          {pill.label}
        </span>
      );
    }

    if (pill.badgeType === "Paluto") {
      return (
        <span
          key={idx}
          className={
            isClean
              ? "inline-flex items-center rounded px-2 py-1 border-2 border-black bg-indigo-50 text-xs font-black text-black leading-tight"
              : "inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-900"
          }
        >
          {pill.label}
        </span>
      );
    }

    // Standard Freebie
    return (
      <span
        key={idx}
        className={
          isClean
            ? "inline-flex items-center rounded px-2 py-1 border border-slate-700 bg-white text-xs font-extrabold text-black leading-tight"
            : "inline-flex items-center gap-1 rounded border border-stone-300 bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-900"
        }
      >
        {pill.label}
      </span>
    );
  };

  const renderRosterRow = (
    row: FreebiePrepRosterRowDto,
    globalRowIndex: number,
    groupKey?: string,
  ) => {
    const isPaluto = row.isPrepRequest;
    const sanitizedRemarks = sanitizeMojibake(row.remarks);
    const promoSplits = parsePromoSplits(row.freebiesConfigJson);
    const isDiscountPromo =
      row.isNoFreebies ||
      row.promoPackageCode === "DEC_OPT3_LESS_2K" ||
      row.promoPackageCode === "REGULAR_LESS_2K" ||
      (promoSplits.length > 0 && promoSplits.every((r) => r.discountAmount > 0));
    const promoBadge = formatPromoBadge(
      row.promoPackageCode,
      row.promoPackageLabel,
      row.isPromoCustomized,
      isDiscountPromo ? 2000 : 0,
    );

    return (
      <tr
        key={row.id}
        data-export-row-index={globalRowIndex}
        data-export-group-key={groupKey}
        className={`${
          isPaluto
            ? isClean
              ? "bg-slate-50 border-l-4 border-l-black"
              : "bg-indigo-50/40 hover:bg-indigo-50/70 border-l-4 border-l-indigo-500"
            : row.isTimeTbd
            ? "bg-amber-50/40 border-l-4 border-l-amber-400"
            : "even:bg-slate-50 odd:bg-white hover:bg-amber-50/30"
        } text-slate-900`}
      >
        {/* 1. TIME NEEDED */}
        <td
          className={`whitespace-nowrap border-r border-slate-300 text-center font-mono font-black ${
            isClean ? "min-w-[100px] px-2.5 py-2.5 text-sm" : "min-w-[96px] px-3 py-2.5 text-xs"
          }`}
        >
          {row.isTimeTbd ? (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[10.5px]">
              ⏳ TIME TBD
            </span>
          ) : (
            <span className={isPaluto ? "text-indigo-950 font-black" : "text-slate-900 font-black"}>
              {row.timeNeededDisplay}
            </span>
          )}
        </td>

        {/* 2. ORDER / RECIPIENT */}
        <td className={`border-r border-slate-300 ${isClean ? "px-2.5 py-2.5 text-sm" : "px-2.5 py-2 text-xs"}`}>
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono font-black text-slate-900">
                {row.orderRef}
              </span>
              <WalkInBadge
                source={row.fulfillmentType}
                customerName={row.customerName ?? row.recipient}
                facebookName={row.facebookName}
                clean={isClean}
              />
              {promoBadge && (
                <span
                  className={
                    isClean
                      ? isDiscountPromo
                        ? "inline-flex items-center px-1.5 py-0.5 border border-black bg-rose-50 text-[11px] font-black text-black"
                        : promoSplits.length > 0
                          ? "inline-flex items-center px-1.5 py-0.5 border border-black bg-amber-100 text-[11px] font-black text-black"
                          : "inline-flex items-center px-1.5 py-0.5 border border-black bg-emerald-100 text-[11px] font-black text-black"
                      : isDiscountPromo
                        ? "inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[11px] font-bold text-rose-900 shadow-xs"
                        : promoSplits.length > 0
                          ? "inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-950 shadow-xs"
                          : "inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-emerald-900 shadow-xs"
                  }
                >
                  {promoBadge}
                </span>
              )}
              {promoSplits.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-0.5">
                  {promoSplits.map((split, idx) => (
                    <span
                      key={`${split.promoPackageCode}-${idx}`}
                      className={
                        isClean
                          ? split.discountAmount > 0
                            ? "inline-flex items-center px-1.5 py-0.5 border border-black bg-rose-50 text-[10px] font-black text-black"
                            : "inline-flex items-center px-1.5 py-0.5 border border-black bg-emerald-50 text-[10px] font-black text-black"
                          : split.discountAmount > 0
                            ? "inline-flex items-center rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-900"
                            : "inline-flex items-center rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900"
                      }
                    >
                      {split.pigCount}× {split.promoPackageLabel || split.promoPackageCode}
                      {split.rawInnards ? " • 🥩 Raw" : ""}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <span
              className={
                isClean
                  ? "font-bold text-black leading-snug break-words"
                  : "font-semibold text-stone-800 line-clamp-1"
              }
            >
              {row.recipient}
            </span>
          </div>
        </td>

        {/* 3. TYPE / ITEM */}
        <td className={`border-r border-slate-300 ${isClean ? "px-2 py-2.5 text-sm" : "px-2 py-2 text-xs"}`}>
          {isPaluto ? (
            <span
              className={
                isClean
                  ? "inline-block font-black text-black text-xs uppercase"
                  : row.category === "Staff Meryenda"
                  ? "inline-block bg-purple-100 text-purple-900 border border-purple-300 font-bold px-2 py-0.5 rounded text-xs leading-none"
                  : row.category === "Owner / Family"
                  ? "inline-block bg-amber-100 text-amber-950 border border-amber-400 font-bold px-2 py-0.5 rounded text-xs leading-none"
                  : row.category === "VIP Gift"
                  ? "inline-block bg-emerald-100 text-emerald-950 border border-emerald-400 font-bold px-2 py-0.5 rounded text-xs leading-none"
                  : "inline-block bg-blue-100 text-blue-950 border border-blue-400 font-bold px-2 py-0.5 rounded text-xs leading-none"
              }
            >
              {row.typeItem}
            </span>
          ) : (
            <span className={isClean ? "font-black text-black text-sm" : "font-bold text-slate-800 text-xs"}>
              {row.typeItem}
            </span>
          )}
        </td>

        {/* 4. FULFILLMENT / ROUTE */}
        <td className={`border-r border-slate-300 ${isClean ? "px-2 py-2.5 text-xs" : "px-2 py-2 text-xs"}`}>
          {isPaluto ? (
            <span className="bg-stone-100 text-stone-900 border border-stone-300 px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center leading-none">
              🏠 Internal Kitchen
            </span>
          ) : row.fulfillmentType === "Pickup" ? (
            <span className="bg-amber-50 text-amber-900 border border-amber-300 px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center leading-none">
              🏪 Store Pickup
            </span>
          ) : row.fulfillmentType === "Lalamove" ? (
            <span className="bg-orange-50 text-orange-800 border border-orange-300 px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center leading-none">
              📦 Lalamove
            </span>
          ) : (
            <span
              className={
                row.riderName && row.riderName !== "Unassigned"
                  ? isClean
                    ? "text-black font-black text-xs"
                    : "text-blue-700 font-bold"
                  : "text-slate-500 italic font-medium"
              }
            >
              {row.routeDisplay || `🛵 ${row.riderName || "Unassigned"}`}
            </span>
          )}
        </td>

        {/* 5. FREEBIES & SIDES TO PACK (CHECKLIST) */}
        <td className={`border-r border-slate-300 ${isClean ? "px-2.5 py-2.5 text-sm" : "px-2.5 py-2 text-xs"}`}>
          <div className="flex flex-wrap items-center gap-1.5">
            {row.checklistPills && row.checklistPills.length > 0 ? (
              row.checklistPills.map(renderPill)
            ) : (
              <span className="text-slate-500 italic text-xs">No sides to pack</span>
            )}
          </div>
        </td>

        {/* 6. REMARKS / SPECIAL REQUESTS */}
        <td className={isClean ? "px-2.5 py-2.5 text-xs" : "px-2 py-2 text-xs"}>
          <div className="flex items-center justify-between gap-1">
            <span className={isClean ? "text-black font-semibold leading-snug break-words" : "text-slate-700 font-medium"}>
              {sanitizedRemarks || "-"}
            </span>
            {isPaluto && !isClean && (
              <button
                type="button"
                onClick={() => handleDeletePaluto(row.prepRequestId!)}
                disabled={deletingId === row.prepRequestId}
                title="Delete Store Paluto Request"
                className="shrink-0 rounded p-1 text-stone-400 hover:bg-rose-100 hover:text-rose-600 transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-4 w-full">
      {/* SECTION 1: MORNING AGGREGATE PREP BOARD */}
      {showTotalsSection && (
        <div data-export-preamble="true">
          {!isClean ? (
            <div className="mb-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-stone-200 pb-2">
              <div>
                <h2 className="text-sm sm:text-base font-black uppercase tracking-tight text-stone-900 flex items-center gap-1.5">
                  <Soup className="h-4 w-4 text-amber-600" /> Morning Aggregate Prep Board
                </h2>
                <p className="text-[11px] font-medium text-stone-500">
                  Grand totals across customer freebies, paid add-ons, and store paluto kitchen requests.
                </p>
              </div>
              {onAddStorePaluto && (
                <Button
                  type="button"
                  size="sm"
                  onClick={onAddStorePaluto}
                  className="h-8 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-xs"
                >
                  <PlusCircle className="mr-1 h-3.5 w-3.5" /> + Add Store Paluto / Extra Prep
                </Button>
              )}
            </div>
          ) : (
            <div className={isDedicatedTotalsPage ? "mb-4" : "mb-2.5"}>
              <h2
                className={`font-black uppercase tracking-wider text-black border-b-2 border-black pb-1.5 ${
                  isDedicatedTotalsPage ? "text-lg" : "text-sm"
                }`}
              >
                SECTION 1 — MORNING AGGREGATE PREP BOARD (GRAND TOTALS)
              </h2>
            </div>
          )}

          {/* Summary Cards (Clean View hides 0-count cards unless all are 0, wraps into a large 2-row grid) */}
          <div
            data-totals-board-grid="true"
            className={
              isClean
                ? isDedicatedTotalsPage
                  ? "grid gap-4"
                  : "grid gap-3"
                : showDecemberCards
                ? "grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-4 2xl:grid-cols-11"
                : "grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-4 2xl:grid-cols-8"
            }
            style={
              isClean
                ? { gridTemplateColumns: `repeat(${cleanGridCols}, minmax(0, 1fr))` }
                : undefined
            }
          >
            {displayedCards.map((card) => (
              <div
                key={card.key}
                data-prep-card={card.key}
                className={`rounded-md flex flex-col justify-between ${
                  isDedicatedTotalsPage
                    ? `p-5 border-[3px] border-black ${card.isRawInnards ? "bg-purple-50" : "bg-white"} text-black`
                    : isClean
                    ? `p-3.5 border-2 border-black ${card.isRawInnards ? "bg-purple-50" : "bg-white"} text-black`
                    : `p-2.5 ${card.editContainerClass}`
                }`}
              >
                <div>
                  <span
                    className={`block font-black uppercase tracking-wide ${
                      isDedicatedTotalsPage
                        ? "text-lg text-black"
                        : isClean
                        ? "text-sm text-black"
                        : `text-[10px] font-extrabold ${card.editTitleClass}`
                    }`}
                  >
                    {card.title}
                  </span>
                  <div className={isDedicatedTotalsPage ? "mt-2 flex items-baseline gap-2" : "mt-1 flex items-baseline gap-1.5"}>
                    <span
                      className={`font-black font-mono leading-none ${
                        isDedicatedTotalsPage
                          ? "text-6xl text-black"
                          : isClean
                          ? "text-4xl text-black"
                          : `text-2xl sm:text-3xl ${card.editTotalClass}`
                      }`}
                    >
                      {card.total}
                    </span>
                    <span
                      className={`font-bold ${
                        isDedicatedTotalsPage
                          ? "text-lg text-slate-800"
                          : isClean
                          ? "text-xs text-slate-800"
                          : `text-[10px] ${card.editUnitClass}`
                      }`}
                    >
                      {card.unit}
                    </span>
                  </div>
                  <ShiftBreakdown
                    counts={card.counts}
                    clean={isClean}
                    dedicatedPage={isDedicatedTotalsPage}
                  />
                </div>
                <div
                  className={`leading-snug ${
                    isDedicatedTotalsPage
                      ? "mt-3.5 text-sm text-black"
                      : isClean
                      ? "mt-2.5 text-xs text-slate-900"
                      : `mt-2 text-[10px] ${card.editBodyClass}`
                  }`}
                >
                  <div className={card.isRawInnards ? "font-black uppercase" : "font-bold"}>
                    {card.line1}
                  </div>
                  <div className={isClean ? "font-semibold text-slate-800" : `font-semibold ${card.editSubClass}`}>
                    {card.line2}
                  </div>
                  {card.warningLine && (
                    <div
                      className={
                        isDedicatedTotalsPage
                          ? "mt-1 text-xs font-black text-purple-900"
                          : isClean
                          ? "mt-0.5 text-[11px] font-bold text-purple-900"
                          : "text-[9px] font-bold text-amber-800 mt-0.5"
                      }
                    >
                      {card.warningLine}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SECTION 2: CHRONOLOGICAL KITCHEN PACKING & PREP ROSTER */}
      {showRosterSection && (
        <div>
          {!isClean ? (
            <div className="mb-2 border-b border-stone-200 pb-1.5 pt-2">
              <h2 className="text-sm sm:text-base font-black uppercase tracking-tight text-stone-900 flex items-center gap-1.5">
                <UtensilsCrossed className="h-4 w-4 text-emerald-600" /> Chronological Kitchen Packing & Prep Roster
              </h2>
              <p className="text-[11px] font-medium text-stone-500">
                Checklist of freebies, bilao swaps, paid add-ons, and store paluto sorted by time needed.
              </p>
            </div>
          ) : (
            <div data-export-section-header="true" className={showTotalsSection ? "mb-2 mt-4" : "mb-2"}>
              <h2 className="text-sm font-black uppercase tracking-wider text-black border-b-2 border-black pb-1">
                SECTION 2 — CHRONOLOGICAL KITCHEN PACKING & PREP ROSTER
              </h2>
            </div>
          )}

          {/* 100% Zero-Scroll Table Container */}
          <div
            className={`w-full overflow-x-auto rounded-md border-2 border-black ${
              isClean ? "no-scrollbar" : ""
            } print:overflow-visible bg-white shadow-xs`}
          >
            <table
              className={`w-full table-fixed border-collapse text-left text-xs ${
                isClean ? "w-full" : "min-w-[1050px] xl:min-w-full"
              }`}
            >
              {/* Proportional Column Allocation (Total = 100%) */}
              <colgroup>
                {isClean ? (
                  <>
                    <col className="w-[9%]" />
                    <col className="w-[17%]" />
                    <col className="w-[11%]" />
                    <col className="w-[12%]" />
                    <col className="w-[37%]" />
                    <col className="w-[14%]" />
                  </>
                ) : (
                  <>
                    <col className="w-[10%] min-w-[96px]" />
                    <col className="w-[18%] min-w-[160px]" />
                    <col className="w-[13%] min-w-[110px]" />
                    <col className="w-[14%] min-w-[120px]" />
                    <col className="w-[30%] min-w-[260px]" />
                    <col className="w-[15%] min-w-[130px]" />
                  </>
                )}
              </colgroup>

              {/* High-Contrast Bold Table Header */}
              <thead data-export-thead="true" className="bg-black text-white">
                <tr className="border-b-2 border-black">
                  <th className={`whitespace-nowrap px-2.5 py-2.5 text-center font-black uppercase border-r border-slate-700 ${isClean ? "text-xs" : "min-w-[96px] text-[11px]"}`}>
                    TIME NEEDED
                  </th>
                  <th className={`px-2.5 py-2.5 text-left font-black uppercase border-r border-slate-700 ${isClean ? "text-xs" : "text-[11px]"}`}>
                    ORDER / RECIPIENT
                  </th>
                  <th className={`px-2.5 py-2.5 text-left font-black uppercase border-r border-slate-700 ${isClean ? "text-xs" : "text-[11px]"}`}>
                    TYPE / ITEM
                  </th>
                  <th className={`px-2.5 py-2.5 text-left font-black uppercase border-r border-slate-700 ${isClean ? "text-xs" : "text-[11px]"}`}>
                    FULFILLMENT / ROUTE
                  </th>
                  <th className={`px-2.5 py-2.5 text-left font-black uppercase border-r border-slate-700 bg-amber-950 text-amber-300 ${isClean ? "text-xs" : "text-[11px]"}`}>
                    FREEBIES & SIDES TO PACK (CHECKLIST)
                  </th>
                  <th className={`px-2.5 py-2.5 text-left font-black uppercase ${isClean ? "text-xs" : "text-[11px]"}`}>
                    REMARKS / SPECIAL REQUESTS
                  </th>
                </tr>
              </thead>

              {/* Table Body */}
              <tbody className="divide-y divide-slate-300 bg-white">
                {allTableEntries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400 italic">
                      No orders or store paluto items scheduled for this date.
                    </td>
                  </tr>
                ) : (
                  visibleEntries.map((entry, localIdx) => {
                    const globalRowIndex = rowIndexOffset + localIdx;
                    if (entry.kind === "tbd-divider") {
                      return (
                        <tr
                          key="tbd-divider"
                          data-export-row-index={globalRowIndex}
                          data-export-group-key={entry.groupKey}
                          className="bg-amber-100/90 border-y-2 border-amber-400"
                        >
                          <td
                            colSpan={6}
                            className="px-3 py-2 text-center text-amber-950 font-black text-xs uppercase tracking-wider"
                          >
                            ⚠️ AWAITING CUSTOMER SERVING TIME — DO NOT PACK UNTIL CONFIRMED
                          </td>
                        </tr>
                      );
                    }
                    return renderRosterRow(entry.row, globalRowIndex, entry.groupKey);
                  })
                )}
              </tbody>

              {/* Clean High-Contrast Footer Summary */}
              {showFooter && (
                <tfoot data-export-tfoot="true" className="bg-slate-100 border-t-2 border-black font-semibold text-slate-900 text-xs">
                  <tr>
                    <td
                      colSpan={2}
                      className="px-3 py-2.5 text-left font-black uppercase tracking-wider border-r border-slate-300"
                    >
                      Total Deliveries & Preps: {roster.length}
                    </td>
                    <td
                      colSpan={3}
                      className="px-3 py-2.5 text-left font-bold border-r border-slate-300"
                    >
                      Orders:{" "}
                      <span className="font-black text-slate-900">
                        {roster.filter((r) => !r.isPrepRequest).length}
                      </span>
                      <span className="mx-2 text-slate-400">|</span>
                      Store Paluto:{" "}
                      <span className="font-black text-indigo-900">
                        {roster.filter((r) => r.isPrepRequest).length}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-black uppercase text-slate-700">
                      YUMI LECHON KITCHEN PREP
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default FreebiesPrepViewTab;
