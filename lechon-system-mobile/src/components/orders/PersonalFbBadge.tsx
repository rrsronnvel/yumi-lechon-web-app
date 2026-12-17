import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isPersonalFbOrder, type PersonalFbOrderLike } from '../../utils/personalFb';

export default function PersonalFbBadge({ source }: PersonalFbOrderLike) {
  if (!isPersonalFbOrder({ source })) return null;

  return (
    <View style={styles.badge}>
      <Text style={styles.text}>👤 PERSONAL FB</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: '#EDE9FE',
    borderColor: '#C4B5FD',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  text: {
    color: '#3B0764',
    fontSize: 9,
    fontWeight: '900',
  },
});
