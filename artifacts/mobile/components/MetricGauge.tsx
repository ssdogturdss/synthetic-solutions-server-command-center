import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';

interface Props {
  label: string;
  value: number; // 0–100
  unit?: string;
  color?: string;
  size?: number;
}

export function MetricGauge({
  label,
  value,
  unit = '%',
  color,
  size = 80,
}: Props) {
  const colors = useColors();
  const gaugeColor = color ?? colors.primary;
  const animValue = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(animValue, {
      toValue: value,
      duration: 600,
      useNativeDriver: false,
    }).start();
  }, [value, animValue]);

  const strokeWidth = size * 0.1;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clampedValue = Math.min(100, Math.max(0, value));

  // Determine color based on value
  const getColor = (v: number) => {
    if (color) return color;
    if (v >= 90) return colors.red;
    if (v >= 70) return colors.amber;
    return colors.primary;
  };

  const dynamicColor = getColor(clampedValue);

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      {/* Background ring */}
      <View
        style={[
          styles.ring,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: strokeWidth,
            borderColor: colors.border,
          },
        ]}
      />
      {/* Progress ring — top half */}
      <View
        style={[
          styles.progressClip,
          {
            width: size,
            height: size / 2,
            top: 0,
            overflow: 'hidden',
          },
        ]}
      >
        <View
          style={[
            styles.ring,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              borderWidth: strokeWidth,
              borderColor:
                clampedValue >= 50 ? dynamicColor : 'transparent',
              borderBottomColor: 'transparent',
            },
            clampedValue >= 50 && {
              transform: [
                {
                  rotate: `${((clampedValue - 50) / 50) * 180}deg`,
                },
              ],
            },
          ]}
        />
      </View>
      {/* Progress ring — bottom half */}
      <View
        style={[
          styles.progressClip,
          {
            width: size,
            height: size / 2,
            bottom: 0,
            overflow: 'hidden',
          },
        ]}
      >
        <View
          style={[
            styles.ring,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              borderWidth: strokeWidth,
              borderColor: dynamicColor,
              borderTopColor: 'transparent',
              bottom: 0,
              position: 'absolute',
            },
            clampedValue < 50 && {
              transform: [
                {
                  rotate: `${(clampedValue / 50) * 180 - 180}deg`,
                },
              ],
            },
          ]}
        />
      </View>

      {/* Center text */}
      <View style={styles.center}>
        <Text
          style={[
            styles.value,
            { color: dynamicColor, fontSize: size * 0.22 },
          ]}
        >
          {Math.round(clampedValue)}
          <Text style={[styles.unit, { fontSize: size * 0.14 }]}>
            {unit}
          </Text>
        </Text>
        <Text
          style={[
            styles.label,
            { color: colors.mutedForeground, fontSize: size * 0.14 },
          ]}
        >
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  ring: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  progressClip: {
    position: 'absolute',
    left: 0,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  value: {
    fontFamily: 'Inter_700Bold',
    letterSpacing: -1,
  },
  unit: {
    fontFamily: 'Inter_400Regular',
    letterSpacing: 0,
  },
  label: {
    fontFamily: 'Inter_500Medium',
    marginTop: 1,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
});
