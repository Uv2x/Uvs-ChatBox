// Which text colour can be read on a coloured button.

/** Relative luminance (WCAG) of "#rgb" or "#rrggbb"; null for anything else. */
function luminance(hex: string): number | null {
  const m = /^#(?:([\da-f]{3})|([\da-f]{6}))$/i.exec(hex.trim());
  if (!m) return null;
  const full = m[2] ?? [...(m[1] ?? '')].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio, 1 to 21. 4.5 is the least that reads well. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  if (x === null || y === null) return 1;
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const DARK_INK = '#110e14';
const LIGHT_INK = '#ffffff';

/** Dark or white text, whichever reads better on `background`. */
export function inkOn(background: string): string {
  return contrast(DARK_INK, background) >= contrast(LIGHT_INK, background) ? DARK_INK : LIGHT_INK;
}
