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
  assert.equal(d({ bold: 'bold', covers: 'first' }, 'a\nb'), 'a\ra\nb');
  assert.equal(d({ bold: 'bold', covers: 'rest' }, 'a\nb'), 'a\nb\rb');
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

test('rows break where VRChat breaks them, and no dash is left behind', () => {
  // As seen in the game: the first of these stayed on one row, the second not.
  const small = (t) => dist('shared', 'fontTransformer.js').transformFont(t, 'small-caps');
  assert.ok(ems(small('🎵 Take My Breath Away - Slowed')) <= ROW_EMS);
  assert.ok(ems(small('🎵 Take My Breath Away - Slowed -')) > ROW_EMS);
  const rows = (text, font = 'plain') =>
    dressed(text, { chatboxFont: font, bubbleLook: { glitch: 'light', covers: 'first' } })
      .text.split('\n')
      .map((r) => r.split('\r').pop());
  assert.deepEqual(rows('hi\n🎵 Take My Breath Away - Slowed - Orgavsm', 'small-caps').slice(1), [
    small('🎵 Take My Breath Away - Slowed'),
    small('- Orgavsm'),
  ]);
  // The dash itself would still fit here, the name after it not.
  assert.deepEqual(rows('A song with a longer name — Somebody'), [
    'A song with a longer name',
    '— Somebody',
  ]);
});

test('glitch is on every line, also when there is little room', () => {
  const text = '🎵 Listening to music\n🎵 Take My Breath Away - Slowed - Orgavsm\n22:57\n🔇 Muted';
  for (const chatboxFont of ['plain', 'small-caps']) {
    for (const glitch of ['light', 'medium', 'strong', 'broken', 'flicker']) {
      for (let step = 0; step < 4; step++) {
        const d = dressed(text, { chatboxFont, bubbleLook: { glitch } }, step);
        assert.ok(d.text.length <= 144, glitch);
        for (const row of d.text.split('\n')) {
          const layers = row.split('\r');
          const real = layers.pop();
          assert.equal(layers.length, 1, `${glitch}: ${row}`);
          // It starts where the words start, and is on at least the first ones.
          const ghost = layers[0].trimStart();
          assert.ok(ghost.length >= Math.min(4, real.length), ghost);
          if (!['broken', 'flicker'].includes(glitch)) assert.ok(real.startsWith(ghost), ghost);
        }
        assert.deepEqual(d.leftOut.slice(-1)[0] !== undefined, true);
      }
    }
  }
  // With room for all of it, it is on all of it.
  const d = dressed('good vibes\nall night', { bubbleLook: { glitch: 'strong' } });
  assert.deepEqual(d.leftOut, []);
  assert.equal(d.text.split('\r').length, 5);
});

const BUBBLES = {
  two: 'good vibes\nall night',
  yours: '🎵 Listening to music\n🎵 Take My Breath Away - Orgavsm\n22:57\n🔇 Muted',
  six: '🎵 Listening\n🎵 Midnight City\n🕐 22:57\n🔇 Muted\nCPU 18%\n📶 32ms',
};
/** For each row with words: how many layers lie under them. */
const layersPerRow = (sent) =>
  sent
    .split('\n')
    .filter((row) => /[\p{L}\p{N}]/u.test(row.split('\r').pop()))
    .map((row) => row.split('\r').length - 1);

test('a style is on every line or on none, never on the top one only', () => {
  const { bold, glitch, underline, overline, strike } = LAB_CHOICES;
  const styles = [];
  for (const [key, names] of Object.entries({ bold, glitch, underline, overline, strike })) {
    for (const id of Object.keys(names)) if (id !== 'off') styles.push({ [key]: id });
  }
  styles.push({ bold: 'bold', glitch: 'light' }, { bold: 'extra', underline: 'thin' });
  for (const [name, text] of Object.entries(BUBBLES)) {
    for (const chatboxFont of ['plain', 'small-caps', 'fullwidth']) {
      for (const style of styles) {
        for (const frame of ['none', 'round', 'paws', 'equalizer']) {
          for (const align of ['center', 'left']) {
            const look = { chatboxFont, bubbleLook: { ...style, frame, align } };
            const d = dressed(text, look);
            const why = `${name} ${JSON.stringify(look)}`;
            assert.equal(new Set(layersPerRow(d.text)).size, 1, why);
            // What is missing is named.
            if (layersPerRow(d.text)[0] === 0) assert.ok(d.gone.length > 0, why);
          }
        }
      }
    }
  }
});

test('every letter style fits on all of a usual bubble, with a frame too', () => {
  for (const bold of ['bold', 'extra', 'wide']) {
    for (const frame of ['none', 'round', 'equalizer', 'hearts']) {
      const look = { chatboxFont: 'small-caps', bubbleLook: { bold, frame } };
      const d = dressed(BUBBLES.yours, look);
      assert.deepEqual(d.gone, [], JSON.stringify(look));
      assert.ok(layersPerRow(d.text).every((n) => n > 0));
    }
  }
  // At least four letters, not only the emoji in front of them.
  const d = dressed(BUBBLES.six, { bubbleLook: { bold: 'bold', frame: 'round' } });
  for (const row of d.text.split('\n').filter((r) => r.includes('\r'))) {
    const [ghost, real] = row.split('\r');
    const count = (t) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length;
    assert.ok(count(ghost) >= Math.min(3, count(real)), row);
  }
});

