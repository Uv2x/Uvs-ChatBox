// The look stays the same while lyrics, statuses and other lines take turns.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = (...p) => require(path.join(__dirname, '..', 'dist', ...p));
const { SteadyLook, shorten, levelIn, pagesLevel, LOOK_HOLD_MS } = dist('shared', 'steadyLook.js');
const { LAB_OUTFITS, labConfig, LAB_CHOICES } = dist('shared', 'bubbleLab.js');
const { FRAMES } = dist('shared', 'frames.js');
const { dressed, pagesFor, wholeLines } = dist('shared', 'pages.js');

const TITLE = 'Midnight City (Extended Night Drive Version)';
const LYRICS = [
  'Oh',
  'I still see your face',
  'And I was running through the city lights alone tonight',
  'We could be heroes',
  'Never gonna let the morning take you away from me again, my love',
];
for (let n = 1; n < 60; n += 9) LYRICS.push('la mi WO '.repeat(9).slice(0, n).trim());
const PINS = [
  '🌙 Night owl',
  '💜 come say hi, i do not bite (much)',
  'AFK soon, back in ten minutes',
];
const TAILS = ['', '\n🕐 10:42 PM', '\n🕐 10:42 PM | 📶 32ms\nCPU 18% | GPU 41%'];

/** A few minutes of live updates: what is sent, and how it looks. */
function play(look, tail, opts = {}) {
  const steady = new SteadyLook();
  const out = [];
  for (let i = 0; i < 36; i++) {
    const typed = PINS[(i + Math.floor(i / LYRICS.length)) % PINS.length];
    const lyric = LYRICS[i % LYRICS.length];
    const text = `${typed}\n🎵 ${TITLE} - M83\n♪ ${lyric}${tail}`;
    const live = {
      text,
      typed,
      turns: PINS,
      song: [TITLE, 'M83'],
      lyrics: [`♪ ${lyric}`],
      ...opts,
    };
    const sent = steady.settle(live, look, i * 3000);
    const level = steady.levelFor(look);
    const d = dressed(sent, look, i, level);
    out.push({ sent, level, d, typed, lyric, whole: text });
  }
  return out;
}

const looks = [
  ...LAB_OUTFITS.slice(1).map((o) => o.look),
  ...Object.keys(FRAMES).map((frame) => ({ frame, bold: 'bold' })),
  ...Object.keys(LAB_CHOICES.glitch).map((glitch) => ({ glitch, underline: 'thin' })),
  { align: 'left', bold: 'extra', space: 'some', divider: 'all' },
];

for (const chatboxFont of ['plain', 'small-caps', 'fullwidth']) {
  test(`${chatboxFont}: the look never changes while lyrics and statuses take turns`, () => {
    for (const bubbleLook of looks) {
      for (const tail of chatboxFont === 'plain' ? TAILS : TAILS.slice(1, 2)) {
        const look = { chatboxFont, bubbleLook };
        const all = play(look, tail);
        const why = JSON.stringify([look, tail]);
        const seen = new Set(all.map((x) => JSON.stringify([x.d.level, x.d.leftOut])));
        assert.equal(seen.size, 1, `${why} ${[...seen].join(' ')}`);
        for (const x of all) {
          assert.ok(x.d.text.length <= 144 && x.d.rows.length <= 9, why);
          assert.ok(x.sent.startsWith(`${x.typed}\n`), 'what you type is never cut');
        }
        // The song's name doesn't blink either.
        assert.equal(new Set(all.map((x) => x.sent.split('\n')[1])).size, 1, why);
      }
    }
  });
}

test('without it, the same text did change its look', () => {
  const look = { bubbleLook: { frame: 'round', bold: 'bold' } };
  const seen = new Set(play(look, '').map((x) => dressed(x.whole, look).leftOut.join()));
  assert.ok(seen.size > 1);
});

test('"simplify the look" keeps every word and settles down', () => {
  for (const bubbleLook of looks) {
    const look = { bubbleLook: { ...bubbleLook, full: 'words' } };
    const all = play(look, TAILS[1]);
    for (const x of all) assert.equal(x.sent, x.whole);
    // Once every line was seen, nothing changes any more.
    const later = all.slice(12).map((x) => JSON.stringify(x.d.level));
    assert.equal(new Set(later).size, 1, JSON.stringify(look));
  }
});

test('the full look comes back once there has been room for a while', () => {
  const steady = new SteadyLook();
  const look = { bubbleLook: { bold: 'extra' } };
  const at = (text, ms) => (steady.settle({ text, typed: '' }, look, ms), steady.levelFor(look));
  assert.equal(at('hi', 0).layers, 0);
  const less = at('word '.repeat(20).trim(), 1000).layers;
  assert.ok(less > 0);
  assert.equal(at('hi', LOOK_HOLD_MS).layers, less);
  assert.equal(at('hi', LOOK_HOLD_MS + 1000).layers, 0);
});

