/**
 * Template gallery screen — browse and pick a pre-built app to deploy.
 */
import React, { useState, useMemo } from 'react';
import {
  View, Text, TouchableOpacity, FlatList, StyleSheet, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { useServer } from '@/context/ServerContext';
import { api } from '@/lib/api';
import type { AppTemplate } from '@/lib/api';

const CATEGORY_LABELS: Record<string, string> = {
  cms: 'CMS',
  automation: 'Automation',
  storage: 'Storage',
  monitoring: 'Monitoring',
  security: 'Security',
  dev: 'Dev Tools',
  productivity: 'Productivity',
};

const ALL = 'all';

function TemplateCard({
  template,
  onPress,
  colors,
}: {
  template: AppTemplate;
  onPress: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
      onPress={onPress}
      activeOpacity={0.75}
    >
      <View style={[styles.cardIconWrap, { backgroundColor: `${template.color}18`, borderColor: `${template.color}30` }]}>
        <Text style={styles.cardEmoji}>{template.emoji}</Text>
      </View>
      <View style={styles.cardBody}>
        <View style={styles.cardTitleRow}>
          <Text style={[styles.cardName, { color: colors.foreground }]}>{template.name}</Text>
          <View style={[styles.categoryChip, { backgroundColor: `${template.color}18`, borderColor: `${template.color}35` }]}>
            <Text style={[styles.categoryText, { color: template.color }]}>
              {CATEGORY_LABELS[template.category] ?? template.category}
            </Text>
          </View>
        </View>
        <Text style={[styles.cardTagline, { color: colors.foreground }]} numberOfLines={1}>
          {template.tagline}
        </Text>
        <Text style={[styles.cardImage, { color: colors.mutedForeground }]} numberOfLines={1}>
          {template.dockerImage}
        </Text>
      </View>
      <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
    </TouchableOpacity>
  );
}

export default function TemplatesScreen() {
  const colors = useColors();
  const router = useRouter();
  const { activeServer } = useServer();
  const [activeCategory, setActiveCategory] = useState<string>(ALL);

  const { data: templates, isLoading } = useQuery({
    queryKey: ['templates'],
    queryFn: () => api.templates.list(),
    staleTime: 5 * 60_000,
  });

  const categories = useMemo(() => {
    if (!templates) return [];
    const seen = new Set<string>();
    templates.forEach((t) => seen.add(t.category));
    return [ALL, ...Array.from(seen)];
  }, [templates]);

  const filtered = useMemo(() => {
    if (!templates) return [];
    if (activeCategory === ALL) return templates;
    return templates.filter((t) => t.category === activeCategory);
  }, [templates, activeCategory]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="arrow-left" size={20} color={colors.foreground} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={[styles.headerTitle, { color: colors.foreground }]}>Template Gallery</Text>
          <Text style={[styles.headerSub, { color: colors.mutedForeground }]}>
            Deploy in one tap
          </Text>
        </View>
      </View>

      {/* Category filter chips */}
      {!!categories.length && (
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={categories}
          keyExtractor={(c) => c}
          contentContainerStyle={styles.chips}
          renderItem={({ item: cat }) => {
            const active = cat === activeCategory;
            return (
              <TouchableOpacity
                style={[
                  styles.chip,
                  active
                    ? { backgroundColor: colors.primary, borderColor: colors.primary }
                    : { backgroundColor: 'transparent', borderColor: colors.border },
                ]}
                onPress={() => setActiveCategory(cat)}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? '#000' : colors.mutedForeground },
                  ]}
                >
                  {cat === ALL ? 'All' : (CATEGORY_LABELS[cat] ?? cat)}
                </Text>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(t) => t.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <TemplateCard
              template={item}
              colors={colors}
              onPress={() =>
                router.push({
                  pathname: '/apps/template-deploy',
                  params: { templateId: item.id },
                })
              }
            />
          )}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={[styles.emptyText, { color: colors.mutedForeground }]}>
                No templates in this category
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, gap: 12,
  },
  backBtn: { padding: 2 },
  headerText: { flex: 1 },
  headerTitle: { fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  headerSub: { fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 1 },
  chips: { paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, borderWidth: 1 },
  chipText: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  list: { padding: 16, gap: 10 },
  card: {
    flexDirection: 'row', alignItems: 'center',
    borderRadius: 14, borderWidth: 1, padding: 14, gap: 12,
  },
  cardIconWrap: {
    width: 50, height: 50, borderRadius: 14,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
  cardEmoji: { fontSize: 26 },
  cardBody: { flex: 1, gap: 3 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardName: { fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  cardTagline: { fontFamily: 'Inter_500Medium', fontSize: 13 },
  cardImage: { fontFamily: 'Inter_400Regular', fontSize: 11 },
  categoryChip: {
    paddingHorizontal: 7, paddingVertical: 2, borderRadius: 5, borderWidth: 1,
  },
  categoryText: { fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyText: { fontFamily: 'Inter_400Regular', fontSize: 14 },
});
