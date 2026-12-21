import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { getScheduleWarning } from '../../utils/scheduleGuardHelper';

type ScheduleWarning = ReturnType<typeof getScheduleWarning>;

export function confirmScheduleWarning(warning: ScheduleWarning): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert('⚠️ AM/PM Check', warning.confirmation, [
      { text: 'Go Back', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Save Schedule', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

export function ScheduleGuardWarning({ warning, onSwitch }: {
  warning: ScheduleWarning;
  onSwitch: (fix: NonNullable<ScheduleWarning['fix']>) => void;
}) {
  const fix = warning.fix;
  if (!fix) return null;

  return (
    <View accessibilityLiveRegion="polite" style={styles.card}>
      <Text style={styles.heading}>{warning.isPreviousDayDeparture ? '⚠️ AM/PM CHECK' : '⚠️ UNUSUAL HOUR (AM/PM CHECK)'}</Text>
      <Text style={styles.message}>{warning.message}</Text>
      <Pressable accessibilityRole="button" onPress={() => onSwitch(fix)} style={styles.button}>
        <Text style={styles.heading}>☀️ Switch to {fix.label}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 2, borderColor: '#F59E0B', backgroundColor: '#FFFBEB', borderRadius: 10, padding: 12, gap: 6 },
  heading: { color: '#78350F', fontWeight: '800', fontSize: 13 },
  message: { color: '#78350F', fontSize: 13 },
  button: { alignSelf: 'flex-start', borderColor: '#F59E0B', borderWidth: 1, borderRadius: 6, backgroundColor: '#FFF', padding: 8 },
});
