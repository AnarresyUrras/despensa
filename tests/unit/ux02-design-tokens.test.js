import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const css = readFileSync(resolve('src/styles/design-tokens.css'), 'utf8');
const [lightCss, darkCss] = css.split(":root[data-theme='dark']");
const maps = [lightCss, darkCss].map(theme => new Map(Array.from(theme.matchAll(/--(color-[\w-]+):\s*(#[\da-f]{6});/gi),
  ([, name, value]) => [name, value])));

function luminance(hex) {
  const channels = [1, 3, 5].map(index => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe.each([['light', maps[0]], ['dark', maps[1]]])('UX-02/11 %s semantic design token contrast', (_theme, tokens) => {
  test.each([
    ['primary', 'on-primary', 4.5],
    ['muted', 'canvas', 4.5],
    ['pantry', 'pantry-surface', 4.5],
    ['freezer', 'freezer-surface', 4.5],
    ['shopping', 'shopping-surface', 4.5],
    ['offers', 'offers-surface', 4.5],
    ['expenses', 'expenses-surface', 4.5],
    ['cooking', 'cooking-surface', 4.5],
    ['success', 'success-surface', 4.5],
    ['warning', 'warning-surface', 4.5],
    ['danger', 'danger-surface', 4.5],
    ['info', 'info-surface', 4.5],
    ['control-border', 'surface', 3],
    ['control-border', 'canvas', 3],
    ['focus', 'canvas', 3],
    ['focus', 'surface', 3],
    ['primary', 'selected', 4.5],
    ['focus', 'on-primary', 4.5]
  ])('%s against %s meets %s:1', (foreground, background, minimum) => {
    const first = tokens.get(`color-${foreground}`);
    const second = tokens.get(`color-${background}`);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(contrast(first, second)).toBeGreaterThanOrEqual(minimum);
  });
});
