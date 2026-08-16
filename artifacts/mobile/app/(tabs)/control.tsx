import React from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';

interface FeatureCard {
  icon: keyof typeof Feather.glyphMap;
  title: string;
  description: string;
  tag: string;
  tagColor: string;
}

export default function ControlScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { activeServer } = useServer();

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const features: FeatureCard[] = [
    {
      icon: 'terminal',
      title: 'Terminal',
      description:
        'Full SSH shell access to your server with command history, keyboard shortcuts and multi-session support.',
      tag: 'Task #4',
      tagColor: colors.blue,
    },
    {
      icon: 'folder',
      title: 'File Manager',
      description:
        'Browse the server filesystem, upload/download files, edit text files, and manage permissions.',
      tag: 'Task #4',
      tagColor: colors.blue,
    },
    {
      icon: 'activity',
      title: 'Log Viewer',
      description:
        'Tail and search system logs, application logs, and Docker container logs in real-time.',
      tag: 'Task #4',
      tagColor: colors.purple,
    },
  ];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.background,
            borderBottomColor: colors.border,
            paddingTop: topPad + 12,
          },
        ]}
      >
        <Text style={[styles.headerTitle, { color: colors.foreground }]}>
          Control
        </Text>
        {activeServer ? (
          <View
            style={[
              styles.serverPill,
              { backgroundColor: `${colors.primary}15`, borderColor: `${colors.primary}30` },
            ]}
          >
            <View
              style={[
                styles.dot,
                {
                  backgroundColor:
                    activeServer.status === 'ONLINE'
                      ? colors.primary
                      : colors.mutedForeground,
                },
              ]}
            />
            <Text
              style={[styles.serverPillText, { color: colors.primary }]}
              numberOfLines={1}
            >
              {activeServer.name}
            </Text>
          </View>
        ) : null}
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + 100 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Coming soon banner */}
        <View
          style={[
            styles.banner,
            {
              backgroundColor: `${colors.amber}10`,
              borderColor: `${colors.amber}30`,
            },
          ]}
        >
          <Feather name="clock" size={16} color={colors.amber} />
          <Text style={[styles.bannerText, { color: colors.amber }]}>
            These features are coming in the next release
          </Text>
        </View>

        <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
          Planned features
        </Text>

        {features.map((feat) => (
          <View
            key={feat.title}
            style={[
              styles.featureCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <View
              style={[
                styles.featureIconWrap,
                { backgroundColor: `${colors.blue}15`, borderColor: `${colors.blue}30` },
              ]}
            >
              <Feather name={feat.icon} size={22} color={colors.blue} />
            </View>
            <View style={styles.featureBody}>
              <View style={styles.featureTop}>
                <Text
                  style={[styles.featureTitle, { color: colors.foreground }]}
                >
                  {feat.title}
                </Text>
                <View
                  style={[
                    styles.featureTag,
                    { backgroundColor: `${feat.tagColor}15`, borderColor: `${feat.tagColor}30` },
                  ]}
                >
                  <Text
                    style={[styles.featureTagText, { color: feat.tagColor }]}
                  >
                    {feat.tag}
                  </Text>
                </View>
              </View>
              <Text
                style={[
                  styles.featureDesc,
                  { color: colors.mutedForeground },
                ]}
              >
                {feat.description}
              </Text>
            </View>
          </View>
        ))}

        {/* Connection info */}
        {!activeServer && (
          <View
            style={[
              styles.noServerCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <Feather name="info" size={18} color={colors.mutedForeground} />
            <Text
              style={[styles.noServerText, { color: colors.mutedForeground }]}
            >
              Select a server in the Servers tab to enable terminal access.
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerTitle: { fontFamily: 'Inter_700Bold', fontSize: 22, letterSpacing: -0.5 },
  serverPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: 160,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  serverPillText: { fontFamily: 'Inter_500Medium', fontSize: 12 },
  scroll: { padding: 16, gap: 12 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginBottom: 4,
  },
  bannerText: { fontFamily: 'Inter_500Medium', fontSize: 13, flex: 1, lineHeight: 18 },
  sectionLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: 4,
    marginBottom: 4,
  },
  featureCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  featureIconWrap: { width: 46, height: 46, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  featureBody: { flex: 1, gap: 6 },
  featureTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  featureTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  featureTag: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2 },
  featureTagText: { fontFamily: 'Inter_600SemiBold', fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  featureDesc: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 19 },
  noServerCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: 1, padding: 16, marginTop: 8 },
  noServerText: { fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 19, flex: 1 },
});
