import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useCreateQrSessionMutation, useStaffValidateQrMutation } from '../../hooks/useManifest';
import { calculateRemittanceVariance, formatPeso, parsePesoInput } from '../../utils/riderRemittance';
import RiderRemittanceFields from './RiderRemittanceFields';

interface RiderCashSettlementFormProps {
  orderId: number;
  expectedAmount: number;
  assignedRiderName?: string | null;
  supportExpenseLabel?: string | null;
  onClose: () => void;
  onSaved: () => void;
}

export default function RiderCashSettlementForm({
  orderId,
  expectedAmount,
  assignedRiderName,
  supportExpenseLabel,
  onClose,
  onSaved,
}: RiderCashSettlementFormProps) {
  const assignedRider = assignedRiderName?.trim();
  const [riderName, setRiderName] = useState(assignedRider?.toLowerCase() === 'unassigned' ? '' : assignedRider ?? '');
  const [actualCashReceived, setActualCashReceived] = useState(String(expectedAmount));
  const [varianceNote, setVarianceNote] = useState('');
  const [logSupportRiderExpense, setLogSupportRiderExpense] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { mutateAsync: createQrSession, isPending: isCreating } = useCreateQrSessionMutation();
  const { mutateAsync: validateQrSession, isPending: isValidating } = useStaffValidateQrMutation();
  const isPending = isCreating || isValidating;

  const handleSave = async () => {
    if (isPending) return;
    setError(null);

    const cleanRiderName = riderName.trim();
    if (!/\p{L}/u.test(cleanRiderName)) {
      setError('Enter a rider name containing letters.');
      return;
    }

    const actualAmountReceived = parsePesoInput(actualCashReceived);
    if (actualAmountReceived == null) {
      setError('Enter the actual cash received using up to two decimal places.');
      return;
    }

    try {
      const session = await createQrSession({
        orderId,
        hopStage: 'RiderToStaff',
        paymentMethod: 'Cash',
        expectedAmount,
      });
      await validateQrSession({
        token: session.token,
        manualOverrideRiderName: cleanRiderName,
        actualAmountReceived,
        varianceNote: calculateRemittanceVariance(actualAmountReceived, expectedAmount) !== 0
          ? varianceNote.trim() || undefined
          : undefined,
        logSupportRiderExpense: supportExpenseLabel ? logSupportRiderExpense : undefined,
      });
      onSaved();
    } catch (err) {
      const response = err as { response?: { data?: { message?: string } } };
      setError(response.response?.data?.message || 'Could not record the cash received.');
    }
  };

  return (
    <View style={styles.form}>
      <View style={styles.expected}>
        <Text style={styles.label}>Expected Net Remittance</Text>
        <Text style={styles.total}>{formatPeso(expectedAmount)}</Text>
      </View>
      <Text style={styles.label}>Rider Name</Text>
      <TextInput
        accessibilityLabel="Rider Name"
        value={riderName}
        onChangeText={setRiderName}
        style={styles.input}
        editable={!isPending}
      />
      <RiderRemittanceFields
        expected={expectedAmount}
        amount={actualCashReceived}
        onChangeAmount={setActualCashReceived}
        note={varianceNote}
        onChangeNote={setVarianceNote}
      />
      {supportExpenseLabel && (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: logSupportRiderExpense }}
          onPress={() => setLogSupportRiderExpense((enabled) => !enabled)}
          disabled={isPending}
        >
          <Text style={styles.label}>{logSupportRiderExpense ? '✓ ' : '□ '}{supportExpenseLabel}</Text>
        </Pressable>
      )}
      {error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" style={styles.cancel} onPress={onClose} disabled={isPending}>
          <Text style={styles.label}>Cancel</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={styles.confirm} onPress={handleSave} disabled={isPending}>
          {isPending
            ? <ActivityIndicator color="#FFFFFF" />
            : <Text style={styles.confirmText}>✓ Receive into Drawer</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { backgroundColor: '#FFFFFF', borderColor: '#D6D3D1', borderRadius: 10, borderWidth: 1, gap: 8, padding: 12 },
  expected: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between' },
  label: { color: '#44403C', fontSize: 13, fontWeight: '700' },
  total: { color: '#18181B', fontSize: 15, fontWeight: '800' },
  input: { backgroundColor: '#FFFFFF', borderColor: '#D6D3D1', borderRadius: 8, borderWidth: 1, color: '#18181B', padding: 9 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
  cancel: { backgroundColor: '#FFFFFF', borderColor: '#D6D3D1', borderRadius: 8, borderWidth: 1, padding: 8 },
  confirm: { backgroundColor: '#047857', borderRadius: 8, justifyContent: 'center', minWidth: 150, padding: 9 },
  confirmText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', textAlign: 'center' },
  error: { color: '#B91C1C', fontWeight: '700' },
});
