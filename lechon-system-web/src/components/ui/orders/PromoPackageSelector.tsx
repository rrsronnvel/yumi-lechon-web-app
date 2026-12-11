import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePromosForDate, type PromoPackage } from "@/hooks/usePromos";
import { getPhilippineDateString } from "@/utils/dateNormalizer";
import {
  buildSplitRowCounts,
  computeRawInnardsCookedQuota,
  createPromoPackageCounts,
  formatPromoIncludedItems,
  getPromoDateKind,
  getPromoSlotsUsed,
  normalizePromoCounts,
  parsePromoIncludedItems,
  PEAK_PROMO_DATES_LABEL,
  PROMO_FREEBIE_ITEMS,
  type PromoSplitRow,
} from "@/utils/freebiesHelper";

interface PromoPackageSelectorProps {
  targetDeliveryTime?: string | null;
  wholePigCount: number;
  value?: string | null;
  savedLabel?: string | null;
  autoSelectDefault?: boolean;
  scaleCustomizationOnQuantityChange?: boolean;
  onChange: (promo: PromoPackage) => void;
  onResolved?: (promo: PromoPackage | null) => void;
  onPromosLoaded?: (promos: PromoPackage[], loadedDate: string) => void;
  promoCustomized?: boolean;
  promoCounts?: Record<string, number>;
  rawInnards?: boolean;
  onRawInnardsChange?: (rawInnards: boolean) => void;
  onCustomizationChange?: (
    customized: boolean,
    counts: Record<string, number>,
  ) => void;
  isSplitMode?: boolean;
  splitRows?: PromoSplitRow[];
  onSplitModeChange?: (splitMode: boolean, initialRows: PromoSplitRow[]) => void;
  onSplitRowsChange?: (rows: PromoSplitRow[]) => void;
}

const EMPTY_PROMOS: PromoPackage[] = [];
const EMPTY_COUNTS: Record<string, number> = {};
const EMPTY_SPLIT_ROWS: PromoSplitRow[] = [];

function buildRowFromPackage(
  promo: PromoPackage,
  pigCount: number,
  rawInnards = false,
): PromoSplitRow {
  const isDiscount = promo.discountAmount > 0;
  const effectiveRaw = isDiscount ? false : rawInnards;
  return {
    promoPackageCode: promo.code,
    promoPackageLabel: promo.name,
    group: promo.groupName,
    pigCount,
    discountAmount: promo.discountAmount,
    rawInnards: effectiveRaw,
    isCustomized: false,
    counts: buildSplitRowCounts(promo, pigCount, effectiveRaw),
  };
}

