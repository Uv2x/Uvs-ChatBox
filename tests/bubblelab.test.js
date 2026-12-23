// Bubble Lab: styles, line-up and frames, inside VRChat's limits and never at
// the cost of a word.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = (...p) => require(path.join(__dirname, '..', 'dist', ...p));
const lab = dist('shared', 'bubbleLab.js');
const { dress, labConfig, labIsPlain, applyCaps, LAB_CHOICES, LAB_DEFAULT } = lab;
const { FRAMES, OWN_PLACES, ownEmoji } = dist('shared', 'frames.js');
const { ems, ROW_EMS } = dist('shared', 'textWidth.js');
const { fullness, pagesFor, dressed } = dist('shared', 'pages.js');
const { OscManager } = dist('main', 'osc.js');

const ROOM = { units: 144, lines: 9 };
const TEXTS = {
  short: 'hi',
  usual: '🕐 1:27 PM\n🎵 Some Song - Some Artist\nCPU 20% | GPU 45%\n📶 32ms',
  long: 'this is a rather long message that goes on for several rows of the bubble and has a few words '.trim(),
  full: 'word '.repeat(28).trim(),
  noSpaces: 'こんにちは世界'.repeat(8),
  lines: Array.from({ length: 9 }, (_, i) => `line ${i}`).join('\n'),
  gap: 'one\n\nthree',
  link: `https://example.com/${'a1'.repeat(30)}`,
};
/** The words of the last layer of each row: what is really read. */
const words = (sent) =>
  sent
    .split('\n')
    .map((row) => row.split('\r').pop())
    .join('')
    .replace(/[^\p{L}\p{N}%:|/.-]/gu, '')
    .replace(/\u3164/g, '');

const EMOJI = ['🐸', '💜🖤', '🌸🍓✨', '🧑‍❤️‍💋‍🧑🏳️‍🌈👩🏽‍🚀🇫🇷', '♥'];

/** Every single choice, and a pile of random mixes. */
function* looks() {
  for (const [key, names] of Object.entries(LAB_CHOICES)) {
    for (const id of Object.keys(names)) yield { [key]: id };
  }
  for (const frame of Object.keys(FRAMES)) yield { frame };
  for (const emoji of EMOJI) {
    for (const emojiPlace of Object.keys(OWN_PLACES)) yield { frame: 'own', emoji, emojiPlace };
  }
  let seed = 7;
  const pick = (list) => list[(seed = (seed * 48271) % 2147483647) % list.length];
  for (let i = 0; i < 1500; i++) {
    const s = {
      frame: pick(Object.keys(FRAMES)),
      emoji: pick(EMOJI),
      pair: pick([true, false]),
    };
    for (const [key, names] of Object.entries(LAB_CHOICES)) s[key] = pick(Object.keys(names));
    yield s;
  }
}

test('whatever the look, it fits and every word is still there', () => {
  let n = 0;
  for (const look of looks()) {
    // Capitals are set before this step (styleChatbox).
    const s = labConfig({ ...look, caps: 'typed' });
    for (const room of [ROOM, { units: 141, lines: 8 }]) {
      for (const [name, text] of Object.entries(TEXTS)) {
        if (text.length > room.units || text.split('\n').length > room.lines) continue;
        const d = dress(text, s, room, n++);
        const why = `${name} ${JSON.stringify(look)}`;
        assert.ok(d.text.length <= room.units, why);
        assert.ok(d.text.split('\n').length <= room.lines, why);
        assert.equal(d.rows.length, d.text.split('\n').length, why);
        assert.equal(words(d.text).replaceAll('|', ''), words(text).replaceAll('|', ''), why);
      }
    }
  }
});

test('nothing chosen changes nothing', () => {
  assert.ok(labIsPlain(LAB_DEFAULT));
  for (const text of [...Object.values(TEXTS), '', ' ', 'x'.repeat(300)]) {
    assert.equal(dress(text, LAB_DEFAULT, ROOM).text, text);
  }
});

