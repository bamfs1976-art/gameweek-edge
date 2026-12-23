import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { themes, type Theme } from '../src/tokens.ts';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('colours are the website’s', () => {
  const start = { dark: html.indexOf('--bg:#0a0c0f'), light: html.indexOf('--bg:#f4f6f8') };
  const names: [keyof Theme, string][] = [['bg', 'bg'], ['surface', 'surface'], ['raised', 'surface-3'], ['text', 'text'], ['text2', 'text-2'], ['text3', 'text-3'], ['green', 'green'], ['amber', 'amber'], ['red', 'red'], ['pitch', 'hero-a']];
  for (const mode of ['dark', 'light'] as const) {
    assert.ok(start[mode] > 0);
    const block = html.slice(start[mode] - 5, start[mode] + 6000);
    for (const [mine, theirs] of names) assert.equal(themes[mode][mine], new RegExp(`--${theirs}:(#[0-9a-f]{6})`).exec(block)![1], `${mode} ${mine}`);
  }
});
test('every text pairing passes WCAG AA', () => {
  for (const [mode, t] of Object.entries(themes)) {
    const pairs = (['text', 'text2', 'text3', 'green', 'amber', 'red'] as const).flatMap((ink) => (['bg', 'surface'] as const).map((on) => [ink, on] as [keyof Theme, keyof Theme]))
      .concat([['text', 'raised'], ['text2', 'raised'], ['text3', 'raised'], ['onGreen', 'green'], ['onPitch', 'pitch']]);
    for (const [ink, on] of pairs) assert.ok(ratio(t[ink], t[on]) >= 4.5, `${mode}: ${ink} on ${on} is ${ratio(t[ink], t[on]).toFixed(2)}`);
  }
});
