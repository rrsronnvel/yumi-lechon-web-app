import { StyleSheet, Text, TextInput, View } from 'react-native';
import { calculateRemittanceVariance, formatPeso, parsePesoInput } from '../../utils/riderRemittance';

interface RemittanceVarianceFieldsProps {
  expected: number;
  actual: number | null;
  note: string;
  onChangeNote: (value: string) => void;
}

export function RemittanceVarianceFields({
  expected,
  actual,
  note,
  onChangeNote,
}: RemittanceVarianceFieldsProps) {
  if (actual == null) return null;
  const variance = calculateRemittanceVariance(actual, expected);
  if (variance === 0) return null;

  return (
    <View style={[styles.variance, variance > 0 && styles.overage]}>
      <Text accessibilityLiveRegion="polite" style={[styles.warning, variance > 0 && styles.overageText]}>
        {variance < 0
          ? '⚠️ Rider Short by ' + formatPeso(-variance) + ' (Expected ' + formatPeso(expected) + ') — Tracked for next remittance'
          : 'ℹ️ Over by ' + formatPeso(variance) + ' (Expected ' + formatPeso(expected) + ')'}
      </Text>
      <Text style={[styles.label, variance > 0 && styles.overageText]}>
        {variance < 0 ? 'Shortage Note (optional)' : 'Variance Note (optional)'}
      </Text>
      <TextInput
        accessibilityLabel={variance < 0 ? 'Shortage Note' : 'Variance Note'}
        placeholderTextColor="#78716C"
        placeholder="Add a note"
        style={styles.input}
        value={note}
        onChangeText={onChangeNote}
        maxLength={300}
      />
    </View>
  );
}

interface RiderRemittanceFieldsProps extends Omit<RemittanceVarianceFieldsProps, 'actual'> {
  amount: string;
  onChangeAmount: (value: string) => void;
}

export default function RiderRemittanceFields({
  expected,
  amount,
  onChangeAmount,
  note,
  onChangeNote,
}: RiderRemittanceFieldsProps) {
  return (
    <View style={styles.fields}>
      <Text style={styles.label}>Actual Cash Received (₱)</Text>
      <TextInput
        accessibilityLabel="Actual Cash Received (₱)"
        keyboardType="decimal-pad"
        value={amount}
        onChangeText={onChangeAmount}
        style={styles.input}
      />
      <RemittanceVarianceFields
        expected={expected}
        actual={parsePesoInput(amount)}
        note={note}
        onChangeNote={onChangeNote}
      />
    </View>
  );
}

export function RiderVariancePill({
  expected,
  variance,
  collected,
}: {
  expected: number;
  variance: number;
  collected?: boolean;
}) {
  if (variance === 0) return null;

  return (
    <View style={[styles.pill, (variance > 0 || collected) && styles.overage]}>
      <Text style={[styles.warning, (variance > 0 || collected) && styles.overageText]}>
        {variance < 0 ? '⚠️ Short ' : 'ℹ️ Over '}{formatPeso(Math.abs(variance))} (Exp {formatPeso(expected)})
        {collected ? ' • Collected' : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 6 },
  label: { color: '#44403C', fontSize: 13, fontWeight: '700' },
  input: {
    backgroundColor: '#FFFFFF',
    borderColor: '#D6D3D1',
    borderRadius: 8,
    borderWidth: 1,
    color: '#1C1917',
    fontSize: 15,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  variance: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
    borderRadius: 8,
    borderWidth: 1,
    gap: 6,
    padding: 10,
  },
  pill: { alignSelf: 'flex-start', backgroundColor: '#FEF3C7', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4 },
  warning: { color: '#92400E', fontSize: 12, fontWeight: '700' },
  overage: { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' },
  overageText: { color: '#1E40AF' },
});
