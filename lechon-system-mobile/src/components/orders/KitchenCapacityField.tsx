import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { KitchenBatch, useKitchenCapacity } from '../../hooks/useKitchenCapacity';
import {
  formatBatchAnchor,
  formatKitchenClock,
  getCapacityMessage,
  getCrossBatchMessage,
  getEarlySalangMessage,
  getRecommendedCapacitySlot,
  getZeroPitBellySlot,
  getZeroPitFitMessage,
  getZeroPitSafeWindowMessage,
  groupZeroPitBellySuggestions,
  needsCapacityApproval,
  selectZeroPitBellyChips,
  shouldShowZeroPitBellyChips,
  type CapacitySlot,
  type RecommendationStatus,
} from '../../utils/kitchenCapacity';

interface KitchenCapacityFieldProps {
  capacity: ReturnType<typeof useKitchenCapacity>;
  isOwner: boolean;
  onPickBatch: (batch: KitchenBatch) => void;
  onPickSuggestion: (slot: CapacitySlot) => void;
}

const recommendationIcon: Record<RecommendationStatus, string> = {
  Open: '🟢', Limited: '🟡', Full: '🔴', EarlySalang: '🔴',
};

export default function KitchenCapacityField({ capacity, isOwner, onPickBatch, onPickSuggestion }: KitchenCapacityFieldProps) {
  const [showAllZeroPitTimes, setShowAllZeroPitTimes] = useState(false);
  const { day, projection } = capacity;
  const branches = day?.activeBranches ?? [];
  const batches = day?.batches ?? [];
  const selectedBatchCode = capacity.batchCode ?? projection?.batchCode;
  const suggestion = projection?.suggestedNextSlot;
  const state = projection?.status;
  const earlySalang = projection?.violatesEarliestSalang ? projection.computedSalangTime : null;
  const isZeroPitBellyFit = Boolean(projection?.isZeroPitBellyFit && !earlySalang);
  const earliestAllowed = projection?.earliestAllowedSalangTime;
  const earliestSuggested = projection?.suggestedEarliestDeliveryOrDepartureTime;
  const vipLabel = earlySalang ? `👑 Owner VIP Override: Approve Early Salang (${formatKitchenClock(earlySalang)})` : '';
  const isOverbooked = Boolean(projection && projection.projectedPits > projection.maxPits);
  const collisions = isZeroPitBellyFit ? [] : projection?.crossBatchCollisions ?? [];
  const recommendations = projection?.isPeakRecommenderDay ? projection.slotRecommendations ?? [] : [];
  const openSlots = recommendations.filter((slot) => slot.status === 'Open' || slot.status === 'Limited');
  const advisorVisible = projection?.isPeakRecommenderDay && (isOverbooked || projection.violatesEarliestSalang);
  const earliest = projection?.earliestConflictFreeDeparture;
  const fittingSizes = projection?.smallerSizesThatFitRequestedTime ?? [];
  const showZeroPitChips = shouldShowZeroPitBellyChips(projection, day?.mode);
  const groupedZeroPitChips = showZeroPitChips
    ? groupZeroPitBellySuggestions(projection?.zeroPitBellySuggestions ?? [])
    : [];
  const visibleZeroPitChips = selectZeroPitBellyChips(
    groupedZeroPitChips,
    capacity.riderDepartureTime,
    showAllZeroPitTimes,
    6,
  );
  const zeroPitSafeWindowText = projection && isZeroPitBellyFit ? getZeroPitSafeWindowMessage(projection) : null;
  const showLegacyBatches = projection && projection.isPeakRecommenderDay === undefined && day?.mode !== 'Standard' && batches.length > 0;
  if (!day && !projection && !capacity.isChecking && !capacity.hasError) return null;

  const renderRecommendation = (slot: (typeof recommendations)[number]) => {
    const selected = capacity.riderDepartureTime?.slice(0, 16) === slot.departureTime.slice(0, 16);
    return <Pressable
      key={slot.slotCode}
      accessibilityRole="button"
      accessibilityLabel={`${slot.label}${slot.departureRangeLabel ? `, ${slot.departureRangeLabel}` : ''}, ${slot.status === 'EarlySalang' ? 'Early Salang' : slot.status}, ${slot.projectedPeakPits} of ${slot.maxPits} pits`}
      accessibilityHint={slot.reason}
      accessibilityState={{ selected }}
      style={[
        styles.chip, styles.meter,
        slot.status === 'Limited' && styles.meterWarning,
        (slot.status === 'Full' || slot.status === 'EarlySalang') && styles.meterFull,
        selected && styles.chipSelected,
      ]}
      onPress={() => onPickSuggestion(getRecommendedCapacitySlot(slot, slot.label, slot.slotCode))}
    >
      <Text style={styles.label}>{slot.label} · {recommendationIcon[slot.status]} {slot.projectedPeakPits}/{slot.maxPits}</Text>
      {slot.departureRangeLabel && <Text style={styles.chipCaption}>{slot.departureRangeLabel}</Text>}
    </Pressable>;
  };

  return (
    <View style={styles.field}>
      {branches.length > 1 && (
        <View style={styles.group}>
          <Text style={styles.label}>Roasting branch</Text>
          <View style={styles.chips}>
            {branches.map((branch) => (
              <Pressable
                key={branch.code}
                accessibilityRole="button"
                accessibilityState={{ selected: branch.code === capacity.branchCode }}
                style={[styles.chip, branch.code === capacity.branchCode && styles.chipSelected]}
                onPress={() => capacity.resetSelection(branch.code)}
              >
                <Text style={styles.label}>{branch.name}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
      {projection?.sizeCapBlocked && <Text accessibilityRole="alert" style={styles.warningText}>
        Peak dates Dec 24, 25 &amp; 31 accept up to XXL only — Owner override required for Jumbo / S. Jumbo.
      </Text>}
      {projection?.peakWaveLabel && projection.departureRangeLabel && (
        <Text style={styles.chipCaption}>Departure / pickup wave · {projection.peakWaveLabel} · {projection.departureRangeLabel}</Text>
      )}
      {day?.isHalfDayHoliday && <Text style={styles.warningText}>Dec 25 Half-Day Ops (Cooking until 12:00 NN)</Text>}
      {recommendations.length > 0 && (
        <View style={styles.group}>
          <Text style={styles.label}>Departure recommendations</Text>
          <View style={styles.chips}>{recommendations.map(renderRecommendation)}</View>
        </View>
      )}
      {showLegacyBatches && (
        <View style={styles.group}>
          <Text style={styles.label}>{day?.mode === 'PeakHoliday' ? 'Holiday roasting batches' : 'Roasting slots'}</Text>
          <View style={styles.chips}>
            {batches.map((batch) => (
              <Pressable
                key={batch.batchCode}
                accessibilityRole="button"
                accessibilityState={{ selected: batch.batchCode === selectedBatchCode }}
                accessibilityLabel={`${batch.label}, ${batch.remainingPits} pits left`}
                style={[styles.chip, batch.batchCode === selectedBatchCode && styles.chipSelected]}
                onPress={() => onPickBatch(batch)}
              >
                <Text style={styles.label}>{day?.mode === 'PeakHoliday' ? formatBatchAnchor(batch.anchorTime) : batch.label}</Text>
                {batch.departureRangeLabel && <Text style={styles.chipCaption}>{batch.departureRangeLabel}</Text>}
                <Text style={styles.chipCaption}>{batch.usedPits}/{batch.maxPits} pits{batch.remainingPits ? '' : ' · Full'}</Text>
                {!!batch.piggybackedBellies && (
                  <Text style={styles.chipCaption}>{batch.piggybackedBellies} {batch.piggybackedBellies === 1 ? 'belly' : 'bellies'} shared w/ ≤M (±30m pole)</Text>
                )}
                {!!batch.spilloverPits && <Text style={styles.warningText}>⚡ +{batch.spilloverPits} spillover</Text>}
              </Pressable>
            ))}
          </View>
        </View>
      )}
      {capacity.isChecking && <Text style={styles.chipCaption}>Checking kitchen capacity…</Text>}
      {capacity.hasError && (
        <Pressable accessibilityRole="button" onPress={capacity.refresh}>
          <Text style={styles.actionText}>Live capacity unavailable. Tap to retry.</Text>
        </Pressable>
      )}
      {projection?.isPeakOvenFit ? (
        <View style={[styles.meter, styles.meterZeroPitFit]}>
          <Text accessibilityLiveRegion="polite" style={styles.zeroPitFitText}>
            {getCapacityMessage(projection, isOwner)}
          </Text>
        </View>
      ) : projection && isZeroPitBellyFit ? (
        <View style={[styles.meter, styles.meterZeroPitFit]}>
          <Text accessibilityLiveRegion="polite" style={styles.zeroPitFitText}>
            {getZeroPitFitMessage(projection)}
          </Text>
          {zeroPitSafeWindowText && (
            <Text style={styles.zeroPitFitHelper}>{zeroPitSafeWindowText}</Text>
          )}
        </View>
      ) : projection ? (
        <View style={[
          styles.meter,
          state === 'LastSlot' && styles.meterWarning,
          (state === 'Full' || state === 'Overbooked') && styles.meterFull,
        ]}>
          <Text accessibilityLiveRegion="polite" style={styles.meterText}>
            {getCapacityMessage(projection, isOwner)}
          </Text>
          {!!projection.piggybackedBellies && (
            <Text style={styles.chipCaption}>{projection.piggybackedBellies} {projection.piggybackedBellies === 1 ? 'belly' : 'bellies'} shared w/ ≤M (±30m pole)</Text>
          )}
          {!!projection.overflowBellies && (
            <Text style={styles.chipCaption}>{projection.overflowBellies} standalone {projection.overflowBellies === 1 ? 'belly' : 'bellies'} (no ≤M within ±30m)</Text>
          )}
          {suggestion && !advisorVisible && (
            <Pressable accessibilityRole="button" onPress={() => onPickSuggestion(suggestion)}>
              <Text style={styles.actionText}>Use Next Open Slot · {suggestion.label}</Text>
            </Pressable>
          )}
        </View>
      ) : null}
      {earlySalang && earliestAllowed && (
        <View style={[styles.meter, styles.meterFull]}>
          <Text accessibilityLiveRegion="polite" style={styles.meterText}>{getEarlySalangMessage(earlySalang, earliestAllowed)}</Text>
          {earliestSuggested && <Text style={styles.chipCaption}>Earliest suggested delivery/departure · {formatKitchenClock(earliestSuggested)}</Text>}
        </View>
      )}
      {visibleZeroPitChips.length > 0 && (
        <View style={styles.zeroPitBox}>
          <View style={styles.zeroPitHeader}>
            <Text accessibilityRole="header" style={styles.zeroPitTitle}>🥩 Zero-Pit Belly Slots (0 Extra Pits)</Text>
            {groupedZeroPitChips.length > 6 && (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowAllZeroPitTimes((current) => !current)}
                style={styles.zeroPitToggleBtn}
              >
                <Text style={styles.zeroPitToggleText}>
                  {showAllZeroPitTimes ? 'Show fewer ▴' : `Show all ${groupedZeroPitChips.length} times ▾`}
                </Text>
              </Pressable>
            )}
          </View>
          <View style={styles.chips}>
            {visibleZeroPitChips.map((chip) => {
              const selected = capacity.riderDepartureTime?.slice(0, 16) === chip.recommendedDepartureTime.slice(0, 16) || (
                isZeroPitBellyFit &&
                Boolean(projection?.zeroPitFitSalangTime) &&
                chip.hostSalangTime.slice(0, 16) === projection?.zeroPitFitSalangTime?.slice(0, 16)
              );
              return (
                <Pressable
                  key={chip.key}
                  accessibilityRole="button"
                  accessibilityLabel={chip.chipText}
                  accessibilityHint={chip.note ?? undefined}
                  accessibilityState={{ selected }}
                  style={[styles.zeroPitChip, selected && styles.zeroPitChipSelected]}
                  onPress={() => onPickSuggestion(getZeroPitBellySlot(chip))}
                >
                  <Text style={[styles.zeroPitChipText, selected && styles.zeroPitChipTextSelected]}>{chip.chipText}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
      {advisorVisible && (
        <View style={[styles.meter, styles.meterWarning]}>
          <Text accessibilityRole="header" style={styles.warningText}>Smart Pit Advisor</Text>
          {earliest && (
            <View style={styles.group}>
              <Text style={styles.label}>⚡ Earliest Conflict-Free Departure</Text>
              <Pressable accessibilityRole="button" onPress={() => onPickSuggestion(getRecommendedCapacitySlot(earliest, 'Earliest Conflict-Free Departure'))}>
                <Text style={styles.actionText}>Apply {formatKitchenClock(earliest.departureTime)} Departure · Salang {formatKitchenClock(earliest.salangTime)} · {earliest.projectedPeakPits}/{earliest.maxPits}</Text>
              </Pressable>
              <Text style={styles.chipCaption}>{earliest.note}</Text>
            </View>
          )}
          {openSlots.length > 0 && (
            <View style={styles.group}>
              <Text style={styles.label}>Open Standard Slots</Text>
              <View style={styles.chips}>{openSlots.map(renderRecommendation)}</View>
            </View>
          )}
          <Text style={styles.label}>Keep This Time (Sizes That Still Fit)</Text>
          <View style={styles.chips}>
            {fittingSizes.length ? fittingSizes.map((size) => <Text key={size} style={styles.sizeBadge}>{size}</Text>) : <Text style={styles.chipCaption}>No size fits at this time.</Text>}
          </View>
        </View>
      )}
      {collisions.length > 0 && (
        <View style={[styles.meter, styles.meterWarning]}>
          <Text accessibilityRole="header" style={styles.warningText}>Cross-Batch Collision Warning</Text>
          {collisions.map((collision) => (
            <Text key={collision.collidingBatchCode} accessibilityLiveRegion="polite" style={styles.collisionText}>
              {getCrossBatchMessage(collision)}
            </Text>
          ))}
        </View>
      )}
      {isOwner && projection && needsCapacityApproval(projection) && (
        <View style={styles.override}>
          {earlySalang ? (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={vipLabel}
              accessibilityState={{ checked: capacity.approved }}
              onPress={() => capacity.setApproved(!capacity.approved)}
              style={styles.overrideRow}
            >
              <View style={[styles.checkbox, capacity.approved && styles.checkboxChecked]}>
                {capacity.approved && <Text style={styles.checkmark}>✓</Text>}
              </View>
              <Text style={[styles.overrideLabel, styles.label]}>{vipLabel}</Text>
            </Pressable>
          ) : (
            <View style={styles.overrideRow}>
              <View style={styles.overrideLabel}>
                <Text style={styles.label}>
                  👑 Owner Override: {projection.canFitWithOwnerSqueeze
                    ? `Allow Squeeze (up to ${day?.branch.maxSqueezeBelliesPerPit ?? 4} Bellies/Pit)`
                    : projection?.sizeCapBlocked ? 'Approve Jumbo / S. Jumbo' : 'Force-Book'}
                </Text>
              </View>
              <Switch
                accessibilityLabel="Approve kitchen capacity override"
                value={capacity.approved}
                onValueChange={capacity.setApproved}
                trackColor={{ false: '#D1D5DB', true: '#7C3AED' }}
              />
            </View>
          )}
          {isOverbooked && (earlySalang || projection.canFitWithOwnerSqueeze) && (
            <Text style={styles.chipCaption}>
              {projection.canFitWithOwnerSqueeze
                ? `${projection.squeezedProjectedPits}/${projection.maxPits} pits with squeeze`
                : `${projection.projectedPits}/${projection.maxPits} pits with force-booking`}
            </Text>
          )}
          {capacity.approved && (
            <TextInput
              accessibilityLabel="Capacity override note"
              style={styles.note}
              placeholder="Optional override note"
              placeholderTextColor="#6B7280"
              value={capacity.reason}
              onChangeText={capacity.setReason}
              maxLength={250}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 8, marginBottom: 14 },
  group: { gap: 6 },
  label: { color: '#292524', fontSize: 13, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { alignItems: 'center', backgroundColor: '#F5F5F4', borderWidth: 1, borderColor: '#E7E5E4', borderRadius: 9, minHeight: 42, minWidth: 52, justifyContent: 'center', paddingHorizontal: 8 },
  chipSelected: { borderColor: '#EA580C', borderWidth: 2 },
  chipCaption: { color: '#57534E', fontSize: 12 },
  sizeBadge: { backgroundColor: '#FFFFFF', borderColor: '#FCD34D', borderWidth: 1, borderRadius: 4, color: '#78350F', fontSize: 12, fontWeight: '700', paddingHorizontal: 5, paddingVertical: 2 },
  meter: { backgroundColor: '#ECFDF3', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 9, gap: 4, paddingHorizontal: 10, paddingVertical: 8 },
  meterWarning: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' },
  meterFull: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  meterText: { color: '#292524', fontSize: 13, fontWeight: '700' },
  meterZeroPitFit: { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' },
  zeroPitFitText: { color: '#064E3B', fontSize: 13, fontWeight: '800' },
  zeroPitFitHelper: { color: '#065F46', fontSize: 12, fontWeight: '600' },
  zeroPitBox: { backgroundColor: '#F0FDFA', borderWidth: 1, borderColor: '#99F6E4', borderRadius: 9, gap: 6, paddingHorizontal: 10, paddingVertical: 8 },
  zeroPitHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  zeroPitTitle: { color: '#115E59', fontSize: 13, fontWeight: '800' },
  zeroPitToggleBtn: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: 6 },
  zeroPitToggleText: { color: '#0F766E', fontSize: 12, fontWeight: '700' },
  zeroPitChip: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#5EEAD4', borderRadius: 9, minHeight: 40, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 6 },
  zeroPitChipSelected: { backgroundColor: '#D1FAE5', borderColor: '#059669', borderWidth: 2 },
  zeroPitChipText: { color: '#134E4A', fontSize: 12, fontWeight: '700' },
  zeroPitChipTextSelected: { color: '#064E3B', fontWeight: '800' },
  warningText: { color: '#92400E', fontSize: 13, fontWeight: '700' },
  collisionText: { color: '#78350F', fontSize: 13, lineHeight: 19 },
  actionText: { color: '#1D4ED8', fontSize: 13, fontWeight: '700', paddingVertical: 5 },
  override: { backgroundColor: '#F5F3FF', borderColor: '#DDD6FE', borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 7, gap: 6 },
  overrideRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  overrideLabel: { flex: 1, gap: 3 },
  checkbox: { width: 22, height: 22, borderWidth: 1, borderRadius: 4, borderColor: '#6D28D9', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  checkboxChecked: { backgroundColor: '#6D28D9' },
  checkmark: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  note: { backgroundColor: '#FFFFFF', borderColor: '#DDD6FE', borderWidth: 1, borderRadius: 7, color: '#292524', paddingHorizontal: 8, paddingVertical: 7 },
});