test('a new look starts fresh, and an old level is not used for it', () => {
  const steady = new SteadyLook();
  const one = { bubbleLook: { bold: 'extra' } };
  const two = { bubbleLook: { bold: 'extra', caps: 'upper' } };
  steady.settle({ text: 'word '.repeat(20).trim(), typed: '' }, one, 0);
  const old = steady.levelFor(one);
  assert.ok(old.layers > 0);
  assert.equal(steady.levelFor(two), undefined);
  assert.equal(levelIn(old, two), undefined);
  steady.settle({ text: 'hi', typed: '' }, two, 1);
  assert.equal(steady.levelFor(two).layers, 0);
});

test('something shown for a moment leaves the look of the rest alone', () => {
  const steady = new SteadyLook();
  const look = { bubbleLook: { bold: 'bold' } };
  const small = { text: 'hi', typed: 'hi' };
  const before = steady.settle(small, look, 0) && steady.levelFor(look);
  const game = 'word '.repeat(25).trim();
  assert.equal(steady.settle({ text: game, typed: game, passing: true }, look, 1), game);
  assert.ok(steady.levelFor(look).layers > 0);
  steady.settle(small, look, 2);
  assert.deepEqual(steady.levelFor(look), before);
});

test('a page of a long message keeps its frame, the lines under it make room', () => {
  const look = { bubbleLook: { frame: 'round' } };
  const steady = new SteadyLook();
  const pages = pagesFor('word '.repeat(80).trim(), look);
  assert.ok(pages.length > 1);
  pages.forEach((typed, i) => {
    const text = wholeLines(`${typed}\n🕐 10:42 PM\nCPU 18% | GPU 41%\n📶 32ms`, look);
    const sent = steady.settle({ text, typed, pages }, look, i * 4000);
    assert.ok(sent.startsWith(typed));
    assert.deepEqual(dressed(sent, look, 0, steady.levelFor(look)).leftOut, []);
  });
});

test('no look, no change: also with a font or capitals', () => {
  const steady = new SteadyLook();
  const text = `a\n🎵 ${TITLE}\n♪ ${'word '.repeat(20)}`;
  for (const look of [
    {},
    { chatboxFont: 'fullwidth' },
    { bubbleLook: labConfig({ caps: 'upper' }) },
  ]) {
    assert.equal(steady.settle({ text, typed: 'a', song: [TITLE] }, look), text);
    assert.equal(steady.levelFor(look), undefined);
  }
});

test('shortened between words, with whole emoji', () => {
  assert.equal(shorten('hello', 5), 'hello');
  assert.equal(shorten('♪ And I was running through the city', 28), '♪ And I was running through…');
  assert.equal(shorten('Supercalifragilistic', 10), 'Supercali…');
  assert.equal(shorten('👩🏽‍🚀👩🏽‍🚀👩🏽‍🚀', 2), '👩🏽‍🚀…');
  assert.equal(shorten('Night Drive - Extended', 15), 'Night Drive…');
});

/** What a few minutes of these texts look like: each different level once. */
function levels(list, look, extra = {}) {
  const steady = new SteadyLook();
  const seen = new Set();
  list.forEach((live, i) => {
    const sent = steady.settle({ ...live, ...extra }, look, i * 3000);
    const level = steady.levelFor(look);
    for (const step of [0, 1, 2, 3, 4, 5]) {
      const d = dressed(sent, look, step, level);
      assert.ok(d.text.length <= 144 && d.rows.length <= 9, sent);
      seen.add(JSON.stringify([d.level, d.gone]));
    }
  });
  return [...seen];
}
const LOOKS = [
  { bold: 'bold' },
  { glitch: 'flicker' },
  { frame: 'round', bold: 'bold' },
  { underline: 'thin', overline: 'thin' },
  { spacing: 'wide', glitch: 'light' },
  { align: 'left', bold: 'bold' },
  { align: 'spread', divider: 'first', dividerLine: 'dashed' },
];

test('Japanese and Korean lyrics do not change the look', () => {
  const sung = {
    夜に駆ける: [
      '沈むように溶けてゆくように',
      '二人だけの空が広がる夜に',
      'さよならだけだった',
      'その一言で全てが分かった日が沈み出した空と君の姿',
    ],
    봄날: [
      '보고 싶다',
      '이렇게 말하니까 더 보고 싶다',
      '너희 사진을 보고 있어도 보고 싶다 너무 야속한 시간 나는 우리가 밉다',
    ],
  };
  for (const bubbleLook of LOOKS) {
    for (const [title, lines] of Object.entries(sung)) {
      const list = Array.from({ length: 24 }, (_, i) => {
        const lyric = `♪ ${lines[i % lines.length]}`;
        return {
          text: `🌙 Night owl\n🎵 ${title} — Artist\n${lyric}\n🕐 22:57`,
          typed: '🌙 Night owl',
          song: [title, 'Artist'],
          lyrics: [lyric],
        };
      });
      const seen = levels(list, { bubbleLook });
      assert.equal(seen.length, 1, `${JSON.stringify(bubbleLook)} ${title} ${seen.join(' ')}`);
    }
  }
});