test('bold is the same row again, lines lie under the text', () => {
  const d = (look, text = 'Hello') => dress(text, labConfig(look), ROOM).text;
  assert.equal(d({ bold: 'bold' }), 'Hello\rHello');
  assert.equal(d({ bold: 'extra' }), 'Hello\rHello\rHello');
  assert.match(d({ underline: 'thin' }), /^\u2009*＿+\rHello$/);
  assert.equal(d({ bold: 'bold', apply: 'first' }, 'a\nb'), 'a\ra\nb');
  assert.equal(d({ bold: 'bold', apply: 'rest' }, 'a\nb'), 'a\nb\rb');
  // Frames and dividers are not styled.
  assert.equal(d({ bold: 'bold', frame: 'lines' }, 'abcdefgh').split('\r').length, 2);
});

test('a layered row never gets wide enough to wrap', () => {
  const d = dress(TEXTS.long, labConfig({ bold: 'bold' }), { units: 400, lines: 9 });
  assert.ok(d.rows.length > 2);
  for (const r of d.rows) assert.ok(r.ems <= ROW_EMS, r.text);
});

test('left and right line up, spread puts two on a row', () => {
  const rows = (look, text) => dress(text, labConfig(look), ROOM).rows;
  for (const align of ['left', 'right']) {
    const [a, b] = rows({ align }, 'a much longer line\nshort');
    assert.ok(Math.abs(a.ems - b.ems) < 0.5, `${align}: ${a.ems} ${b.ems}`);
    assert.equal(b.text.startsWith('short'), align === 'left');
  }
  const [one, two] = rows({ align: 'left', firstLine: 'center' }, 'hi\na much longer line');
  assert.equal(one.text, 'hi');
  assert.equal(two.text, 'a much longer line');
  assert.equal(rows({ align: 'spread' }, 'CPU 20%\nGPU 45%').length, 1);
  assert.equal(rows({ align: 'spread', pair: false }, 'CPU 20%\nGPU 45%').length, 2);
  assert.match(
    rows({ align: 'spread', pair: false }, 'CPU | GPU')[0].text,
    /^CPU[\u2009\u3164]+GPU$/,
  );
});

test('when it is full, the least important goes first, and it says so', () => {
  const text = 'x'.repeat(10) + ' ' + 'y'.repeat(10);
  const all = { bold: 'extra', glitch: 'medium', underline: 'thin', frame: 'round', space: 'some' };
  const d = dress(text, labConfig(all), { units: 75, lines: 9 });
  assert.ok(
    d.leftOut.includes('heavier letters') && d.leftOut.includes('glitch'),
    d.leftOut.join(),
  );
  const none = dress('w'.repeat(144), labConfig(all), ROOM);
  assert.equal(none.text.replace(/\n/g, ''), 'w'.repeat(144));
  assert.ok(none.leftOut.includes('frame') && !none.leftOut.includes('part of the frame'));
});

test('each glitch is stronger than the one before, and the words stay readable', () => {
  const rowOf = (glitch, step = 0, text = 'Say hi to everyone') =>
    dress(text, labConfig({ glitch }), ROOM, step).text.split('\r');
  const shift = (layer) => ems(layer) - ems(layer.trimStart());
  const far = (glitch) => Math.max(...rowOf(glitch).slice(0, -1).map(shift));
  assert.ok(far('light') < far('medium') && far('medium') < far('strong'));
  assert.equal(rowOf('strong').length, 3);
  const [broken, words] = rowOf('broken');
  assert.equal(words, 'Say hi to everyone');
  assert.notEqual(broken.trim(), words);
  assert.deepEqual(rowOf('broken', 5), rowOf('broken'));
  // Flickering changes each time, but not in length.
  const steps = [0, 1, 2, 3, 4, 5].map((n) => rowOf('flicker', n).join('\r'));
  assert.equal(new Set(steps).size, 6);
  assert.equal(new Set(steps.map((t) => t.length)).size, 1);
  // A row as wide as the bubble: the double image must not wrap.
  for (const glitch of Object.keys(LAB_CHOICES.glitch)) {
    for (let step = 0; step < 6; step++) {
      const text = 'mmmm mmmm mmmm mmm';
      for (const layer of rowOf(glitch, step, text)) {
        assert.ok(ems(layer) <= ROW_EMS, `${glitch} ${ems(layer)}`);
      }
    }
  }
  // Saved before there was a choice.
  assert.equal(labConfig({ glitch: true }).glitch, 'medium');
  assert.equal(labConfig({ glitch: false }).glitch, 'off');
});