test('no outfit or surprise styles the top line only', () => {
  for (const { name, look } of lab.LAB_OUTFITS) assert.equal(labConfig(look).covers, 'all', name);
  for (let i = 0; i < 50; i++) assert.equal(lab.surprise().covers, 'all');
  // 1.1.18 saved it under another name, often without the player knowing.
  assert.equal(labConfig({ apply: 'first', bold: 'bold' }).covers, 'all');
  assert.equal(labConfig({ covers: 'first' }).covers, 'first');
});

test('small caps goes together with the tone of voice, bold words and accents', () => {
  const at = (caps, text = 'Hello big World') =>
    dressed(text, { chatboxFont: 'small-caps', chatboxMarkdown: true, bubbleLook: { caps } }).text;
  assert.equal(at('typed'), 'ʜᴇʟʟᴏ ʙɪɢ ᴡᴏʀʟᴅ');
  assert.equal(at('lower'), 'ʜᴇʟʟᴏ ʙɪɢ ᴡᴏʀʟᴅ');
  assert.equal(at('upper'), 'HELLO BIG WORLD');
  assert.equal(at('title'), 'Hᴇʟʟᴏ Bɪɢ Wᴏʀʟᴅ');
  assert.equal(at('title', 'HELLO'), 'Hᴇʟʟᴏ');
  assert.equal(at('typed', '*big* _big_'), '𝗕𝗜𝗚 𝘉𝘐𝘎');
  assert.equal(at('typed', 'Café, straße'), 'ᴄᴀꜰÉ, sᴛʀᴀßᴇ');
});

test('wide letters break between words, and both sides still split', () => {
  const rows = (text, bubbleLook, chatboxFont = 'fullwidth') =>
    dressed(text, { chatboxFont, bubbleLook }).rows.map((r) => r.text);
  assert.deepEqual(rows('Listening to music all night', { bold: 'bold' }), [
    'Ｌｉｓｔｅｎｉｎｇ　ｔｏ',
    'ｍｕｓｉｃ　ａｌｌ　ｎｉｇｈｔ',
  ]);
  assert.match(rows('CPU | GPU', { align: 'spread' })[0], /^ＣＰＵ[\u2009\u3164]+ＧＰＵ$/);
  assert.match(
    rows('CPU | GPU', { align: 'spread', spacing: 'wide' }, 'plain')[0],
    /^C\u2009P\u2009U[\u2009\u3164]+G\u2009P\u2009U$/,
  );
});

test('no row gets too wide, also not lined up or with a double image', () => {
  const texts = [...Object.values(BUBBLES), 'mmmm mmmm mmmm mmm\nhi', TEXTS.usual, TEXTS.long];
  for (const text of texts) {
    for (const align of ['left', 'right', 'spread']) {
      for (const glitch of ['off', 'light', 'strong']) {
        const d = dressed(text, { bubbleLook: { align, glitch, bold: 'wide' } });
        for (const row of d.text.split('\n')) {
          for (const layer of row.split('\r')) {
            assert.ok(ems(layer) <= ROW_EMS + 1e-6, `${align} ${glitch} ${ems(layer)} ${layer}`);
          }
        }
      }
    }
  }
});

test('a message that would lose its look comes in pages that keep it', () => {
  const text = 'word '.repeat(26).trim();
  const look = { bubbleLook: { bold: 'bold', frame: 'round' } };
  const pages = pagesFor(text, look);
  assert.equal(pages.length, 2);
  for (const p of pages) assert.deepEqual(dressed(p, look).gone, []);
  assert.ok(Math.abs(pages[0].length - pages[1].length) < 30, 'about the same length');
  assert.equal(pagesFor(text, { bubbleLook: { ...look.bubbleLook, full: 'words' } }).length, 1);
  assert.equal(pagesFor(text, {}).length, 1);
  // Rows are counted, not only characters.
  const wide = { chatboxFont: 'fullwidth', bubbleLook: { bold: 'bold', frame: 'round' } };
  for (const p of pagesFor('word '.repeat(60).trim(), wide)) {
    const d = dressed(p, wide);
    assert.ok(d.rows.length <= 9);
    assert.deepEqual(d.gone, []);
  }
});

test('each pill trick: nothing is reported as cut off, and the keyboard gets none', async () => {
  for (const way of ['a', 'b', 'c']) {
    const pill = { enabled: true, way };
    assert.equal(fullness('good vibes\nall night', { pill }).lost, 0, way);
    assert.ok(fullness('x\n'.repeat(12), { pill }).lost > 0, way);
  }
  const m = new OscManager();
  const sent = [];
  m.writeChatbox = (x) => (sent.push(x.msg), Promise.resolve());
  m.setPill('a');
  await m.sendChatbox('hi', true, false);
  await m.sendChatbox('hi', false, false);
  assert.match(sent[0], /^hi\n\u0003/);
  assert.equal(sent[1], 'hi');
  m.close();
});