export default function PromoPackageSelector({
  targetDeliveryTime,
  wholePigCount,
  value,
  savedLabel,
  autoSelectDefault = true,
  scaleCustomizationOnQuantityChange = true,
  onChange,
  onResolved,
  onPromosLoaded,
  promoCustomized = false,
  promoCounts = EMPTY_COUNTS,
  rawInnards = false,
  onRawInnardsChange,
  onCustomizationChange,
  isSplitMode = false,
  splitRows = EMPTY_SPLIT_ROWS,
  onSplitModeChange,
  onSplitRowsChange,
}: PromoPackageSelectorProps) {
  const [isCustomizerExpanded, setIsCustomizerExpanded] = useState(false);
  const [expandedSplitIndex, setExpandedSplitIndex] = useState<number | null>(null);
  const previousQtyRef = useRef(wholePigCount);
  const previousCodeRef = useRef<string | null>(null);
  const previousPromosRef = useRef<{ promos: PromoPackage[]; date: string } | null>(null);
  const previousResolvedRef = useRef<PromoPackage | null | undefined>(undefined);
  const date = targetDeliveryTime?.slice(0, 10) || getPhilippineDateString();
  const dateKind = getPromoDateKind(date);
  const { data: rawPromos, isLoading } = usePromosForDate(date);
  const promos = rawPromos ?? EMPTY_PROMOS;
  const selected = promos.find((promo) => promo.code === value) ?? null;
  const selectedItems = parsePromoIncludedItems(selected?.includedItemsJson);
  const hasDateRangeCampaign = promos.some((promo) => promo.seasonScope === "DateRange");

  const grouped = useMemo(() => {
    const map = new Map<string, PromoPackage[]>();
    promos.forEach((promo) => {
      const list = map.get(promo.groupName) ?? [];
      list.push(promo);
      map.set(promo.groupName, list);
    });
    return Array.from(map.entries());
  }, [promos]);

  useEffect(() => {
    if (isLoading || rawPromos === undefined) return;
    if (
      previousPromosRef.current?.promos === promos &&
      previousPromosRef.current?.date === date
    ) {
      return;
    }
    previousPromosRef.current = { promos, date };
    onPromosLoaded?.(promos, date);
  }, [date, isLoading, onPromosLoaded, promos, rawPromos]);

  useEffect(() => {
    if (isSplitMode || !autoSelectDefault || wholePigCount <= 0 || value || selected || promos.length === 0) return;
    onChange(promos[0]);
  }, [autoSelectDefault, isSplitMode, onChange, promos, selected, value, wholePigCount]);

  useEffect(() => {
    if (previousResolvedRef.current === selected) return;
    previousResolvedRef.current = selected;
    onResolved?.(selected);
  }, [onResolved, selected]);

  useEffect(() => {
    if (isSplitMode && wholePigCount > 0 && wholePigCount < 2) {
      onSplitModeChange?.(false, []);
    }
  }, [isSplitMode, onSplitModeChange, wholePigCount]);

  useEffect(() => {
    if (isSplitMode) {
      previousQtyRef.current = wholePigCount;
      return;
    }
    if (previousCodeRef.current !== selected?.code) {
      previousCodeRef.current = selected?.code ?? null;
      previousQtyRef.current = wholePigCount;
      setIsCustomizerExpanded(false);
      return;
    }
    const previousQty = previousQtyRef.current;
    previousQtyRef.current = wholePigCount;
    if (!scaleCustomizationOnQuantityChange || !promoCustomized || !selected || previousQty <= 0 || previousQty === wholePigCount) return;
    const scaled = Object.fromEntries(
      PROMO_FREEBIE_ITEMS.map((item) => [
        item,
        rawInnards && item === "Dinuguan"
          ? 0
          : Math.max(0, Math.round(((promoCounts[item] ?? 0) / previousQty) * wholePigCount)),
      ]),
    );
    onCustomizationChange?.(true, scaled);
  }, [isSplitMode, onCustomizationChange, promoCounts, promoCustomized, rawInnards, scaleCustomizationOnQuantityChange, selected, wholePigCount]);

  if (wholePigCount <= 0) return null;

  const isArchivedSavedCode = Boolean(
    !isLoading &&
    value &&
    value !== "MIXED_SPLIT" &&
    !selected,
  );

  const singlePackageSlotCount = getPromoSlotsUsed(selectedItems);
  const singlePackageDinuguanPerPig = selectedItems.Dinuguan ?? 0;
  const singleEffectiveQuota = computeRawInnardsCookedQuota(
    singlePackageSlotCount,
    wholePigCount,
    rawInnards,
    singlePackageDinuguanPerPig,
  );
  const singleDefaultCounts = selected
    ? (() => {
        const base = createPromoPackageCounts(selectedItems, wholePigCount);
        if (rawInnards) base.Dinuguan = 0;
        return base;
      })()
    : normalizePromoCounts();
  const singleActiveCounts = promoCustomized ? normalizePromoCounts(promoCounts) : singleDefaultCounts;
  const singleUsedSlots = getPromoSlotsUsed(singleActiveCounts);

  const assignedSplitPigs = splitRows.reduce((sum, row) => sum + Math.max(0, row.pigCount), 0);
  const remainingSplitPigs = Math.max(0, wholePigCount - assignedSplitPigs);

  const handleToggleSplitMode = (nextSplit: boolean) => {
    if (nextSplit === isSplitMode) return;
    if (nextSplit) {
      const freebiePromo = selected && selected.discountAmount <= 0
        ? selected
        : promos.find((p) => p.discountAmount <= 0) ?? promos[0];
      const discountPromo = promos.find((p) => p.discountAmount > 0) ?? freebiePromo;
      if (!freebiePromo || !discountPromo) return;
      const row1 = buildRowFromPackage(freebiePromo, 1, rawInnards && freebiePromo.discountAmount <= 0);
      const row2 = buildRowFromPackage(discountPromo, Math.max(1, wholePigCount - 1), false);
      setExpandedSplitIndex(null);
      onSplitModeChange?.(true, [row1, row2]);
    } else {
      setExpandedSplitIndex(null);
      onSplitModeChange?.(false, []);
    }
  };

  const updateSplitRow = (index: number, updater: (row: PromoSplitRow) => PromoSplitRow) => {
    const next = splitRows.map((row, idx) => (idx === index ? updater(row) : row));
    onSplitRowsChange?.(next);
  };

  const handleAddSplitRow = () => {
    if (remainingSplitPigs <= 0 || promos.length === 0) return;
    const usedCodes = new Set(splitRows.map((r) => r.promoPackageCode));
    const candidate =
      promos.find((p) => p.discountAmount > 0 && !usedCodes.has(p.code)) ??
      promos.find((p) => !usedCodes.has(p.code)) ??
      promos[0];
    if (!candidate) return;
    onSplitRowsChange?.([...splitRows, buildRowFromPackage(candidate, remainingSplitPigs, false)]);
  };

  const handleRemoveSplitRow = (index: number) => {
    if (splitRows.length <= 1) return;
    setExpandedSplitIndex((current) => (current === index ? null : current !== null && current > index ? current - 1 : current));
    onSplitRowsChange?.(splitRows.filter((_, idx) => idx !== index));
  };

  const headerTitle =
    dateKind === "decemberPeak"
      ? `🎄 Peak Holiday Freebies (${PEAK_PROMO_DATES_LABEL})`
      : hasDateRangeCampaign
        ? "🎁 Campaign Whole Lechon Promo"
        : dateKind === "decemberRegular"
          ? "🎄 Selected December Promo"
          : "🎁 Whole Lechon Promo";

  const containerStyle =
    dateKind === "decemberPeak"
      ? "border-amber-400 bg-amber-100/70"
      : "border-emerald-300 bg-emerald-50/70";

  return (
    <div className={`rounded-xl border p-3 space-y-2.5 ${containerStyle}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-black text-stone-950">{headerTitle}</p>
          <p className="mt-0.5 text-[10px] text-stone-600">
            {isSplitMode
              ? `Assign packages across ${wholePigCount} Whole Lechons independently.`
              : `Package quantities are multiplied by ${wholePigCount} Whole Lechon${wholePigCount === 1 ? "" : "s"}.`}
          </p>
        </div>
        {wholePigCount >= 2 && onSplitModeChange && (
          <div className="inline-flex rounded-lg border border-stone-300 bg-white p-0.5 shadow-2xs" role="group" aria-label="Whole Lechon promo allocation mode">
            <button
              type="button"
              aria-pressed={!isSplitMode}
              onClick={() => handleToggleSplitMode(false)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                !isSplitMode ? "bg-emerald-600 text-white shadow-2xs" : "text-stone-700 hover:bg-stone-100"
              }`}
            >
              Same Promo for All
            </button>
            <button
              type="button"
              aria-pressed={isSplitMode}
              onClick={() => handleToggleSplitMode(true)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                isSplitMode ? "bg-amber-600 text-white shadow-2xs" : "text-stone-700 hover:bg-stone-100"
              }`}
            >
              Split Promo Per Pig
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 rounded-lg border bg-white p-2 text-xs text-stone-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading promo packages…
        </div>
      ) : isSplitMode ? (
        <div className="space-y-2.5">
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-bold ${
              assignedSplitPigs === wholePigCount
                ? "border-emerald-400 bg-emerald-100/80 text-emerald-950"
                : "border-amber-400 bg-amber-100 text-amber-950"
            }`}
          >
            <span>
              {assignedSplitPigs} / {wholePigCount} pigs assigned {assignedSplitPigs === wholePigCount ? "✅" : `(must equal ${wholePigCount})`}
            </span>
            {remainingSplitPigs > 0 && (
              <Button type="button" size="sm" variant="outline" onClick={handleAddSplitRow} className="h-7 border-amber-500 bg-white px-2 text-[11px] font-bold text-amber-950 hover:bg-amber-50">
                <Plus className="mr-1 h-3 w-3" /> Add Split
              </Button>
            )}
          </div>

          {splitRows.map((row, index) => {
            const rowPromo = promos.find((p) => p.code === row.promoPackageCode) ?? null;
            const rowIncluded = parsePromoIncludedItems(rowPromo?.includedItemsJson);
            const rowSlotCount = rowPromo ? getPromoSlotsUsed(rowIncluded) : getPromoSlotsUsed(row.counts);
            const rowDinuguanPerPig = rowPromo ? (rowIncluded.Dinuguan ?? 0) : (row.counts.Dinuguan > 0 ? 1 : 0);
            const rowEffectiveQuota = computeRawInnardsCookedQuota(
              rowSlotCount,
              row.pigCount,
              row.rawInnards,
              rowDinuguanPerPig,
            );
            const rowUsedSlots = getPromoSlotsUsed(row.counts);
            const isRowQuotaMismatch = row.discountAmount <= 0 && row.isCustomized && rowUsedSlots !== rowEffectiveQuota;
            const isRowExpanded = expandedSplitIndex === index;
            const maxForThisRow = Math.max(1, row.pigCount + remainingSplitPigs);
            const isArchivedRowCode = Boolean(row.promoPackageCode && !rowPromo);

            return (
              <div key={`${row.promoPackageCode}-${index}`} className="space-y-2 rounded-lg border border-stone-300 bg-white p-2.5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wide text-stone-600">
                    Split #{index + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5">
                      <button
                        type="button"
                        aria-label={`Decrease pigs for split ${index + 1}`}
                        disabled={row.pigCount <= 1}
                        onClick={() => {
                          const nextPigCount = Math.max(1, row.pigCount - 1);
                          updateSplitRow(index, (current) => ({
                            ...current,
                            pigCount: nextPigCount,
                            counts: current.isCustomized
                              ? Object.fromEntries(
                                  PROMO_FREEBIE_ITEMS.map((item) => [
                                    item,
                                    current.rawInnards && item === "Dinuguan"
                                      ? 0
                                      : Math.max(0, Math.round(((current.counts[item] ?? 0) / current.pigCount) * nextPigCount)),
                                  ]),
                                )
                              : buildSplitRowCounts(rowPromo, nextPigCount, current.rawInnards, current.counts, false),
                          }));
                        }}
                        className="h-6 w-6 rounded bg-stone-200 text-xs font-bold disabled:opacity-40"
                      >
                        −
                      </button>
                      <span className="min-w-[3.2rem] text-center font-mono text-xs font-bold text-stone-900">
                        {row.pigCount} pig{row.pigCount === 1 ? "" : "s"}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase pigs for split ${index + 1}`}
                        disabled={row.pigCount >= maxForThisRow}
                        onClick={() => {
                          const nextPigCount = Math.min(maxForThisRow, row.pigCount + 1);
                          updateSplitRow(index, (current) => ({
                            ...current,
                            pigCount: nextPigCount,
                            counts: current.isCustomized
                              ? Object.fromEntries(
                                  PROMO_FREEBIE_ITEMS.map((item) => [
                                    item,
                                    current.rawInnards && item === "Dinuguan"
                                      ? 0
                                      : Math.max(0, Math.round(((current.counts[item] ?? 0) / current.pigCount) * nextPigCount)),
                                  ]),
                                )
                              : buildSplitRowCounts(rowPromo, nextPigCount, current.rawInnards, current.counts, false),
                          }));
                        }}
                        className="h-6 w-6 rounded bg-stone-900 text-xs font-bold text-white disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                    {splitRows.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove split row ${index + 1}`}
                        onClick={() => handleRemoveSplitRow(index)}
                        className="rounded p-1 text-rose-600 hover:bg-rose-50"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <select
                  aria-label={`Promo package for split ${index + 1}`}
                  className="h-9 w-full rounded-md border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-400"
                  value={row.promoPackageCode}
                  onChange={(event) => {
                    const nextPromo = promos.find((candidate) => candidate.code === event.target.value);
                    if (!nextPromo) return;
                    updateSplitRow(index, (current) => buildRowFromPackage(nextPromo, current.pigCount, nextPromo.discountAmount <= 0 ? current.rawInnards : false));
                  }}
                >
                  {isArchivedRowCode && (
                    <option value={row.promoPackageCode}>
                      {row.promoPackageLabel || row.promoPackageCode} (Saved / Archived)
                    </option>
                  )}
                  {grouped.map(([group, options]) => (
                    <optgroup key={group} label={group.toUpperCase()}>
                      {options.map((promo) => (
                        <option key={promo.code} value={promo.code}>
                          {promo.name}{promo.discountAmount > 0 ? ` (-₱${promo.discountAmount.toLocaleString()})` : ""}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>

                <div className="flex flex-wrap gap-1.5">
                  {formatPromoIncludedItems(row.counts).map((label) => (
                    <span key={label} className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                      {label}
                    </span>
                  ))}
                  {row.discountAmount > 0 && (
                    <span className="rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                      -₱{(row.discountAmount * row.pigCount).toLocaleString()} Discount ({row.pigCount}× ₱{row.discountAmount.toLocaleString()})
                    </span>
                  )}
                </div>

                {row.discountAmount <= 0 && (rowDinuguanPerPig > 0 || row.rawInnards || rowSlotCount > 1) && (
                  <div className="space-y-2 border-t border-stone-100 pt-2">
                    <div className="flex flex-wrap gap-2">
                      {(rowDinuguanPerPig > 0 || row.rawInnards) && (
                        <button
                          type="button"
                          aria-pressed={row.rawInnards}
                          onClick={() => {
                            const nextRaw = !row.rawInnards;
                            updateSplitRow(index, (current) => {
                              if (!current.isCustomized) {
                                return {
                                  ...current,
                                  rawInnards: nextRaw,
                                  counts: buildSplitRowCounts(rowPromo, current.pigCount, nextRaw, current.counts, false),
                                };
                              }
                              const nextCounts = normalizePromoCounts(current.counts);
                              if (nextRaw) {
                                nextCounts.Dinuguan = 0;
                              } else if (rowDinuguanPerPig > 0) {
                                const fullQuota = rowSlotCount * current.pigCount;
                                const usedWithoutDinuguan = getPromoSlotsUsed(nextCounts);
                                const restoreAmount = Math.min(
                                  rowDinuguanPerPig * current.pigCount,
                                  Math.max(0, fullQuota - usedWithoutDinuguan),
                                );
                                nextCounts.Dinuguan = (nextCounts.Dinuguan ?? 0) + restoreAmount;
                              }
                              return {
                                ...current,
                                rawInnards: nextRaw,
                                counts: nextCounts,
                              };
                            });
                          }}
                          className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
                            row.rawInnards
                              ? "border-amber-500 bg-amber-200 text-amber-950"
                              : "border-stone-300 bg-white text-stone-700"
                          }`}
                        >
                          🥩 Raw Innards (Walang Dinuguan)
                        </button>
                      )}
                      {rowSlotCount > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!row.isCustomized) {
                              updateSplitRow(index, (current) => ({
                                ...current,
                                isCustomized: true,
                                counts: buildSplitRowCounts(rowPromo, current.pigCount, current.rawInnards, current.counts, false),
                              }));
                            }
                            setExpandedSplitIndex((current) => (current === index ? null : index));
                          }}
                          className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
                            row.isCustomized
                              ? isRowQuotaMismatch
                                ? "border-amber-500 bg-amber-100 text-amber-950"
                                : "border-violet-500 bg-violet-100 text-violet-950"
                              : "border-stone-300 bg-white text-stone-700"
                          }`}
                        >
                          ⚙️ Customize / Swap ({rowUsedSlots}/{rowEffectiveQuota})
                        </button>
                      )}
                      {row.isCustomized && (
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedSplitIndex(null);
                            updateSplitRow(index, (current) => ({
                              ...current,
                              isCustomized: false,
                              counts: buildSplitRowCounts(rowPromo, current.pigCount, current.rawInnards, current.counts, false),
                            }));
                          }}
                          className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[10px] font-bold text-emerald-900"
                        >
                          ↺ Reset Standard
                        </button>
                      )}
                    </div>

                    {isRowQuotaMismatch && (
                      <p role="alert" className="text-[10px] font-bold text-amber-800">
                        Select {rowEffectiveQuota} cooked items for this split row ({rowUsedSlots}/{rowEffectiveQuota} selected).
                      </p>
                    )}

                    {row.isCustomized && isRowExpanded && (
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {PROMO_FREEBIE_ITEMS.map((item) => {
                          const isLocked = row.rawInnards && item === "Dinuguan";
                          const quantity = row.counts[item] ?? 0;
                          return (
                            <div
                              key={item}
                              className={`flex items-center justify-between rounded-lg border px-2 py-1.5 ${
                                isLocked ? "border-stone-200 bg-stone-100 opacity-60" : "border-violet-200 bg-white"
                              }`}
                            >
                              <span className="text-[11px] font-medium text-stone-800">{item}</span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isLocked || quantity <= 0}
                                  onClick={() =>
                                    updateSplitRow(index, (current) => ({
                                      ...current,
                                      isCustomized: true,
                                      counts: { ...current.counts, [item]: Math.max(0, quantity - 1) },
                                    }))
                                  }
                                  className="h-6 w-6 rounded bg-stone-200 text-xs font-bold disabled:opacity-40"
                                >
                                  −
                                </button>
                                <span className="w-5 text-center font-mono text-xs font-bold">{quantity}</span>
                                <button
                                  type="button"
                                  disabled={isLocked || rowUsedSlots >= rowEffectiveQuota}
                                  onClick={() =>
                                    updateSplitRow(index, (current) => ({
                                      ...current,
                                      isCustomized: true,
                                      counts: { ...current.counts, [item]: quantity + 1 },
                                    }))
                                  }
                                  className="h-6 w-6 rounded bg-violet-900 text-xs font-bold text-white disabled:opacity-40"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <>
          <select
            className="h-10 w-full rounded-md border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-400"
            value={selected?.code ?? (isArchivedSavedCode ? value ?? "" : "")}
            onChange={(event) => {
              const promo = promos.find((candidate) => candidate.code === event.target.value);
              if (promo) onChange(promo);
            }}
          >
            <option value="">Select a promo package…</option>
            {isArchivedSavedCode && value && (
              <option value={value}>
                {savedLabel || value} (Saved / Archived)
              </option>
            )}
            {grouped.map(([group, options]) => (
              <optgroup key={group} label={group.toUpperCase()}>
                {options.map((promo) => (
                  <option key={promo.code} value={promo.code}>
                    {promo.name}{promo.discountAmount > 0 ? ` (-₱${promo.discountAmount.toLocaleString()})` : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          {isArchivedSavedCode && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-950">
              Saved promo &quot;{savedLabel || value}&quot; is archived or outside this date&apos;s active campaign. Its allocation stays preserved unless you pick another package.
            </p>
          )}

          {selected && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {formatPromoIncludedItems(selectedItems).map((label) => (
                  <span key={label} className="rounded-full border border-emerald-300 bg-white px-2 py-1 text-[10px] font-semibold text-emerald-900">
                    {label}
                  </span>
                ))}
                {selected.discountAmount > 0 && (
                  <span className="rounded-full border border-rose-300 bg-white px-2 py-1 text-[10px] font-bold text-rose-800">
                    ₱{selected.discountAmount.toLocaleString()} Discount / Whole Lechon
                  </span>
                )}
              </div>

              {selected.discountAmount === 0 && (singlePackageSlotCount > 1 || singlePackageDinuguanPerPig > 0 || rawInnards) && (
                <div className="space-y-2 border-t border-stone-200 pt-2.5">
                  {(singlePackageDinuguanPerPig > 0 || rawInnards) && onRawInnardsChange && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        aria-pressed={rawInnards}
                        onClick={() => onRawInnardsChange(!rawInnards)}
                        className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
                          rawInnards
                            ? "border-amber-500 bg-amber-200 text-amber-950"
                            : "border-stone-300 bg-white text-stone-700"
                        }`}
                      >
                        🥩 Raw Innards (Walang Dinuguan)
                      </button>
                    </div>
                  )}

                  {singlePackageSlotCount > 1 && (
                    <>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsCustomizerExpanded(false);
                            onCustomizationChange?.(false, singleDefaultCounts);
                          }}
                          className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                            !promoCustomized
                              ? "border-emerald-500 bg-emerald-100 font-bold text-emerald-900"
                              : "border-stone-200 bg-white text-stone-700"
                          }`}
                        >
                          🎁 Standard Package Items
                          {!promoCustomized && <span className="ml-2 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] text-white">ACTIVE</span>}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!promoCustomized) {
                              onCustomizationChange?.(true, singleDefaultCounts);
                            }
                            setIsCustomizerExpanded((current) => !current || !promoCustomized);
                          }}
                          className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                            promoCustomized
                              ? "border-violet-500 bg-violet-100 font-bold text-violet-950"
                              : "border-stone-200 bg-white text-stone-700"
                          }`}
                        >
                          ⚙️ Customize / Swap ({singleUsedSlots}/{singleEffectiveQuota})
                        </button>
                      </div>

                      {promoCustomized && singleUsedSlots !== singleEffectiveQuota && (
                        <p role="alert" className="text-[10px] font-bold text-amber-800">
                          Select {singleEffectiveQuota} cooked items ({singleUsedSlots}/{singleEffectiveQuota} selected).
                        </p>
                      )}

                      {promoCustomized && isCustomizerExpanded && (
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {PROMO_FREEBIE_ITEMS.map((item) => {
                            const isLocked = rawInnards && item === "Dinuguan";
                            const quantity = promoCounts[item] ?? 0;
                            return (
                              <div
                                key={item}
                                className={`flex items-center justify-between rounded-lg border px-2 py-1.5 ${
                                  isLocked ? "border-stone-200 bg-stone-100 opacity-60" : "border-violet-200 bg-white"
                                }`}
                              >
                                <span className="text-[11px] font-medium text-stone-800">{item}</span>
                                <div className="flex items-center gap-2">
                                  <button type="button" disabled={isLocked || quantity <= 0} onClick={() => onCustomizationChange?.(true, { ...promoCounts, [item]: Math.max(0, quantity - 1) })} className="h-6 w-6 rounded bg-stone-200 text-xs font-bold disabled:opacity-40">−</button>
                                  <span className="w-5 text-center font-mono text-xs font-bold">{quantity}</span>
                                  <button type="button" disabled={isLocked || singleUsedSlots >= singleEffectiveQuota} onClick={() => onCustomizationChange?.(true, { ...promoCounts, [item]: quantity + 1 })} className="h-6 w-6 rounded bg-violet-900 text-xs font-bold text-white disabled:opacity-40">+</button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {promoCustomized && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-violet-900">
                          <span>Slots Used: {singleUsedSlots}/{singleEffectiveQuota}</span>
                          {PROMO_FREEBIE_ITEMS.filter((item) => (promoCounts[item] ?? 0) > 0).map((item) => (
                            <span key={item} className="rounded-full border border-violet-200 bg-white px-2 py-0.5">{promoCounts[item]}x {item}</span>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
