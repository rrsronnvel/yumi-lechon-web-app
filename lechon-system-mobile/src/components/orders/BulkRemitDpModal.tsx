import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { type BulkDpChannelScope, type BulkDpRemitResult, useBulkDpRemit, useBulkDpRemitPreview } from '../../hooks/useManifest';
import { getPhilippineTodayDate } from '../../utils/deliveryDateWarnings';
import { formatPeso } from '../../utils/riderRemittance';

const scopes: readonly [BulkDpChannelScope, string][] = [
  ['All', 'All DPs'],
  ['Digital', '📱 Digital Only'],
  ['Cash', '💵 Cash Only'],
];
const daysAgo = (days: number) => getPhilippineTodayDate(new Date(Date.now() - days * 86_400_000));
const monthLabel = new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function Chip({ label, active, disabled, onPress }: {
  label: string; active?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: active, disabled }} disabled={disabled}
      onPress={onPress} style={[styles.chip, active && styles.selected]}>
      <Text style={[styles.chipText, active && styles.selectedText]}>{label}</Text>
    </Pressable>
  );
}

export function BulkRemitDpModal({ onClose, onRemitted }: {
  onClose: () => void;
  onRemitted: (result: BulkDpRemitResult) => void;
}) {
  const [cutoffDate, setCutoffDate] = useState(() => daysAgo(1));
  const [channelScope, setChannelScope] = useState<BulkDpChannelScope>('All');
  const [pickerMonth, setPickerMonth] = useState<Date | null>(null);
  const payload = { cutoffDate, channelScope };
  const preview = useBulkDpRemitPreview(payload);
  const remit = useBulkDpRemit();
  const result = preview.data;
  const canConfirm = !!result?.matchedInstallmentCount && !preview.isFetching && !preview.isError && !remit.isPending;

  const chooseDate = (date: string) => {
    setCutoffDate(date);
    setPickerMonth(null);
  };

  const confirm = async () => {
    if (!canConfirm) return;
    try {
      onRemitted(await remit.mutateAsync(payload));
      onClose();
    } catch {
      // The mutation's error is displayed inside the dialog.
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (!remit.isPending) onClose(); }}>
      <View style={styles.backdrop}>
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.sheet} contentContainerStyle={styles.body}>
          <Text accessibilityRole="header" style={styles.title}>Bulk Mark Remitted</Text>
          <Text style={styles.hint}>Review unremitted advance payments by Philippine payment date.</Text>
          <Text style={styles.label}>Paid on or before</Text>
          <Chip label={`📅 ${cutoffDate}`} disabled={remit.isPending}
            onPress={() => setPickerMonth(pickerMonth ? null : new Date(cutoffDate.slice(0, 7) + '-01T00:00:00Z'))} />
          {pickerMonth && (
            <View style={styles.calendar}>
              <View style={styles.calendarHeading}>
                <Pressable accessibilityRole="button" accessibilityLabel="Previous month" disabled={remit.isPending}
                  onPress={() => setPickerMonth(new Date(Date.UTC(pickerMonth.getUTCFullYear(), pickerMonth.getUTCMonth() - 1, 1)))}>
                  <Text style={styles.arrow}>‹</Text>
                </Pressable>
                <Text style={styles.label}>{monthLabel.format(pickerMonth)}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Next month" disabled={remit.isPending}
                  onPress={() => setPickerMonth(new Date(Date.UTC(pickerMonth.getUTCFullYear(), pickerMonth.getUTCMonth() + 1, 1)))}>
                  <Text style={styles.arrow}>›</Text>
                </Pressable>
              </View>
              <View style={styles.days}>
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, index) => (
                  <Text key={index} style={[styles.day, styles.weekday]}>{day}</Text>
                ))}
                {Array.from({ length: pickerMonth.getUTCDay() }, (_, index) => <View key={`blank-${index}`} style={styles.day} />)}
                {Array.from({ length: new Date(Date.UTC(pickerMonth.getUTCFullYear(), pickerMonth.getUTCMonth() + 1, 0)).getUTCDate() }, (_, index) => {
                  const day = index + 1;
                  const date = `${pickerMonth.toISOString().slice(0, 7)}-${String(day).padStart(2, '0')}`;
                  return (
                    <Pressable key={date} style={[styles.day, date === cutoffDate && styles.selected]} accessibilityRole="button"
                      accessibilityLabel={date} accessibilityState={{ selected: date === cutoffDate }} disabled={remit.isPending}
                      onPress={() => chooseDate(date)}>
                      <Text style={date === cutoffDate ? styles.selectedText : styles.chipText}>{day}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
          <View style={styles.pills}>
            <Chip label="Up to Dec 12" disabled={remit.isPending} onPress={() => chooseDate('2026-12-12')} />
            <Chip label="Yesterday" disabled={remit.isPending} onPress={() => chooseDate(daysAgo(1))} />
            <Chip label="7 Days Ago" disabled={remit.isPending} onPress={() => chooseDate(daysAgo(7))} />
          </View>
          <Text style={styles.label}>Payment channel</Text>
          <View style={styles.pills}>
            {scopes.map(([value, label]) => (
              <Chip key={value} label={label} active={channelScope === value} disabled={remit.isPending}
                onPress={() => setChannelScope(value)} />
            ))}
          </View>
          <View style={styles.preview} accessibilityLiveRegion="polite">
            {preview.isFetching ? <Text style={styles.hint}>Checking matching payments…</Text> : preview.isError ? (
              <Chip label="Retry payment preview" onPress={() => void preview.refetch()} />
            ) : result && (
              <>
                <Text style={styles.label}>{result.matchedInstallmentCount} payments · {formatPeso(result.totalAmount)} across {result.matchedOrderCount} orders</Text>
                <Text style={styles.hint}>Digital {formatPeso(result.digitalAmount)} · Cash {formatPeso(result.cashAmount)}</Text>
              </>
            )}
          </View>
          {remit.isError && <Text accessibilityRole="alert" style={styles.error}>Could not mark payments remitted. Check the preview and try again.</Text>}
          <Pressable accessibilityRole="button" disabled={!canConfirm} onPress={() => void confirm()}
            style={[styles.action, !canConfirm && styles.disabled]}>
            <Text style={styles.selectedText}>
              {remit.isPending ? 'Marking payments…' : `👑 Mark ${result?.matchedInstallmentCount ?? 0} DPs Remitted`}
            </Text>
          </Pressable>
          <Chip label="Cancel" disabled={remit.isPending} onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: '#241811aa' },
  sheet: { flexGrow: 0, width: '100%', maxWidth: 480, maxHeight: '90%', borderRadius: 18, backgroundColor: '#fff' },
  body: { padding: 16, gap: 10 },
  title: { color: '#23170d', fontSize: 20, fontWeight: '800' },
  label: { color: '#3f2817', fontSize: 14, fontWeight: '700' },
  hint: { color: '#634d3f', fontSize: 13 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { alignSelf: 'flex-start', minHeight: 38, justifyContent: 'center', borderRadius: 20, paddingHorizontal: 12, backgroundColor: '#f3ebe4' },
  chipText: { color: '#442511', fontSize: 13, fontWeight: '600' },
  selected: { backgroundColor: '#914014' },
  selectedText: { color: '#fff', fontWeight: '800' },
  calendar: { padding: 6, borderRadius: 10, backgroundColor: '#fff8f0' },
  calendarHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { minWidth: 42, textAlign: 'center', color: '#914014', fontSize: 28 },
  days: { flexDirection: 'row', flexWrap: 'wrap' },
  day: { width: '14.28%', height: 35, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  weekday: { textAlign: 'center', textAlignVertical: 'center', lineHeight: 35, color: '#634d3f' },
  preview: { padding: 10, gap: 4, borderRadius: 10, backgroundColor: '#fff2d7' },
  error: { color: '#9f201f' },
  action: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 10, backgroundColor: '#914014' },
  disabled: { opacity: 0.55 },
});