test('moving frames move and keep their size', () => {
  for (const [id, f] of Object.entries(FRAMES)) {
    const at = (step) => dress(TEXTS.usual, labConfig({ frame: id }), ROOM, step).text;
    const steps = Array.from({ length: 30 }, (_, i) => at(i));
    assert.equal(new Set(steps).size > 1, f.moves === true, id);
    assert.equal(new Set(steps.map((s) => s.length)).size, 1, id);
  }
});

test('capitals keep the length, also for letters without a capital', () => {
  assert.equal(applyCaps("it's a straße", 'upper'), "IT'S A STRAßE");
  assert.equal(applyCaps("hello it's ME", 'title'), "Hello It's ME");
  assert.equal(applyCaps('HeLLo', 'lower'), 'hello');
});

test('damaged settings become the normal look', () => {
  const bad = {
    align: 'constructor',
    bold: 5,
    frame: '__proto__',
    pair: 'yes',
    underline: 'thick',
  };
  assert.deepEqual(labConfig(bad), { ...LAB_DEFAULT, underline: 'thick' });
  assert.deepEqual(labConfig(undefined), LAB_DEFAULT);
});

test('pages of a long message keep their frame', () => {
  const look = { bubbleLook: labConfig({ frame: 'round' }) };
  const pages = pagesFor('word '.repeat(80).trim(), look);
  assert.ok(pages.length > 1);
  for (const p of pages) assert.match(dressed(p, look).text, /^╭─+╮\n[^]+\n╰─+╯$/);
});

test('the meter counts the styles too', () => {
  const plain = fullness('hello', {});
  const f = fullness('hello', { bubbleLook: { bold: 'bold', frame: 'lines' } });
  assert.equal(plain.units, 5);
  assert.equal(
    f.units,
    dressed('hello', { bubbleLook: { bold: 'bold', frame: 'lines' } }).text.length,
  );
  assert.equal(f.lines, 3);
  assert.equal(f.lost, 0);
  assert.ok(fullness('x\n'.repeat(12), { bubbleLook: { bold: 'bold' } }).lost > 0);
  assert.ok(ems('WWW') > ems('iii'));
});

test('sending: styled in the chatbox, bare in the keyboard, empty stays empty', async () => {
  const m = new OscManager();
  const sent = [];
  m.writeChatbox = (x) => (sent.push(x.msg), Promise.resolve());
  m.setLook(labConfig({ bold: 'bold', caps: 'upper', frame: 'blink' }));
  await m.sendChatbox('hi', true, false);
  await m.sendChatbox('hi', true, false);
  await m.sendChatbox('hi', false, false);
  await m.sendChatbox('', true, false);
  assert.match(sent[0], /HI\r.*HI/);
  assert.notEqual(sent[0], sent[1]);
  assert.equal(sent[2], 'HI');
  assert.equal(sent[3], '');
  m.close();
});

test('every outfit is different and really changes something', () => {
  const { LAB_OUTFITS, LAB_SAMPLE } = lab;
  const seen = LAB_OUTFITS.map(({ look }) => dressed(LAB_SAMPLE, { bubbleLook: look }).text);
  assert.equal(new Set(seen).size, LAB_OUTFITS.length);
  assert.equal(new Set(LAB_OUTFITS.map((o) => o.name)).size, LAB_OUTFITS.length);
  for (const { name, look } of LAB_OUTFITS) {
    assert.deepEqual(labConfig(look), { ...LAB_DEFAULT, ...look }, name);
    assert.deepEqual(dressed('good vibes\nall night', { bubbleLook: look }).leftOut, [], name);
  }
});

