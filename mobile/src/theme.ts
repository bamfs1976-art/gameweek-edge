import { useColorScheme } from 'react-native';

/* The website's own tokens (index.html :root and [data-theme="light"]). */
const dark = {
  bg: '#0a0c0f', surface: '#111418', raised: '#1a2026', border: '#2a323b',
  text: '#e8ecf1', text2: '#aab3be', text3: '#8d97a3',
  green: '#00d26a', onGreen: '#0a0c0f', amber: '#f5a524', red: '#ff4d4f', pitch: '#0f3d27', pitchLine: '#1f5a3d', onPitch: '#e8ecf1',
};
const light: typeof dark = {
  bg: '#f4f6f8', surface: '#ffffff', raised: '#eef1f4', border: '#dde2e7',
  text: '#10171e', text2: '#586673', text3: '#626f7d',
  green: '#147e48', onGreen: '#ffffff', amber: '#8f5a12', red: '#c93834', pitch: '#147e48', pitchLine: '#2f9160', onPitch: '#ffffff',
};
export type Theme = typeof dark;
export const useTheme = (): Theme => (useColorScheme() === 'light' ? light : dark);
export const themes = { dark, light };
