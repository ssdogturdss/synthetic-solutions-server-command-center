/**
 * Dark terminal-inspired design tokens for Synthetic Solutions Command Center.
 * Both light and dark use the same dark theme — this is a control-room app.
 */

const terminalTheme = {
  text: '#F1F5F9',
  tint: '#22C55E',

  background: '#0A0E17',
  foreground: '#F1F5F9',

  card: '#111827',
  cardForeground: '#F1F5F9',

  primary: '#22C55E',
  primaryForeground: '#0A0E17',

  secondary: '#1E293B',
  secondaryForeground: '#94A3B8',

  muted: '#1E293B',
  mutedForeground: '#64748B',

  accent: '#10B981',
  accentForeground: '#F1F5F9',

  destructive: '#EF4444',
  destructiveForeground: '#F1F5F9',

  border: '#1E2D45',
  input: '#1A2540',

  // Extended palette
  surface: '#0F1724',
  surfaceRaised: '#162032',
  green: '#22C55E',
  blue: '#3B82F6',
  amber: '#F59E0B',
  red: '#EF4444',
  cyan: '#06B6D4',
  purple: '#8B5CF6',
};

const colors = {
  light: terminalTheme,
  dark: terminalTheme,
  radius: 10,
};

export default colors;
