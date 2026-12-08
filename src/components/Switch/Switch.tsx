import React from 'react';
import {
  Pressable,
  StyleProp,
  StyleSheet,
  Switch as RNSwitch,
  View,
  ViewStyle,
} from 'react-native';
import { useTheme } from '@hooks/persisted';
import { ThemeColors } from '@theme/types';

export const getSwitchColors = (theme: ThemeColors) => ({
  checkedThumbColor: theme.onPrimary,
  checkedTrackColor: theme.primary,
  checkedBorderColor: theme.primary,
  uncheckedThumbColor: theme.outline,
  uncheckedTrackColor: theme.surfaceVariant,
  uncheckedBorderColor: theme.outline,
});

interface SwitchProps {
  accessible?: boolean;
  accessibilityLabel?: string;
  containerStyle?: StyleProp<ViewStyle>;
  value: boolean;
  onValueChange?: () => void;
  style?: StyleProp<ViewStyle>;
}

const Switch = ({
  accessible = true,
  accessibilityLabel,
  containerStyle,
  value,
  onValueChange,
  style,
}: SwitchProps) => {
  const theme = useTheme();

  return (
    <Pressable
      accessible={accessible}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={accessible ? 'switch' : undefined}
      accessibilityState={accessible ? { checked: value } : undefined}
      style={containerStyle}
      onPress={onValueChange}
    >
      {/* Display-only: the built-in switch renders the state but never
          handles touches itself, so the Pressable stays the single owner
          of the tap. The previous Compose-backed switch swallowed taps
          on real devices, so the press handler never fired. */}
      <View
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={[styles.track, style]}
      >
        <RNSwitch
          value={value}
          trackColor={{ false: theme.surfaceVariant, true: theme.primary }}
          thumbColor={value ? theme.onPrimary : theme.outline}
          ios_backgroundColor={theme.surfaceVariant}
        />
      </View>
    </Pressable>
  );
};

export default React.memo(Switch);

const styles = StyleSheet.create({
  // Reserve the MD3 switch footprint so rows don't jump before it measures.
  track: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    minWidth: 52,
  },
});
