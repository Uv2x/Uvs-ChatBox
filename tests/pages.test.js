// Long messages in pages, how full the chatbox is, and the chatbox games.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const dist = (...p) => require(path.join(__dirname, '..', 'dist', ...p));
const { pagesFor, pageAt, pageMs, pagesMs, turnMs, wholeLines, fullness } = dist(
  'shared',
  'pages.js',
);
const { styleChatbox, clampChatbox, pillChatbox, countLines } = dist('shared', 'chatboxText.js');
const { PinRotation } = dist('shared', 'pinRotation.js');
const { GameTable, GAMES, GAMES_DEFAULT, gamesConfig } = dist('shared', 'games.js');
const { ActionSchema } = dist('shared', 'ipcSchemas.js');
const { Pager } = dist('main', 'pager.js');
const { ActionEngine } = dist('main', 'engine.js');
const { SafetyGuard } = dist('main', 'safety.js');

const LOOKS = {
  plain: {},
  wide: { chatboxFont: 'fullwidth' },
  caps: { chatboxFont: 'small-caps' },
  effects: { chatboxMarkdown: true },
  pill: { pill: { enabled: true, way: 'a' } },
  all: { chatboxFont: 'fullwidth', chatboxMarkdown: true, pill: { enabled: true, way: 'a' } },
};
const WORDS = Array.from({ length: 90 }, (_, i) => `word${i}`).join(' ');
const TEXTS = {
  words: WORDS,
  lines: Array.from({ length: 25 }, (_, i) => `line ${i}`).join('\n'),
  link: `look https://example.com/${'a1'.repeat(200)} nice`,
  noSpaces: 'こんにちは世界'.repeat(40),
  emoji: '👩‍👩‍👧‍👦👋🏽🎲'.repeat(30),
  effects: `*${'loud words '.repeat(25).trim()}* and _soft_ ~gone~ ${'x '.repeat(60)}`,
  short: 'hi',
};

/** What arrives in VRChat, without the pill's ending. */
const arrives = (page, look) => {
  const styled = styleChatbox(page, { font: look.chatboxFont, markdown: look.chatboxMarkdown });
  const sent = look.pill ? pillChatbox(styled, look.pill.way) : clampChatbox(styled);
  return { styled, sent };
};

test('every page arrives whole, whatever the look', () => {
  for (const [lookName, look] of Object.entries(LOOKS)) {
    for (const [name, text] of Object.entries(TEXTS)) {
      for (const page of pagesFor(text, look)) {
        const { styled, sent } = arrives(page, look);
        assert.ok(sent.startsWith(styled), `${name} / ${lookName}: ${JSON.stringify(page)}`);
      }
    }
  }
});

test('nothing is lost between the pages', () => {
  const squash = (s) => s.replace(/\s+/g, '');
  for (const name of ['words', 'lines', 'link', 'noSpaces', 'emoji']) {
    for (const look of [LOOKS.plain, LOOKS.effects, LOOKS.pill]) {
      const pages = pagesFor(TEXTS[name], look);
      assert.ok(pages.length > 1, name);
      const joined = pages.map((p, i) => {
        const end = ` (${i + 1}/${pages.length})`;
        assert.ok(p.endsWith(end), p);
        return p.slice(0, -end.length);
      });
      assert.equal(squash(joined.join('')), squash(TEXTS[name]), name);
    }
  }
});

test('pages break between words, and never inside an emoji', () => {
  for (const p of pagesFor(WORDS, {})) assert.match(p, /^word\d+( word\d+)* \(\d+\/\d+\)$/);
  const family = '👩‍👩‍👧‍👦';
  const wave = '👋🏽';
  for (const p of pagesFor(TEXTS.emoji, {})) {
    const left = p
      .replace(/ \(\d+\/\d+\)$/, '')
      .replaceAll(family, '')
      .replaceAll(wave, '')
      .replaceAll('🎲', '');
    assert.equal(left, '');
  }
});

test('a message that fits stays as it is', () => {
  assert.deepEqual(pagesFor('hi', {}), ['hi']);
  assert.deepEqual(pagesFor('x'.repeat(144), {}), ['x'.repeat(144)]);
  assert.equal(pagesFor(`${'x'.repeat(100)} ${'y'.repeat(44)}`, {}).length, 2);
  assert.deepEqual(pagesFor('', {}), ['']);
  // The pill takes 3 characters and a line.
  assert.ok(pagesFor('x'.repeat(144), LOOKS.pill).length > 1);
  assert.equal(pagesFor('1\n2\n3\n4\n5\n6\n7\n8\n9', {}).length, 1);
  assert.equal(pagesFor('1\n2\n3\n4\n5\n6\n7\n8\n9', LOOKS.pill).length, 2);
});

