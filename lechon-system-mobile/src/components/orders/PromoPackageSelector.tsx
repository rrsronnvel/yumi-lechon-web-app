import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { parsePromoItems, PromoPackageDto } from '../../hooks/usePromos';
import {
  PROMO_KITCHEN_ITEMS,
  PromoSplitRow,
  createPromoPackageCounts,
  getEffectiveCookedQuota,
  getPackageDinuguanPerPig,
  getPackageSlotCount,
  getPromoDateKind,
  getPromoSlotsUsed,
  getSplitPromoDiscountTotal,
  normalizePromoKitchenCounts,
  normalizePromoSplitRow,
  PEAK_PROMO_DATES_LABEL,
  sumPromoSplitCounts,
  validatePromoSplits,
} from '../../utils/freebiesHelper';

interface PromoPackageSelectorProps {
  date: string;
  wholePigCount: number;
  promos: PromoPackageDto[];
  selectedCode: string | null;
  savedFallbackLabel?: string | null;
  isLoading?: boolean;
  rawInnards?: boolean;
  onSelect: (promo: PromoPackageDto) => void;
  onToggleRawInnards?: () => void;
  allowLegacyUnselected?: boolean;
  promoCounts?: Record<string, number>;
  promoCustomized?: boolean;
  onPromoCountsChange?: (counts: Record<string, number>) => void;
  // Multi-pig Split Promo Per Pig support
  isSplitMode?: boolean;
  splitRows?: PromoSplitRow[];
  onToggleSplitMode?: (nextSplit: boolean) => void;
  onSplitRowsChange?: (rows: PromoSplitRow[]) => void;
}

