import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useCollectRiderShortageMutation } from '../../hooks/useManifest';
import { formatPeso } from '../../utils/riderRemittance';

const paymentMethods = ['Cash', 'GCash', 'Maya', 'Bank Transfer'] as const;

interface RiderShortageCollectionFormProps {
  orderId: number;
  riderName: string;
  shortageAmount: number;
  onClose: () => void;
  onCollected: () => void;
}

export default function RiderShortageCollectionForm({
  orderId,
  riderName,
  shortageAmount,
  onClose,
  onCollected,
}: RiderShortageCollectionFormProps) {
  const [paymentMethod, setPaymentMethod] = useState<(typeof paymentMethods)[number]>('Cash');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { mutateAsync: collectShortage, isPending } = useCollectRiderShortageMutation();

  const handleCollect = async () => {
    if (isPending) return;
    setError(null);
    try {
      await collectShortage({ orderId, paymentMethod, note: note.trim() || undefined });
      onCollected();
    } catch (err) {
      const response = err as { response?: { data?: { message?: string } } };
      setError(response.response?.data?.message || 'Could not record the rider shortage collection.');
    }
  };

  return (
    <View style={styles.form}>
      <Text style={styles.title}>Collect {formatPeso(shortageAmount)} from {riderName}</Text>
      <Text style={styles.label}>Payment method</Text>
      <View style={styles.methods}>
        {paymentMethods.map((method) => (
          <Pressable
            key={method}
            accessibilityRole="button"
            accessibilityState={{ selected: paymentMethod === method }}
            disabled={isPending}
            style={[styles.method, method === paymentMethod && styles.selectedMethod]}
            onPress={() => setPaymentMethod(method)}
          >
            <Text style={styles.label}>{method}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        accessibilityLabel="Collection Note"
        editable={!isPending}
        maxLength={300}
        onChangeText={setNote}
        placeholder="Collection note (optional)"
        placeholderTextColor="#78716C"
        style={styles.input}
        value={note}
      />
      {error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" style={styles.method} onPress={onClose} disabled={isPending}>
          <Text style={styles.label}>Cancel</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={styles.confirm} onPress={handleCollect} disabled={isPending}>
          {isPending
            ? <ActivityIndicator color="#FFFFFF" />
            : <Text style={styles.confirmText}>✓ Collect Shortage</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D', borderRadius: 12, borderWidth: 1, gap: 9, padding: 12 },
  title: { color: '#78350F', fontSize: 15, fontWeight: '800' },
  label: { color: '#44403C', fontSize: 13, fontWeight: '700' },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  method: { backgroundColor: '#FFFFFF', borderColor: '#D6D3D1', borderRadius: 8, borderWidth: 1, padding: 8 },
  selectedMethod: { backgroundColor: '#FEF3C7', borderColor: '#D97706' },
  input: { backgroundColor: '#FFFFFF', borderColor: '#D6D3D1', borderRadius: 8, borderWidth: 1, color: '#1C1917', padding: 9 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
  confirm: { backgroundColor: '#92400E', borderRadius: 8, justifyContent: 'center', minWidth: 135, padding: 9 },
  confirmText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', textAlign: 'center' },
  error: { color: '#B91C1C', fontWeight: '700' },
});
