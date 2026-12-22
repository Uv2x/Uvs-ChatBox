// What a number box means, separate from the box so it can be tested.

export interface NumberRule {
  min?: number;
  max?: number;
  /** Allow fractions (default: whole numbers). */
  decimals?: boolean;
}

/** The value a typed text stands for, brought into range. Null when it is
 *  empty or not a number: keep the old value then. */
export function parseNumber(text: string, rule: NumberRule = {}): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  const whole = rule.decimals ? n : Math.round(n);
  return Math.min(rule.max ?? Infinity, Math.max(rule.min ?? -Infinity, whole));
}

/** Is the text already a valid value as typed ("3" on the way to "30" is
 *  not, when the minimum is 8)? */
export function isExactNumber(text: string, rule: NumberRule = {}): boolean {
  const n = parseNumber(text, rule);
  return n !== null && n === Number(text.trim());
}