export default function PromoPackageSelector({
  date,
  wholePigCount,
  promos,
  selectedCode,
  savedFallbackLabel = null,
  isLoading = false,
  rawInnards = false,
  onSelect,
  onToggleRawInnards,
  allowLegacyUnselected = false,
  promoCounts,
  promoCustomized = false,
  onPromoCountsChange,
  isSplitMode = false,
  splitRows = [],
  onToggleSplitMode,
  onSplitRowsChange,
}: PromoPackageSelectorProps) {
  const [isCustomExpanded, setIsCustomExpanded] = useState(false);
  const [openRowPickerIdx, setOpenRowPickerIdx] = useState<number | null>(null);
  const [expandedSplitCustomIdx, setExpandedSplitCustomIdx] = useState<Record<number, boolean>>({});

  const dateKind = getPromoDateKind(date);
  const isPeak = dateKind === 'decemberPeak';
  const hasDateRangeCampaign = promos.some((p) => p.seasonScope === 'DateRange');
  const selectedPromo = promos.find((promo) => promo.code === selectedCode) ?? null;

  const isSavedOutOfScopeCode = Boolean(
    !isSplitMode &&
    selectedCode &&
    selectedCode !== 'MIXED_SPLIT' &&
    !selectedPromo &&
    !isLoading,
  );

  const promosByCode = useMemo(() => {
    const map: Record<string, PromoPackageDto> = {};
    for (const p of promos) {
      map[p.code] = p;
    }
    return map;
  }, [promos]);

  const groupedPromos = useMemo(() => {
    const groups = new Map<string, PromoPackageDto[]>();
    promos.forEach((promo) => {
      const group = groups.get(promo.groupName) ?? [];
      group.push(promo);
      groups.set(promo.groupName, group);
    });
    return Array.from(groups.entries());
  }, [promos]);

  const selectedItems = useMemo(() => parsePromoItems(selectedPromo), [selectedPromo]);
  const selectedDiscount = Number(selectedPromo?.discountAmount ?? 0) * wholePigCount;
  const packageSlotCount = useMemo(() => getPackageSlotCount(selectedItems), [selectedItems]);
  const packageDinuguanPerPig = useMemo(() => getPackageDinuguanPerPig(selectedItems), [selectedItems]);
  const defaultCounts = useMemo(
    () => createPromoPackageCounts(selectedItems, wholePigCount),
    [selectedItems, wholePigCount],
  );
  const effectiveDefaultCounts = useMemo(() => {
    if (!rawInnards) return defaultCounts;
    return { ...defaultCounts, Dinuguan: 0 };
  }, [defaultCounts, rawInnards]);
  const activeCounts = useMemo(
    () => normalizePromoKitchenCounts(promoCounts ?? effectiveDefaultCounts),
    [effectiveDefaultCounts, promoCounts],
  );
  const effectiveCookedQuota = getEffectiveCookedQuota(
    packageSlotCount,
    wholePigCount,
    rawInnards,
    packageDinuguanPerPig,
  );
  const usedCookedSlots = getPromoSlotsUsed(activeCounts);
  const canCustomize = Boolean(
    selectedPromo &&
    Number(selectedPromo.discountAmount) === 0 &&
    packageSlotCount > 1 &&
    onPromoCountsChange,
  );

  useEffect(() => {
    setIsCustomExpanded(Boolean(promoCustomized));
  }, [selectedCode, promoCustomized]);

  useEffect(() => {
    setOpenRowPickerIdx(null);
    setExpandedSplitCustomIdx({});
  }, [isSplitMode]);

  if (wholePigCount <= 0) return null;

  const updatePromoCount = (item: string, delta: number) => {
    if (!onPromoCountsChange || (rawInnards && item === 'Dinuguan')) return;
    const current = activeCounts[item] ?? 0;
    if (delta > 0 && usedCookedSlots >= effectiveCookedQuota) return;
    onPromoCountsChange({
      ...activeCounts,
      [item]: Math.max(0, current + delta),
    });
  };

  // Split Mode Mutators
  const splitValidation = validatePromoSplits(splitRows, wholePigCount, promosByCode);
  const assignedPigs = splitValidation.assignedPigs;
  const combinedSplitCounts = sumPromoSplitCounts(splitRows);
  const combinedSplitDiscount = getSplitPromoDiscountTotal(splitRows);

  const handleUpdateSplitRow = (idx: number, nextRow: PromoSplitRow) => {
    if (!onSplitRowsChange) return;
    const updated = splitRows.map((row, i) => (i === idx ? nextRow : row));
    onSplitRowsChange(updated);
  };

  const handleSelectRowPromo = (idx: number, promo: PromoPackageDto) => {
    const existing = splitRows[idx];
    if (!existing) return;
    const nextRow = normalizePromoSplitRow(
      {
        promoPackageCode: promo.code,
        promoPackageLabel: promo.name,
        group: promo.groupName,
        pigCount: existing.pigCount,
        discountAmount: Number(promo.discountAmount),
        rawInnards: Number(promo.discountAmount) > 0 ? false : existing.rawInnards,
        isCustomized: false,
      },
      promo,
    );
    handleUpdateSplitRow(idx, nextRow);
    setOpenRowPickerIdx(null);
    setExpandedSplitCustomIdx((prev) => ({ ...prev, [idx]: false }));
  };

  const handleStepRowPigCount = (idx: number, delta: number) => {
    const existing = splitRows[idx];
    if (!existing) return;
    const nextPigCount = existing.pigCount + delta;
    if (nextPigCount < 1) return;
    if (delta > 0 && assignedPigs >= wholePigCount) return;

    const pkg = promosByCode[existing.promoPackageCode] ?? null;
    if (existing.isCustomized && existing.pigCount > 0) {
      const scaled = Object.fromEntries(
        PROMO_KITCHEN_ITEMS.map((item) => [
          item,
          existing.rawInnards && item === 'Dinuguan'
            ? 0
            : Math.max(0, Math.round(((existing.counts[item] ?? 0) / existing.pigCount) * nextPigCount)),
        ]),
      );
      handleUpdateSplitRow(idx, {
        ...existing,
        pigCount: nextPigCount,
        counts: scaled,
      });
    } else {
      handleUpdateSplitRow(
        idx,
        normalizePromoSplitRow({ ...existing, pigCount: nextPigCount }, pkg),
      );
    }
  };

  const handleToggleRowRawInnards = (idx: number) => {
    const existing = splitRows[idx];
    if (!existing || existing.discountAmount > 0) return;
    const pkg = promosByCode[existing.promoPackageCode] ?? null;
    const nextRaw = !existing.rawInnards;
    if (existing.isCustomized) {
      const nextCounts = normalizePromoKitchenCounts(existing.counts);
      if (nextRaw) {
        nextCounts.Dinuguan = 0;
      } else if (pkg) {
        const pkgItems = parsePromoItems(pkg);
        const dinuguanPerPig = getPackageDinuguanPerPig(pkgItems);
        const fullQuota = getPackageSlotCount(pkgItems) * existing.pigCount;
        const usedWithoutDinuguan = getPromoSlotsUsed({ ...nextCounts, Dinuguan: 0 });
        const restoreQty = Math.min(
          dinuguanPerPig * existing.pigCount,
          Math.max(0, fullQuota - usedWithoutDinuguan),
        );
        nextCounts.Dinuguan = (nextCounts.Dinuguan ?? 0) + restoreQty;
      }
      handleUpdateSplitRow(idx, {
        ...existing,
        rawInnards: nextRaw,
        counts: nextCounts,
      });
    } else {
      handleUpdateSplitRow(
        idx,
        normalizePromoSplitRow({ ...existing, rawInnards: nextRaw }, pkg),
      );
    }
  };

  const handleStepRowCustomCount = (idx: number, item: string, delta: number, rowQuota: number) => {
    const existing = splitRows[idx];
    if (!existing || existing.discountAmount > 0) return;
    if (existing.rawInnards && item === 'Dinuguan') return;
    const normalized = normalizePromoKitchenCounts(existing.counts);
    const used = getPromoSlotsUsed(normalized);
    if (delta > 0 && used >= rowQuota) return;
    const nextCounts = {
      ...normalized,
      [item]: Math.max(0, (normalized[item] ?? 0) + delta),
    };
    handleUpdateSplitRow(idx, {
      ...existing,
      isCustomized: true,
      counts: nextCounts,
    });
  };

  const handleResetRowStandard = (idx: number) => {
    const existing = splitRows[idx];
    if (!existing) return;
    const pkg = promosByCode[existing.promoPackageCode] ?? null;
    handleUpdateSplitRow(
      idx,
      normalizePromoSplitRow({ ...existing, isCustomized: false }, pkg),
    );
    setExpandedSplitCustomIdx((prev) => ({ ...prev, [idx]: false }));
  };

  const handleAddSplitRow = () => {
    const remaining = wholePigCount - assignedPigs;
    if (!onSplitRowsChange || remaining <= 0 || promos.length === 0) return;
    const usedCodes = new Set(splitRows.map((r) => r.promoPackageCode));
    const candidate =
      promos.find((p) => Number(p.discountAmount) > 0 && !usedCodes.has(p.code)) ??
      promos.find((p) => !usedCodes.has(p.code)) ??
      promos[0];
    const newRow = normalizePromoSplitRow(
      {
        promoPackageCode: candidate.code,
        promoPackageLabel: candidate.name,
        group: candidate.groupName,
        pigCount: remaining,
        discountAmount: Number(candidate.discountAmount),
        rawInnards: false,
        isCustomized: false,
      },
      candidate,
    );
    onSplitRowsChange([...splitRows, newRow]);
  };

  const handleRemoveSplitRow = (idx: number) => {
    if (!onSplitRowsChange || splitRows.length <= 1) return;
    onSplitRowsChange(splitRows.filter((_, i) => i !== idx));
    setOpenRowPickerIdx(null);
    setExpandedSplitCustomIdx((current) =>
      Object.fromEntries(
        Object.entries(current)
          .map(([index, expanded]) => [Number(index), expanded] as const)
          .filter(([index]) => index !== idx)
          .map(([index, expanded]) => [index > idx ? index - 1 : index, expanded]),
      ),
    );
  };

  const headerTitle = isPeak
    ? `🎄 Peak Holiday Freebies (${PEAK_PROMO_DATES_LABEL})`
    : hasDateRangeCampaign
      ? '📅 Campaign Promo Packages'
      : dateKind === 'decemberRegular'
        ? '🎄 Selected December Promo'
        : !date.trim()
          ? '🎁 Whole Lechon Promo (Draft Default)'
          : '🎁 Whole Lechon Promo';

  const headerSubtitle = isPeak
    ? 'Choose Dinuguan or Bopis. Cash-discount options appear only when enabled by the Owner.'
    : hasDateRangeCampaign
      ? 'Date-range campaign packages active for this delivery date.'
      : dateKind === 'decemberRegular'
        ? "Choose Cristel's Option 1, Option 2, or Option 3 package."
        : 'Select Whole Lechon freebies or Cash Discount package.';

  return (
    <View style={[styles.container, isPeak && styles.peakContainer]}>
      <Text style={[styles.title, isPeak && styles.peakTitle]}>{headerTitle}</Text>
      <Text style={styles.subtitle}>{headerSubtitle}</Text>

      {wholePigCount >= 2 && onToggleSplitMode ? (
        <View style={styles.splitToggleRow}>
          <Pressable
            accessibilityRole="button"
            style={[styles.splitToggleButton, !isSplitMode && styles.splitToggleActive]}
            accessibilityState={{ selected: !isSplitMode }}
            onPress={() => { if (isSplitMode) onToggleSplitMode(false); }}
          >
            <Text style={[styles.splitToggleText, !isSplitMode && styles.splitToggleTextActive]}>
              Same Promo for All ({wholePigCount})
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={[styles.splitToggleButton, isSplitMode && styles.splitToggleSplitActive]}
            accessibilityState={{ selected: isSplitMode, disabled: isLoading || promos.length === 0 }}
            disabled={isLoading || promos.length === 0}
            onPress={() => { if (!isSplitMode) onToggleSplitMode(true); }}
          >
            <Text style={[styles.splitToggleText, isSplitMode && styles.splitToggleSplitTextActive]}>
              🔀 Split Promo Per Pig
            </Text>
          </Pressable>
        </View>
      ) : null}

      {isLoading ? (
        <ActivityIndicator color="#B45309" style={styles.loader} />
      ) : isSplitMode && wholePigCount >= 2 ? (
        <View style={styles.splitContainer}>
          <View
            style={[
              styles.allocationBanner,
              assignedPigs === wholePigCount
                ? styles.allocationBannerValid
                : styles.allocationBannerWarn,
            ]}
          >
            <Text
              style={[
                styles.allocationText,
                assignedPigs === wholePigCount
                  ? styles.allocationTextValid
                  : styles.allocationTextWarn,
              ]}
            >
              {assignedPigs === wholePigCount
                ? `✅ ${assignedPigs} / ${wholePigCount} pigs assigned`
                : `⚠️ ${assignedPigs} / ${wholePigCount} pigs assigned — adjust split counts to match ${wholePigCount}`}
            </Text>
          </View>

          {splitRows.map((row, idx) => {
            const pkg = promosByCode[row.promoPackageCode] ?? null;
            const rowDiscountPerPig = Number(pkg?.discountAmount ?? row.discountAmount ?? 0);
            const rowIncluded = pkg ? parsePromoItems(pkg) : row.counts;
            const rowNormalizedCounts = normalizePromoKitchenCounts(row.counts);
            const rowUsedCooked = getPromoSlotsUsed(rowNormalizedCounts);
            const rowPackageSlots = pkg
              ? getPackageSlotCount(rowIncluded)
              : rowUsedCooked + (row.rawInnards ? row.pigCount : 0);
            const rowDinuguanPerPig = pkg
              ? getPackageDinuguanPerPig(rowIncluded)
              : row.rawInnards
                ? 1
                : 0;
            const rowEffectiveQuota = pkg
              ? getEffectiveCookedQuota(
                  rowPackageSlots,
                  row.pigCount,
                  row.rawInnards,
                  rowDinuguanPerPig,
                )
              : rowUsedCooked;
            const isRowCustomExpanded = Boolean(expandedSplitCustomIdx[idx] ?? row.isCustomized);
            const isPickerOpen = openRowPickerIdx === idx;
            const isArchivedRowCode = Boolean(row.promoPackageCode && !pkg && promos.length > 0);

            return (
              <View key={`split-${idx}`} style={styles.splitRowCard}>
                <View style={styles.splitRowHeader}>
                  <Text style={styles.splitRowTitle}>
                    Split #{idx + 1} ({row.pigCount} {row.pigCount === 1 ? 'pig' : 'pigs'})
                  </Text>
                  <View style={styles.splitRowHeaderActions}>
                    {rowDiscountPerPig > 0 ? (
                      <Text style={styles.discountBadge}>
                        −₱{(rowDiscountPerPig * row.pigCount).toLocaleString()}
                      </Text>
                    ) : null}
                    {splitRows.length > 1 ? (
                      <Pressable
                        accessibilityLabel={`Remove split ${idx + 1}`}
                        style={styles.removeRowButton}
                        onPress={() => handleRemoveSplitRow(idx)}
                      >
                        <Text style={styles.removeRowButtonText}>✕</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                <Pressable
                  style={styles.rowPickerTrigger}
                  onPress={() => setOpenRowPickerIdx(isPickerOpen ? null : idx)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowPickerLabel}>
                      {row.promoPackageLabel || row.promoPackageCode || 'Select promo package...'}
                    </Text>
                    {isArchivedRowCode ? (
                      <Text style={styles.archivedNotice}>
                        Saved package preserved (archived or outside current campaign)
                      </Text>
                    ) : null}
                  </View>
                  <Text style={styles.rowPickerChevron}>{isPickerOpen ? '▲' : '▼'}</Text>
                </Pressable>

                {isPickerOpen ? (
                  <View style={styles.inlinePickerList}>
                    {groupedPromos.map(([groupName, groupPromos]) => (
                      <View key={`${idx}-${groupName}`} style={styles.group}>
                        <Text style={styles.groupTitle}>{groupName.toUpperCase()}</Text>
                        {groupPromos.map((promo) => {
                          const selected = promo.code === row.promoPackageCode;
                          return (
                            <Pressable
                              key={`${idx}-${promo.code}`}
                              style={[styles.option, selected && styles.optionSelected]}
                              onPress={() => handleSelectRowPromo(idx, promo)}
                            >
                              <View style={styles.optionTextWrap}>
                                <Text style={[styles.optionName, selected && styles.optionNameSelected]}>
                                  {selected ? '✓ ' : ''}{promo.name}
                                </Text>
                                {promo.description ? (
                                  <Text style={styles.optionDescription}>{promo.description}</Text>
                                ) : null}
                              </View>
                              {Number(promo.discountAmount) > 0 ? (
                                <Text style={styles.discountBadge}>
                                  −₱{Number(promo.discountAmount).toLocaleString()}
                                </Text>
                              ) : null}
                            </Pressable>
                          );
                        })}
                      </View>
                    ))}
                  </View>
                ) : null}

                <View style={styles.pigStepperRow}>
                  <Text style={styles.pigStepperLabel}>Pigs in this split:</Text>
                  <View style={styles.stepperActions}>
                    <Pressable
                      disabled={row.pigCount <= 1}
                      style={[styles.stepperButton, row.pigCount <= 1 && styles.stepperDisabled]}
                      onPress={() => handleStepRowPigCount(idx, -1)}
                    >
                      <Text style={styles.stepperButtonText}>-</Text>
                    </Pressable>
                    <Text style={styles.stepperValue}>{row.pigCount}</Text>
                    <Pressable
                      disabled={assignedPigs >= wholePigCount}
                      style={[
                        styles.stepperButton,
                        styles.stepperPlus,
                        assignedPigs >= wholePigCount && styles.stepperDisabled,
                      ]}
                      onPress={() => handleStepRowPigCount(idx, 1)}
                    >
                      <Text style={styles.stepperPlusText}>+</Text>
                    </Pressable>
                  </View>
                </View>

                <View style={styles.pills}>
                  {PROMO_KITCHEN_ITEMS.filter((item) => (rowNormalizedCounts[item] ?? 0) > 0).map(
                    (item) => (
                      <Text key={`${idx}-pill-${item}`} style={styles.itemPill}>
                        {rowNormalizedCounts[item]}x{' '}
                        {item === 'Sarsa' && rowDiscountPerPig > 0 ? 'Liver Sauce Only' : item}
                      </Text>
                    ),
                  )}
                  {row.rawInnards ? (
                    <Text style={styles.rawPill}>{row.pigCount}x Raw Innards</Text>
                  ) : null}
                </View>

                {rowDiscountPerPig === 0 && rowDinuguanPerPig > 0 ? (
                  <Pressable
                    style={[styles.rawInnardsButton, row.rawInnards && styles.rawInnardsButtonActive]}
                    onPress={() => handleToggleRowRawInnards(idx)}
                  >
                    <Text style={styles.rawInnardsText}>
                      {row.rawInnards ? '✓ ' : ''}🥩 Raw Innards / Walang Dinuguan
                    </Text>
                  </Pressable>
                ) : null}

                {rowDiscountPerPig === 0 && rowPackageSlots > 1 ? (
                  <View style={styles.customizer}>
                    <View style={styles.modeRow}>
                      <Pressable
                        style={[styles.modeButton, !isRowCustomExpanded && styles.standardModeActive]}
                        onPress={() => handleResetRowStandard(idx)}
                      >
                        <Text
                          style={[
                            styles.modeText,
                            !isRowCustomExpanded && styles.standardModeTextActive,
                          ]}
                        >
                          🎁 Standard Package Items
                        </Text>
                      </Pressable>
                      <Pressable
                        style={[styles.modeButton, isRowCustomExpanded && styles.customModeActive]}
                        onPress={() =>
                          setExpandedSplitCustomIdx((prev) => ({
                            ...prev,
                            [idx]: !isRowCustomExpanded,
                          }))
                        }
                      >
                        <Text
                          style={[
                            styles.modeText,
                            isRowCustomExpanded && styles.customModeTextActive,
                          ]}
                        >
                          ⚙️ Customize / Swap ({rowUsedCooked}/{rowEffectiveQuota})
                        </Text>
                      </Pressable>
                    </View>

                    {isRowCustomExpanded ? (
                      <View style={styles.customBody}>
                        {PROMO_KITCHEN_ITEMS.map((item) => {
                          const locked = row.rawInnards && item === 'Dinuguan';
                          const itemQty = rowNormalizedCounts[item] ?? 0;
                          return (
                            <View
                              key={`${idx}-step-${item}`}
                              style={[styles.stepperRow, locked && styles.stepperRowLocked]}
                            >
                              <Text style={styles.stepperLabel}>{item}</Text>
                              <View style={styles.stepperActions}>
                                <Pressable
                                  disabled={locked || itemQty <= 0}
                                  style={[
                                    styles.stepperButton,
                                    (locked || itemQty <= 0) && styles.stepperDisabled,
                                  ]}
                                  onPress={() =>
                                    handleStepRowCustomCount(idx, item, -1, rowEffectiveQuota)
                                  }
                                >
                                  <Text style={styles.stepperButtonText}>-</Text>
                                </Pressable>
                                <Text style={styles.stepperValue}>{itemQty}</Text>
                                <Pressable
                                  disabled={locked || rowUsedCooked >= rowEffectiveQuota}
                                  style={[
                                    styles.stepperButton,
                                    styles.stepperPlus,
                                    (locked || rowUsedCooked >= rowEffectiveQuota) &&
                                      styles.stepperDisabled,
                                  ]}
                                  onPress={() =>
                                    handleStepRowCustomCount(idx, item, 1, rowEffectiveQuota)
                                  }
                                >
                                  <Text style={styles.stepperPlusText}>+</Text>
                                </Pressable>
                              </View>
                            </View>
                          );
                        })}
                        <Text
                          style={[
                            styles.slotSummary,
                            rowUsedCooked !== rowEffectiveQuota && styles.slotSummaryWarning,
                          ]}
                        >
                          Row Slots Used: {rowUsedCooked}/{rowEffectiveQuota}
                          {rowUsedCooked !== rowEffectiveQuota
                            ? ' • Complete this row swap before saving'
                            : ''}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}

          {assignedPigs < wholePigCount ? (
            <Pressable style={styles.addSplitButton} onPress={handleAddSplitRow}>
              <Text style={styles.addSplitButtonText}>
                + Add Split ({wholePigCount - assignedPigs} pig{wholePigCount - assignedPigs === 1 ? '' : 's'} remaining)
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.preview}>
            <Text style={styles.previewTitle}>COMBINED KITCHEN PREP TOTALS</Text>
            <View style={styles.pills}>
              {PROMO_KITCHEN_ITEMS.filter((item) => (combinedSplitCounts[item] ?? 0) > 0).map(
                (item) => (
                  <Text key={`combined-${item}`} style={styles.itemPill}>
                    {combinedSplitCounts[item]}x {item}
                  </Text>
                ),
              )}
              {splitRows.some((r) => r.rawInnards) ? (
                <Text style={styles.rawPill}>
                  {splitRows
                    .filter((r) => r.rawInnards && r.discountAmount <= 0)
                    .reduce((s, r) => s + r.pigCount, 0)}x Raw Innards
                </Text>
              ) : null}
              {combinedSplitDiscount > 0 ? (
                <Text style={styles.discountPill}>
                  + ₱{combinedSplitDiscount.toLocaleString()} Promo Discount
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      ) : (
        <>
          {isSavedOutOfScopeCode && selectedCode ? (
            <View style={styles.archivedOptionBox}>
              <Text style={styles.archivedOptionTitle}>
                ✓ {savedFallbackLabel || selectedCode}
              </Text>
              <Text style={styles.archivedOptionMeta}>
                Saved package ({selectedCode}) preserved. Choose a package below only if you want to switch.
              </Text>
            </View>
          ) : null}

          {promos.length === 0 ? (
            <Text style={styles.emptyText}>No active promo packages are available for this date.</Text>
          ) : (
            groupedPromos.map(([groupName, groupPromos]) => (
              <View key={groupName} style={styles.group}>
                <Text style={styles.groupTitle}>{groupName.toUpperCase()}</Text>
                {groupPromos.map((promo) => {
                  const selected = promo.code === selectedCode;
                  return (
                    <Pressable
                      key={promo.code}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      style={[styles.option, selected && styles.optionSelected]}
                      onPress={() => onSelect(promo)}
                    >
                      <View style={styles.optionTextWrap}>
                        <Text style={[styles.optionName, selected && styles.optionNameSelected]}>
                          {selected ? '✓ ' : ''}{promo.name}
                        </Text>
                        {promo.description ? (
                          <Text style={styles.optionDescription}>{promo.description}</Text>
                        ) : null}
                      </View>
                      {Number(promo.discountAmount) > 0 ? (
                        <Text style={styles.discountBadge}>−₱{Number(promo.discountAmount).toLocaleString()}</Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            ))
          )}

          {selectedPromo ? (
            <View style={styles.preview}>
              <Text style={styles.previewTitle}>PACKAGE PREVIEW</Text>
              <View style={styles.pills}>
                {Object.entries(selectedItems).map(([item, quantity]) => (
                  <Text key={item} style={styles.itemPill}>
                    {quantity * wholePigCount}x{' '}
                    {item === 'Puto' && isPeak
                      ? 'Puto (40 pcs)'
                      : item === 'Sarsa' && (selectedDiscount > 0 || isPeak)
                        ? selectedDiscount > 0
                          ? 'Liver Sauce Only'
                          : 'Liver Sauce'
                        : item}
                  </Text>
                ))}
                {selectedDiscount > 0 ? (
                  <Text style={styles.discountPill}>+ ₱{selectedDiscount.toLocaleString()} Discount</Text>
                ) : null}
              </View>
              {onToggleRawInnards && packageDinuguanPerPig > 0 ? (
                <Pressable
                  style={[styles.rawInnardsButton, rawInnards && styles.rawInnardsButtonActive]}
                  onPress={onToggleRawInnards}
                >
                  <Text style={styles.rawInnardsText}>
                    {rawInnards ? '✓ ' : ''}🥩 Raw Innards / Walang Dinuguan
                  </Text>
                </Pressable>
              ) : null}

              {canCustomize ? (
                <View style={styles.customizer}>
                  <View style={styles.modeRow}>
                    <Pressable
                      style={[styles.modeButton, !isCustomExpanded && styles.standardModeActive]}
                      onPress={() => {
                        setIsCustomExpanded(false);
                        onPromoCountsChange?.(effectiveDefaultCounts);
                      }}
                    >
                      <Text style={[styles.modeText, !isCustomExpanded && styles.standardModeTextActive]}>
                        🎁 Standard Package Items
                      </Text>
                      {!isCustomExpanded ? <Text style={styles.activeBadge}>ACTIVE</Text> : null}
                    </Pressable>
                    <Pressable
                      style={[styles.modeButton, isCustomExpanded && styles.customModeActive]}
                      onPress={() => setIsCustomExpanded(true)}
                    >
                      <Text style={[styles.modeText, isCustomExpanded && styles.customModeTextActive]}>
                        ⚙️ Customize / Swap ({usedCookedSlots}/{effectiveCookedQuota})
                      </Text>
                      {promoCustomized ? <Text style={styles.customBadge}>CUSTOMIZED</Text> : null}
                    </Pressable>
                  </View>

                  {isCustomExpanded ? (
                    <View style={styles.customBody}>
                      {PROMO_KITCHEN_ITEMS.map((item) => {
                        const locked = rawInnards && item === 'Dinuguan';
                        return (
                          <View key={item} style={[styles.stepperRow, locked && styles.stepperRowLocked]}>
                            <Text style={styles.stepperLabel}>{item}</Text>
                            <View style={styles.stepperActions}>
                              <Pressable
                                disabled={locked || (activeCounts[item] ?? 0) <= 0}
                                style={[styles.stepperButton, (locked || (activeCounts[item] ?? 0) <= 0) && styles.stepperDisabled]}
                                onPress={() => updatePromoCount(item, -1)}
                              >
                                <Text style={styles.stepperButtonText}>-</Text>
                              </Pressable>
                              <Text style={styles.stepperValue}>{activeCounts[item] ?? 0}</Text>
                              <Pressable
                                disabled={locked || usedCookedSlots >= effectiveCookedQuota}
                                style={[styles.stepperButton, styles.stepperPlus, (locked || usedCookedSlots >= effectiveCookedQuota) && styles.stepperDisabled]}
                                onPress={() => updatePromoCount(item, 1)}
                              >
                                <Text style={styles.stepperPlusText}>+</Text>
                              </Pressable>
                            </View>
                          </View>
                        );
                      })}
                      <Text style={[styles.slotSummary, usedCookedSlots !== effectiveCookedQuota && styles.slotSummaryWarning]}>
                        Slots Used: {usedCookedSlots}/{effectiveCookedQuota}
                        {usedCookedSlots !== effectiveCookedQuota ? ' • Complete the swap before saving' : ''}
                      </Text>
                      <View style={styles.pills}>
                        {PROMO_KITCHEN_ITEMS.filter((item) => (activeCounts[item] ?? 0) > 0).map((item) => (
                          <Text key={`custom-${item}`} style={styles.customSummaryPill}>
                            {activeCounts[item]}x {item}
                          </Text>
                        ))}
                        {rawInnards ? (
                          <Text style={styles.customSummaryPill}>{wholePigCount}x Raw Innards</Text>
                        ) : null}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : !isSavedOutOfScopeCode ? (
            <Text style={allowLegacyUnselected ? styles.legacyText : styles.requiredText}>
              {allowLegacyUnselected
                ? 'Legacy freebies are preserved. Select a package only if you want to upgrade this order.'
                : 'Select a promo package before submitting.'}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#4ADE80',
    borderRadius: 12,
    padding: 11,
    marginTop: 12,
  },
  peakContainer: { backgroundColor: '#FFFBEB', borderColor: '#F59E0B' },
  title: { color: '#166534', fontSize: 13, fontWeight: '900' },
  peakTitle: { color: '#92400E' },
  subtitle: { color: '#57534E', fontSize: 10, lineHeight: 14, marginTop: 3 },
  splitToggleRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 9,
  },
  splitToggleButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    paddingVertical: 7,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitToggleActive: {
    borderColor: '#16A34A',
    backgroundColor: '#DCFCE7',
  },
  splitToggleSplitActive: {
    borderColor: '#7E22CE',
    backgroundColor: '#FAE8FF',
  },
  splitToggleText: { color: '#57534E', fontSize: 10, fontWeight: '800', textAlign: 'center' },
  splitToggleTextActive: { color: '#166534' },
  splitToggleSplitTextActive: { color: '#6B21A8' },
  splitContainer: { marginTop: 9, gap: 9 },
  allocationBanner: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  allocationBannerValid: { backgroundColor: '#DCFCE7', borderColor: '#4ADE80' },
  allocationBannerWarn: { backgroundColor: '#FEF3C7', borderColor: '#F59E0B' },
  allocationText: { fontSize: 10, fontWeight: '800' },
  allocationTextValid: { color: '#166534' },
  allocationTextWarn: { color: '#92400E' },
  splitRowCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 10,
    padding: 9,
    gap: 7,
  },
  splitRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  splitRowTitle: { color: '#1C1917', fontSize: 11, fontWeight: '900' },
  splitRowHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  removeRowButton: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#FFE4E6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeRowButtonText: { color: '#9F1239', fontSize: 12, fontWeight: '900' },
  rowPickerTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 8,
    backgroundColor: '#FAFAF9',
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  rowPickerLabel: { color: '#1C1917', fontSize: 11, fontWeight: '800' },
  archivedNotice: { color: '#92400E', fontSize: 9, fontWeight: '700', marginTop: 2 },
  rowPickerChevron: { color: '#57534E', fontSize: 10, fontWeight: '900' },
  inlinePickerList: {
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 8,
    backgroundColor: '#FAFAF9',
    padding: 7,
    gap: 4,
  },
  pigStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pigStepperLabel: { color: '#44403C', fontSize: 10, fontWeight: '800' },
  addSplitButton: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#7E22CE',
    backgroundColor: '#FAF5FF',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  addSplitButtonText: { color: '#6B21A8', fontSize: 11, fontWeight: '900' },
  archivedOptionBox: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 9,
    padding: 9,
    marginTop: 9,
  },
  archivedOptionTitle: { color: '#78350F', fontSize: 11, fontWeight: '900' },
  archivedOptionMeta: { color: '#92400E', fontSize: 9, fontWeight: '700', marginTop: 2 },
  loader: { marginVertical: 12 },
  emptyText: { color: '#B91C1C', fontSize: 11, fontWeight: '700', marginTop: 9 },
  group: { marginTop: 10, gap: 6 },
  groupTitle: { color: '#78716C', fontSize: 9, fontWeight: '900', letterSpacing: 0.8 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 9,
    paddingVertical: 8,
  },
  optionSelected: { borderColor: '#16A34A', backgroundColor: '#DCFCE7' },
  optionTextWrap: { flex: 1 },
  optionName: { color: '#44403C', fontSize: 11, fontWeight: '800' },
  optionNameSelected: { color: '#166534' },
  optionDescription: { color: '#78716C', fontSize: 9, lineHeight: 13, marginTop: 2 },
  discountBadge: {
    color: '#9F1239',
    backgroundColor: '#FFE4E6',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 3,
    fontSize: 9,
    fontWeight: '900',
  },
  preview: { borderTopWidth: 1, borderTopColor: '#D6D3D1', marginTop: 11, paddingTop: 9 },
  previewTitle: { color: '#78716C', fontSize: 9, fontWeight: '900' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 6 },
  itemPill: {
    color: '#14532D',
    backgroundColor: '#DCFCE7',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 4,
    fontSize: 9,
    fontWeight: '800',
  },
  rawPill: {
    color: '#92400E',
    backgroundColor: '#FEF3C7',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 4,
    fontSize: 9,
    fontWeight: '800',
  },
  discountPill: {
    color: '#9F1239',
    backgroundColor: '#FFE4E6',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 4,
    fontSize: 9,
    fontWeight: '900',
  },
  rawInnardsButton: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginTop: 8,
  },
  rawInnardsButtonActive: { backgroundColor: '#FEF3C7' },
  rawInnardsText: { color: '#92400E', fontSize: 9, fontWeight: '800' },
  requiredText: { color: '#B91C1C', fontSize: 10, fontWeight: '800', marginTop: 9 },
  legacyText: { color: '#57534E', fontSize: 10, fontWeight: '700', marginTop: 9 },
  customizer: { borderTopWidth: 1, borderTopColor: '#D6D3D1', marginTop: 10, paddingTop: 10 },
  modeRow: { gap: 7 },
  modeButton: {
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 9,
    paddingVertical: 8,
  },
  standardModeActive: { borderColor: '#16A34A', backgroundColor: '#DCFCE7' },
  customModeActive: { borderColor: '#9333EA', backgroundColor: '#FAE8FF' },
  modeText: { color: '#57534E', fontSize: 10, fontWeight: '900' },
  standardModeTextActive: { color: '#166534' },
  customModeTextActive: { color: '#6B21A8' },
  activeBadge: { color: '#FFFFFF', backgroundColor: '#16A34A', alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, marginTop: 4, fontSize: 8, fontWeight: '900' },
  customBadge: { color: '#FFFFFF', backgroundColor: '#7E22CE', alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, marginTop: 4, fontSize: 8, fontWeight: '900' },
  customBody: { gap: 6, marginTop: 9 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: '#E9D5FF', backgroundColor: '#FFFFFF', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 6 },
  stepperRowLocked: { opacity: 0.5, backgroundColor: '#F5F5F4' },
  stepperLabel: { color: '#292524', fontSize: 10, fontWeight: '800', flex: 1 },
  stepperActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepperButton: { width: 27, height: 27, borderRadius: 7, backgroundColor: '#E7E5E4', alignItems: 'center', justifyContent: 'center' },
  stepperPlus: { backgroundColor: '#581C87' },
  stepperDisabled: { opacity: 0.35 },
  stepperButtonText: { color: '#292524', fontSize: 15, fontWeight: '900' },
  stepperPlusText: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  stepperValue: { width: 24, textAlign: 'center', color: '#1C1917', fontSize: 12, fontWeight: '900' },
  slotSummary: { color: '#166534', fontSize: 10, fontWeight: '900', marginTop: 3 },
  slotSummaryWarning: { color: '#B45309' },
  customSummaryPill: { color: '#6B21A8', backgroundColor: '#FAE8FF', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 4, fontSize: 9, fontWeight: '800' },
});
