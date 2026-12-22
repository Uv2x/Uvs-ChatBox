// Button text must be readable on every theme's accent, also a custom one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const { contrast, inkOn } = require(path.join(root, 'dist', 'shared', 'contrast.js'));

test('contrast follows the WCAG formula', () => {
  assert.equal(contrast('#000', '#ffffff'), 21);
  assert.equal(contrast('#777777', '#777777'), 1);
  assert.equal(contrast('red', '#ffffff'), 1, 'unknown colour');
});

test('every theme has readable text on its accent buttons', () => {
  const themes = fs
    .readFileSync(path.join(root, 'src/renderer/themes.ts'), 'utf8')
    .split(/\bid: '/);
  assert.ok(themes.length > 8);
  for (const t of themes.slice(1)) {
    const accent = /'--accent': '(#\w+)'/.exec(t)[1];
    const ink = /'--accent-ink': '(#\w+)'/.exec(t)?.[1] ?? inkOn(accent);
    assert.ok(contrast(ink, accent) >= 4.5, `${t.slice(0, 12)} ${contrast(ink, accent)}`);
  }
});

test('any custom accent gets readable text', () => {
  for (let i = 0; i < 4096; i += 7) {
    const c = `#${i.toString(16).padStart(3, '0')}`;
    assert.ok(contrast(inkOn(c), c) >= 4.3, c);
  }
});
