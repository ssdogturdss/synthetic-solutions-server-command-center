import { Stack } from 'expo-router';

export default function AppsLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="new" />
      <Stack.Screen name="[id]" />
      <Stack.Screen name="deploy-progress" />
      <Stack.Screen name="templates" />
      <Stack.Screen name="template-deploy" />
    </Stack>
  );
}
