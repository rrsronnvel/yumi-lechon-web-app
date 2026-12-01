import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { KitchenBatch, useKitchenCapacity } from '../../hooks/useKitchenCapacity';
import {
  formatBatchAnchor,
  formatKitchenClock,
  getCapacityMessage,
  getCrossBatchMessage,
  getEarlySalangMessage,
  needsCapacityApproval,
  type CapacitySlot,
} from '../../utils/kitchenCapacity';

interface KitchenCapacityFieldProps {
  capacity: ReturnType<typeof useKitchenCapacity>;
  isOwner: boolean;
  onPickBatch: (batch: KitchenBatch) => void;
  onPickSuggestion: (slot: CapacitySlot) => void;
}

export default function KitchenCapacityField({ capacity, isOwner, onPickBatch, onPickSuggestion }: KitchenCapacityFieldProps) {
  const { day, projection } = capacity;
  const branches = day?.activeBranches ?? [];
  const batches = day?.batches ?? [];
  const selectedBatchCode = capacity.batchCode ?? projection?.batchCode;
  const suggestion = projection?.suggestedNextSlot;
  const state = projection?.status;
  const earlySalang = projection?.violatesEarliestSalang ? projection.computedSalangTime : null;
  const earliestAllowed = projection?.earliestAllowedSalangTime;
  const earliestSuggested = projection?.suggestedEarliestDeliveryOrDepartureTime;
  const vipLabel = earlySalang ? `👑 Owner VIP Override: Approve Early Salang (${formatKitchenClock(earlySalang)})` : '';
  const isOverbooked = Boolean(projection && projection.projectedPits > projection.maxPits);
  const collisions = projection?.crossBatchCollisions ?? [];
  if (!day && !projection && !capacity.isChecking && !capacity.hasError) return null;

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
      {day?.isHalfDayHoliday && <Text style={styles.warningText}>Dec 25 Half-Day Ops (Cooking until 12:00 NN)</Text>}
      {batches.length > 0 && (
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
                <Text style={styles.chipCaption}>{batch.usedPits}/{batch.maxPits} pits{batch.remainingPits ? '' : ' · Full'}</Text>
                {!!batch.piggybackedBellies && (
                  <Text style={styles.chipCaption}>{batch.piggybackedBellies} {batch.piggybackedBellies === 1 ? 'belly' : 'bellies'} shared w/ ≤M</Text>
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
      {projection && (
        <View style={[
          styles.meter,
          state === 'LastSlot' && styles.meterWarning,
          (state === 'Full' || state === 'Overbooked') && styles.meterFull,
        ]}>
          <Text accessibilityLiveRegion="polite" style={styles.meterText}>
            {getCapacityMessage(projection, isOwner)}
          </Text>
          {!!projection.piggybackedBellies && (
            <Text style={styles.chipCaption}>{projection.piggybackedBellies} {projection.piggybackedBellies === 1 ? 'belly' : 'bellies'} shared w/ ≤M</Text>
          )}
          {suggestion && (
            <Pressable accessibilityRole="button" onPress={() => onPickSuggestion(suggestion)}>
              <Text style={styles.actionText}>Use Next Open Slot · {suggestion.label}</Text>
            </Pressable>
          )}
        </View>
      )}
      {earlySalang && earliestAllowed && (
        <View style={[styles.meter, styles.meterFull]}>
          <Text accessibilityLiveRegion="polite" style={styles.meterText}>{getEarlySalangMessage(earlySalang, earliestAllowed)}</Text>
          {earliestSuggested && <Text style={styles.chipCaption}>Earliest suggested delivery/departure · {formatKitchenClock(earliestSuggested)}</Text>}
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
                    : 'Force-Book'}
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
  chipSelected: { backgroundColor: '#FFEDD5', borderColor: '#EA580C' },
  chipCaption: { color: '#57534E', fontSize: 12 },
  meter: { backgroundColor: '#ECFDF3', borderWidth: 1, borderColor: '#A7F3D0', borderRadius: 9, gap: 4, paddingHorizontal: 10, paddingVertical: 8 },
  meterWarning: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' },
  meterFull: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  meterText: { color: '#292524', fontSize: 13, fontWeight: '700' },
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