test('romaji and a translation are part of the lyric: they get shorter, the look stays', () => {
  const look = { bubbleLook: { frame: 'round', bold: 'bold' } };
  const steady = new SteadyLook();
  const lyrics = [
    '♪ 沈むように溶けてゆくように',
    'shizumu you ni tokete yuku you ni',
    'Like sinking, like melting away, the sky for just the two of us spreads out',
  ];
  const text = ['🌙 Night owl', '🎵 夜に駆ける — YOASOBI', ...lyrics, '🕐 22:57'].join('\n');
  const song = ['夜に駆ける', 'YOASOBI'];
  const sent = steady.settle({ text, typed: '🌙 Night owl', song, lyrics }, look, 0);
  const d = dressed(sent, look, 0, steady.levelFor(look));
  assert.ok(d.text.length <= 144 && d.rows.length <= 9);
  assert.deepEqual(d.gone, []);
  assert.ok(sent.endsWith('🕐 22:57'));
});

test('a long pin does not take the styles away from the short ones', () => {
  const look = { bubbleLook: { bold: 'bold' } };
  const long = 'word '.repeat(60).trim();
  const pages = pagesFor(long, look);
  const turns = ['🌙 Night owl', 'come say hi'];
  const steady = new SteadyLook();
  const at = [];
  let ms = 0;
  for (let round = 0; round < 4; round++) {
    for (const typed of turns) {
      steady.settle({ text: `${typed}\n🕐 22:57`, typed, turns }, look, (ms += 5000));
      at.push(JSON.stringify(steady.levelFor(look)));
    }
    const levels = pages.map((typed) => {
      steady.settle({ text: typed, typed, turns, pages }, look, (ms += 5000));
      return JSON.stringify(steady.levelFor(look));
    });
    assert.equal(new Set(levels).size, 1, 'all pages look the same');
  }
  assert.equal(new Set(at).size, 1, at.join(' '));
  assert.equal(JSON.parse(at[0]).layers, 0);
});

test('the pages of a message that is not pinned look the same, from the first one', () => {
  for (const bubbleLook of LOOKS) {
    const look = { bubbleLook };
    const pages = pagesFor('word '.repeat(50).trim(), look);
    const first = pagesLevel(pages, look);
    const steady = new SteadyLook();
    for (const typed of pages) {
      steady.settle({ text: typed, typed, pages, passing: true }, look, 0);
      assert.deepEqual(steady.levelFor(look), first);
      assert.deepEqual(dressed(typed, look, 0, first).level, {
        base: first.base,
        layers: first.layers,
      });
    }
  }
});

test('whatever comes up in the second row, the look stays', () => {
  const all = ['🕐 22:57', 'CPU 18% 54° | GPU 41% 61° | RAM 12.4 GB', '📶 32ms'];
  for (const bubbleLook of LOOKS) {
    const list = Array.from({ length: 12 }, (_, i) => ({
      text: `🌙 Night owl\n🎵 Midnight City - M83\n${all[i % 3]}`,
      typed: '🌙 Night owl',
      song: ['Midnight City', 'M83'],
      second: { now: all[i % 3], all },
    }));
    const seen = levels(list, { bubbleLook });
    assert.equal(seen.length, 1, `${JSON.stringify(bubbleLook)} ${seen.join(' ')}`);
  }
});

test('room that was made is used right away', () => {
  const steady = new SteadyLook();
  const look = { bubbleLook: { bold: 'extra' } };
  const layers = (text, setup, ms) => {
    steady.settle({ text, typed: '', setup }, look, ms);
    return steady.levelFor(look).layers;
  };
  assert.ok(layers('word '.repeat(20).trim(), 'a', 0) > 0);
  assert.ok(layers('hi', 'a', 1000) > 0, 'the text changed by itself: wait');
  assert.equal(layers('hi', 'b', 2000), 0, 'the player changed something: now');
});

test('your own text is not a lyric, even with a note in front', () => {
  const steady = new SteadyLook();
  const mine = '♪ taking song requests all night, just ask me';
  const look = { bubbleLook: { frame: 'round', bold: 'extra' } };
  const text = `🌙 Night owl\n${mine}\n🕐 22:57`;
  assert.equal(steady.settle({ text, typed: '🌙 Night owl' }, look, 0), text);
});
