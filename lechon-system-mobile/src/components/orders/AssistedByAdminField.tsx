import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSalesAdmins, useUpdateAssistedAdmin } from '../../hooks/useSalesAdmins';

export function AssistedByAdminField({
  value,
  onChange,
  onSaveCustom,
  disabled = false,
  label = 'Assisted by Admin',
}: {
  value: string;
  onChange: (value: string) => void;
  onSaveCustom?: (value: string) => void;
  disabled?: boolean;
  label?: string;
}) {
  const { data, isError } = useSalesAdmins();
  const [showOther, setShowOther] = useState(false);
  const [customName, setCustomName] = useState('');
  const admins = data?.filter((admin) => admin.isActive) ?? [];
  const currentName = value.trim().toLowerCase();
  const selected = admins.find((admin) =>
    [admin.name, ...(admin.aliasesCsv?.split(',') ?? [])].some(
      (name) => name.trim().toLowerCase() === currentName,
    ),
  );
  const otherSelected = Boolean(currentName && !selected);
  const showCustomInput = showOther || (otherSelected && !onSaveCustom);

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.chips}>
        {[{ id: 0, name: 'Unassigned', value: '' }, ...admins.map((admin) => ({
          id: admin.id, name: admin.name, value: admin.name,
        }))].map((chip) => {
          const active = chip.id === 0 ? !currentName : selected?.id === chip.id;
          return (
            <Pressable
              key={chip.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled }}
              style={[styles.chip, active && styles.activeChip]}
              disabled={disabled}
              onPress={() => {
                setShowOther(false);
                onChange(chip.value);
              }}
            >
              <Text style={[styles.chipText, active && styles.activeText]}>{chip.name}</Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showCustomInput, disabled }}
          disabled={disabled}
          style={[styles.chip, otherSelected && styles.activeChip]}
          onPress={() => {
            setCustomName(otherSelected ? value : '');
            setShowOther(true);
          }}
        >
          <Text style={[styles.chipText, otherSelected && styles.activeText]}>+ Other</Text>
        </Pressable>
      </View>
      {isError && <Text style={styles.chipText}>Roster unavailable. Use + Other to enter a name.</Text>}
      {showCustomInput && (
        <View style={styles.chips}>
          <TextInput
            accessibilityLabel="Other admin name"
            style={styles.input}
            editable={!disabled}
            maxLength={64}
            value={onSaveCustom ? customName : value}
            onChangeText={onSaveCustom ? setCustomName : onChange}
            placeholder="Other admin name"
            placeholderTextColor="#78716C"
          />
          {onSaveCustom && (
            <Pressable
              accessibilityRole="button"
              disabled={disabled || !customName.trim()}
              style={styles.chip}
              onPress={() => onSaveCustom(customName)}
            >
              <Text style={styles.chipText}>Save</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

export function QuickAssistedAdmin({ orderId, value, canEdit }: {
  orderId: number;
  value: string | null | undefined;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const mutation = useUpdateAssistedAdmin(orderId);
  const save = (name: string) => mutation.mutate(name.trim() || null, {
    onSuccess: () => setEditing(false),
    onError: () => Alert.alert('Could not update the assisting admin'),
  });

  if (editing) {
    return (
      <View style={styles.field}>
        <AssistedByAdminField label="Assisted By" value={value ?? ''} onChange={save} onSaveCustom={save} disabled={mutation.isPending} />
        <Pressable accessibilityRole="button" disabled={mutation.isPending} onPress={() => setEditing(false)}>
          <Text style={styles.action}>Cancel</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.field}>
      <Text style={styles.label}>Assisted By</Text>
      {canEdit ? (
        <Pressable accessibilityRole="button" accessibilityHint="Change assisting admin" onPress={() => setEditing(true)}>
          <Text style={styles.action}>{value?.trim() || 'Unassigned'}</Text>
        </Pressable>
      ) : (
        <Text style={styles.chipText}>{value?.trim() || 'Unassigned'}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: { fontSize: 12, fontWeight: '700', color: '#44403C' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  chip: { minHeight: 32, justifyContent: 'center', borderWidth: 1, borderColor: '#E7E5E4', backgroundColor: '#FAFAF9', borderRadius: 7, paddingHorizontal: 10, paddingVertical: 5 },
  activeChip: { backgroundColor: '#92400E', borderColor: '#92400E' },
  chipText: { fontSize: 12, fontWeight: '600', color: '#44403C' },
  activeText: { color: '#FFFFFF' },
  action: { fontSize: 13, fontWeight: '700', color: '#92400E', textDecorationLine: 'underline' },
  input: { minHeight: 36, minWidth: 130, flexGrow: 1, paddingHorizontal: 9, borderRadius: 7, borderWidth: 1, borderColor: '#D6D3D1', color: '#292524' },
});
