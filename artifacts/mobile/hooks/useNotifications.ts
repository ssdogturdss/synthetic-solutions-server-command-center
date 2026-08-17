/**
 * useNotifications — registers the device's Expo push token with the API server
 * and sets up notification tap handling for deep-linking.
 *
 * Call once from the root layout after authentication is ready.
 */
import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { api } from '@/lib/api';

// Show notifications even when the app is foregrounded
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export function useNotifications(isAuthenticated: boolean) {
  const router = useRouter();
  const registeredToken = useRef<string | null>(null);
  const tapListener = useRef<Notifications.EventSubscription | null>(null);
  const receiveListener = useRef<Notifications.EventSubscription | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;

    let cancelled = false;

    // Register push token
    (async () => {
      try {
        if (!Device.isDevice) return; // simulator — skip

        const { status: existing } = await Notifications.getPermissionsAsync();
        let status = existing;

        if (status !== 'granted') {
          const { status: asked } = await Notifications.requestPermissionsAsync();
          status = asked;
        }
        if (status !== 'granted') return; // user declined

        // Android notification channel
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('default', {
            name: 'Server Alerts',
            importance: Notifications.AndroidImportance.HIGH,
            vibrationPattern: [0, 250, 250, 250],
          });
        }

        const tokenData = await Notifications.getExpoPushTokenAsync();
        if (cancelled) return;

        const token = tokenData.data;
        if (registeredToken.current === token) return; // already registered this session
        registeredToken.current = token;

        await api.pushTokens.register(token);
      } catch {
        // Non-critical — app works fine without push notifications
      }
    })();

    // Notification tap handler (app backgrounded/closed → user taps notification)
    tapListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as {
        screen?: string;
        serverId?: number;
        dbJobId?: number;
      };
      if (!data?.screen) return;
      try {
        if (data.screen === 'server' && data.serverId) {
          router.push(`/(tabs)/servers`);
        } else if (data.screen === 'jobs' && data.serverId) {
          router.push(`/(tabs)/servers`);
        }
      } catch { /* ignore navigation errors */ }
    });

    // Foreground notification listener (just display — the handler above shows it)
    receiveListener.current = Notifications.addNotificationReceivedListener(() => {
      // Could badge-update here if needed
    });

    return () => {
      cancelled = true;
      tapListener.current?.remove();
      receiveListener.current?.remove();
    };
  }, [isAuthenticated, router]);
}