test('a surprise is always a real, readable outfit', () => {
  let seed = 3;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const all = Array.from({ length: 300 }, () => lab.surprise(random));
  for (const look of [...all, lab.surprise(() => 0), lab.surprise(() => 0.999999)]) {
    assert.deepEqual(labConfig(look), look);
    assert.notEqual(look.frame, 'none');
    assert.ok(['off', 'light'].includes(look.glitch));
  }
  assert.ok(new Set(all.map((l) => JSON.stringify(l))).size > 200);
});

test('a look from the first test build is kept', () => {
  assert.equal(labConfig({ glitch: true, frame: 'round' }).frame, 'round');
});

test('your own emoji: whole ones, at most four, and nothing that breaks a row', () => {
  assert.deepEqual(ownEmoji(' 🐸 💜\n'), ['🐸', '💜']);
  assert.deepEqual(ownEmoji('🇫🇷🇯🇵❤️‍🔥👩🏽‍🚀1️⃣'), ['🇫🇷', '🇯🇵', '❤️‍🔥', '👩🏽‍🚀']);
  assert.deepEqual(ownEmoji('\r\n\u3164\u200b\u202e\u0003 '), []);
  assert.deepEqual(ownEmoji('a' + '\u0301'.repeat(12) + '🐸'), ['🐸']);
  assert.equal(labConfig({ emoji: '\r\n' }).emoji, LAB_DEFAULT.emoji);
  assert.equal(labConfig({ emoji: 5 }).emoji, LAB_DEFAULT.emoji);
  assert.equal(labConfig({ emoji: '🐸 🐸' }).emoji, '🐸🐸');
});

test('your own emoji go where you put them', () => {
  const rows = (emoji, emojiPlace, step = 0) =>
    dress('good vibes', labConfig({ frame: 'own', emoji, emojiPlace }), ROOM, step).text.split(
      '\n',
    );
  assert.match(rows('🐸', 'corners').join('\n'), /^🐸 ─+ 🐸\ngood vibes\n🐸 ─+ 🐸$/);
  assert.match(rows('💜🖤', 'corners').join('\n'), /^💜 ─+ 🖤\ngood vibes\n🖤 ─+ 💜$/);
  assert.match(rows('🌸🍓✨🌙', 'corners').join('\n'), /^🌸 ─+ 🍓\ngood vibes\n✨ ─+ 🌙$/);
  assert.deepEqual(rows('💜🖤', 'sides'), ['💜 good vibes 🖤']);
  assert.deepEqual(rows('💜🖤', 'around'), ['💜🖤', '💜 good vibes 🖤', '🖤💜']);
  assert.match(rows('💜🖤', 'rows')[0], /^(💜🖤)+💜?$/u);
  const walk = [0, 1, 2].map((n) => rows('🐸', 'walk', n)[0]);
  assert.equal(new Set(walk).size, 3);
  for (const w of walk) assert.match(w, /^─*🐸─*$/u);
  assert.ok(lab.labMoves(labConfig({ frame: 'own', emojiPlace: 'walk' })));
  assert.ok(!lab.labMoves(labConfig({ frame: 'own', emojiPlace: 'rows' })));
});

test('pages of a long message keep a frame of your own emoji', () => {
  for (const emojiPlace of Object.keys(OWN_PLACES)) {
    const look = { bubbleLook: labConfig({ frame: 'own', emoji: '🐸💜', emojiPlace }) };
    for (const p of pagesFor('word '.repeat(80).trim(), look)) {
      const d = dressed(p, look);
      assert.ok(!d.leftOut.includes('frame'), emojiPlace);
      assert.match(d.text, /🐸/u, emojiPlace);
    }
  }
});

test('pages of a long message keep every ready-made frame too', () => {
  for (const frame of Object.keys(FRAMES)) {
    const look = { bubbleLook: labConfig({ frame }) };
    for (const p of pagesFor('word '.repeat(80).trim(), look)) {
      assert.ok(!dressed(p, look).leftOut.includes('frame'), frame);
    }
  }
});