test('the pages take turns and start over', () => {
  const pages = pagesFor(WORDS, {});
  const seen = [];
  for (let t = 0; t < pagesMs(pages); t += 250) {
    const p = pageAt(pages, t);
    if (p !== seen.at(-1)) seen.push(p);
  }
  assert.deepEqual(seen, pages);
  assert.equal(pageAt(pages, pagesMs(pages)), pages[0]);
  assert.equal(pageAt(pages, -5), pages.at(-1)); // the clock was set back
  for (const p of pages) assert.ok(pageMs(p) >= 4000 && pageMs(p) <= 9000);
});

test('a long pin keeps its turn until all its pages were shown', () => {
  const pages = pagesFor(WORDS, {});
  assert.equal(turnMs(['hi'], 5), 5000);
  assert.equal(turnMs(pages, 5) % pagesMs(pages), 0);
  assert.ok(turnMs(pages, 60) >= 60_000);

  const rot = new PinRotation();
  const pins = [
    { key: 'long', text: WORDS },
    { key: 'short', text: 'hi' },
  ];
  const opts = { everySec: 5, shuffle: false, turnMs: (p) => turnMs(pagesFor(p.text, {}), 5) };
  rot.show('long', 1000);
  const all = pagesMs(pages);
  assert.equal(rot.pick(pins, opts, 1000 + all - 500).key, 'long');
  assert.equal(rot.pick(pins, opts, 1000 + all).key, 'short');
  assert.equal(rot.pick(pins, opts, 1000 + all + 5000).key, 'long');
});

test('lines that do not fit under a page are left out whole', () => {
  const page = 'x'.repeat(120);
  assert.equal(wholeLines(`${page}\n${'song '.repeat(8)}\n🕐 12:30`, {}), `${page}\n🕐 12:30`);
  assert.equal(wholeLines('a\nb', {}), 'a\nb');
});

test('how full the chatbox is, counted like VRChat', () => {
  assert.deepEqual(fullness('hi\nyo', {}), {
    units: 5,
    maxUnits: 144,
    lines: 2,
    maxLines: 9,
    lost: 0,
    rows: [
      { text: 'hi', ems: 0.876 },
      { text: 'yo', ems: 1.115 },
    ],
    leftOut: [],
    gone: [],
  });
  assert.equal(fullness('*hi*', LOOKS.effects).units, 4);
  assert.equal(fullness('x'.repeat(150), {}).lost, 1);
  assert.equal(fullness('1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11', {}).lost, 2);
  assert.equal(fullness('1\n2\n3\n4\n5\n6\n7\n8\n9', LOOKS.pill).lost, 1);
  assert.equal(fullness(`${'x'.repeat(140)}\nabc`, {}).lost, 0);
  assert.equal(fullness(`${'x'.repeat(140)}\nabcd`, {}).lost, 1);
  assert.equal(fullness('hi', LOOKS.pill).lost, 0);
  for (const p of pagesFor(WORDS, LOOKS.pill)) assert.equal(fullness(p, LOOKS.pill).lost, 0);
});

test('with live updates off the pager shows each page, then says it is done', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const shown = [];
  let done = 0;
  const pager = new Pager((text) => shown.push(text));
  pager.start(
    [
      { text: 'a', ms: 4000 },
      { text: 'b', ms: 5000 },
    ],
    () => done++,
    true,
  );
  assert.deepEqual(shown, []); // the first one was sent already
  t.mock.timers.tick(4000);
  assert.deepEqual(shown, ['b']);
  assert.ok(pager.busy);
  t.mock.timers.tick(5000);
  assert.equal(done, 1);
  assert.ok(!pager.busy);

  // Something that stays longer is sent again before VRChat fades it.
  shown.length = 0;
  pager.start([{ text: 'long', ms: 30_000 }], () => done++);
  t.mock.timers.tick(12_000);
  assert.deepEqual(shown, ['long', 'long']);
  pager.stop();
  t.mock.timers.tick(60_000);
  assert.deepEqual(shown, ['long', 'long']);
  assert.equal(done, 1);
});

