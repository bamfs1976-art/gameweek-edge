/* The website's own tokens (index.html :root and [data-theme="light"]), after the
   December 2026 contrast work. test/theme.test.ts fails if the two part company
   or if any pairing the app uses drops below WCAG AA. */
const dark = {
  bg: '#0a0c0f', surface: '#111418', raised: '#1a2026', border: '#2a323b',
  text: '#e8ecf1', text2: '#aab3be', text3: '#9ba5b1',
  green: '#00d26a', onGreen: '#0a0c0f', amber: '#f5a524', red: '#ff6163', pitch: '#0f3d27', pitchLine: '#1f5a3d', onPitch: '#e8ecf1',
};
const light: typeof dark = {
  bg: '#f4f6f8', surface: '#ffffff', raised: '#eef1f4', border: '#dde2e7',
  text: '#10171e', text2: '#4a5763', text3: '#55616e',
  green: '#0f6d3d', onGreen: '#ffffff', amber: '#8f5a12', red: '#b02a27', pitch: '#147e48', pitchLine: '#2f9160', onPitch: '#ffffff',
};
export type Theme = typeof dark;
export const themes = { dark, light };
