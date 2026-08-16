import { Stack } from 'expo-router';
import colors from '@/constants/colors';

export default function DockerLayout() {
  const c = colors.dark;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: c.card },
        headerTintColor: c.foreground,
        headerTitleStyle: { fontFamily: 'Inter_600SemiBold', fontSize: 17 },
        headerBackTitle: 'Back',
        contentStyle: { backgroundColor: c.background },
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Docker Control' }} />
    </Stack>
  );
}