test('an unpinned long message sends its first page and hands over the rest', async () => {
  const sent = [];
  const osc = { sendChatbox: async (text) => void sent.push(text), clear: async () => {} };
  const settings = {
    pinSentMessages: false,
    statuses: [],
    osc: { sendImmediately: true, playSound: false },
  };
  const safety = new SafetyGuard({
    enabled: false,
    globalRatePerSec: 3,
    defaultCooldownMs: 0,
    dedupeWindowMs: 0,
  });
  const engine = new ActionEngine(osc, safety, () => settings, {
    currentStatusId: 'available',
    activePhraseId: null,
    lastSentText: '',
    lastSentAt: 0,
    variables: {},
  });
  const handed = [];
  engine.on('sent', (pages) => handed.push(pages));
  await engine.run({ kind: 'sendText', text: WORDS });
  assert.deepEqual(sent, [pagesFor(WORDS, {})[0]]);
  assert.deepEqual(handed, [pagesFor(WORDS, {})]);
  assert.equal(engine.getState().lastSentText, WORDS);

  // VRChat's keyboard takes it in one piece.
  settings.osc.sendImmediately = false;
  await engine.run({ kind: 'sendText', text: WORDS });
  assert.equal(sent[1], WORDS);
  // Not in the bubble yet, so there is nothing to show or keep up.
  assert.deepEqual(handed[1], []);
});

test('games: dice, coin and 8 ball', () => {
  let luck = 0;
  const table = new GameTable(() => luck);
  assert.equal(table.play('dice', undefined), '🎲 Rolled a 1 (d6)');
  luck = 0.9999;
  assert.equal(table.play('dice', { diceSides: 20, diceCount: 2 }), '🎲 20 + 20 = 40 (2d20)');
  assert.equal(table.play('coin'), '🪙 Tails!');
  luck = 1; // never outside the dice, whatever the random source does
  assert.equal(table.play('dice'), '🎲 Rolled a 6 (d6)');
  luck = 0;
  assert.equal(table.play('coin'), '🪙 Heads!');
  assert.match(table.play('ball', undefined, '  will   it\nrain? '), /^🎱 will it rain\?\n\S/);
  assert.match(table.play('ball'), /^🎱 [^\n]+$/);
});

test('games: dice are fair', () => {
  const table = new GameTable();
  const counts = Array(6).fill(0);
  for (let i = 0; i < 6000; i++) counts[Number(/a (\d)/.exec(table.play('dice'))[1]) - 1]++;
  for (const c of counts) assert.ok(c > 800 && c < 1200, counts.join());
});

test('games: no truth comes back before the others had a turn', () => {
  const table = new GameTable();
  const own = { ownTruths: ['a', 'b', 'c'], onlyOwn: true };
  let last = '';
  for (let round = 0; round < 30; round++) {
    const three = [1, 2, 3].map(() => table.play('truth', own));
    assert.equal(new Set(three).size, 3);
    assert.notEqual(three[0], last);
    last = three[2];
  }
  // Only mine, but there are none: the app's are used.
  assert.match(table.play('dare', { onlyOwn: true }), /^🔥 Dare: \S/);
  // Yours join the ones that come with the app.
  const seen = new Set();
  const mixed = new GameTable();
  for (let i = 0; i < 27; i++) seen.add(mixed.play('truth', { ownTruths: ['mine?'] }));
  assert.equal(seen.size, 27);
  assert.ok(seen.has('💬 Truth: mine?'));
});

test('games: every result that comes with the app fits in one page', () => {
  for (const { id } of GAMES) {
    const table = new GameTable();
    for (let i = 0; i < 60; i++) {
      const text = table.play(id, { diceCount: 5, diceSides: 100 });
      assert.equal(pagesFor(text, {}).length, 1, text);
      assert.equal(pagesFor(text, LOOKS.pill).length, 1, text);
    }
  }
});

test('games: damaged settings are made safe, and the action is accepted', () => {
  assert.deepEqual(gamesConfig(undefined), GAMES_DEFAULT);
  assert.deepEqual(
    gamesConfig({
      showSec: 9999,
      diceSides: 'x',
      diceCount: 0,
      ownTruths: [1, ' ', 'ok'],
      ownDares: 'no',
      onlyOwn: 'yes',
    }),
    { showSec: 60, diceSides: 6, diceCount: 1, ownTruths: ['ok'], ownDares: [], onlyOwn: false },
  );
  assert.ok(ActionSchema.safeParse({ kind: 'playGame', game: 'coin' }).success);
  assert.ok(!ActionSchema.safeParse({ kind: 'playGame', game: 'poker' }).success);
});
