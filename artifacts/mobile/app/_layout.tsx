import React, { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ServerProvider } from '@/context/ServerContext';
import { setApiBaseUrl } from '@/lib/api';
import { useNotifications } from '@/hooks/useNotifications';

// Set API base URL immediately at module level
const domain = process.env.EXPO_PUBLIC_DOMAIN;
if (domain) {
  setApiBaseUrl(`https://${domain}`);
}

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      staleTime: 30_000,
    },
  },
});

/**
 * Redirect away from (auth) screens if somehow navigated there while
 * already authenticated. Never redirect TO login — the app opens directly.
 */
function AuthRedirect() {
  const { isAuthenticated, isLoading } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (isLoading) return;
    const inAuthGroup = segments[0] === '(auth)';
    // Only redirect authenticated users away from the old auth screens
    if (isAuthenticated && inAuthGroup) {
      router.replace('/(tabs)');
    }
  }, [isAuthenticated, isLoading, segments, router]);

  return null;
}

/**
 * Watches for mid-session token refresh failures. When both the refresh token
 * and all auto-login fallbacks are exhausted, this navigates the user to the
 * Settings screen with a "Session expired" notice so they can re-enter their
 * credentials — instead of silently seeing 401 errors on every tap.
 */
function SessionExpiredRedirect() {
  const { sessionExpired, clearSessionExpired, isLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isLoading || !sessionExpired) return;
    clearSessionExpired();
    router.push({ pathname: '/(tabs)/settings', params: { sessionExpired: '1' } });
  }, [sessionExpired, clearSessionExpired, isLoading, router]);

  return null;
}

function NotificationSetup() {
  const { isAuthenticated } = useAuth();
  useNotifications(isAuthenticated);
  return null;
}

function RootLayoutNav() {
  return (
    <>
      <AuthRedirect />
      <SessionExpiredRedirect />
      <NotificationSetup />
      <Stack screenOptions={{ headerBackTitle: 'Back', headerShown: false }}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="enroll"
          options={{ headerShown: false, presentation: 'modal' }}
        />
        {/* VM screens */}
        <Stack.Screen name="vms" options={{ headerShown: false }} />
        {/* Docker screens */}
        <Stack.Screen name="docker" options={{ headerShown: false }} />
        {/* System monitoring */}
        <Stack.Screen
          name="system"
          options={{
            headerShown: true,
            title: 'System Monitor',
            headerStyle: { backgroundColor: '#111827' },
            headerTintColor: '#F1F5F9',
            headerTitleStyle: { fontFamily: 'Inter_600SemiBold' },
          }}
        />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <GestureHandlerRootView style={{ flex: 1 }}>
            <KeyboardProvider>
              <AuthProvider>
                <ServerProvider>
                  <RootLayoutNav />
                </ServerProvider>
              </AuthProvider>
            </KeyboardProvider>
          </GestureHandlerRootView>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
