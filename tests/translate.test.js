// Tests for translation lookups and the lyric translator. No real network:
// lookups are fakes and translateText runs against a stubbed fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const { translateText, LyricTranslator } = require('../dist/main/translate.js');

/** A lookup whose answers the test hands out by hand. */
function manualLookup() {
  const calls = [];
  const lookup = (text, lang) =>
    new Promise((resolve, reject) => calls.push({ text, lang, resolve, reject }));
  return { calls, lookup };
}

/** Let promise callbacks run (setImmediate is never mocked here). */
const settle = () => new Promise((r) => setImmediate(r));

const mockClock = (t) => t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });

// ------------------------------------------------------- LyricTranslator
test('a slow lookup gives up after waitMs but is there next time', async (t) => {
  mockClock(t);
  const { calls, lookup } = manualLookup();
  const tr = new LyricTranslator(lookup);

  let first = 'waiting';
  const p = tr.get('hola', 'en', 600).then((v) => (first = v));
  t.mock.timers.tick(599);
  await settle();
  assert.equal(first, 'waiting');
  t.mock.timers.tick(1);
  await p;
  assert.equal(first, null);

  calls[0].resolve('hello');
  await settle();
  assert.equal(await tr.get('hola', 'en'), 'hello');
  assert.equal(calls.length, 1);
});

test('a quick answer comes straight back and clears the wait timer', async (t) => {
  const cleared = t.mock.method(global, 'clearTimeout');
  const tr = new LyricTranslator(async () => 'hello');
  assert.equal(await tr.get('hola', 'en', 60_000), 'hello');
  assert.equal(cleared.mock.callCount(), 1);
  assert.equal(cleared.mock.calls[0].arguments[0]._destroyed, true);
});

test('the same line and language share one request', async () => {
  const { calls, lookup } = manualLookup();
  const tr = new LyricTranslator(lookup);
  tr.prefetch('hola', 'en');
  tr.prefetch('hola', 'en');
  const both = Promise.all([tr.get('hola', 'en'), tr.get('hola', 'en')]);
  const french = tr.get('hola', 'fr');
  assert.deepEqual(
    calls.map((c) => c.lang),
    ['en', 'fr'],
  );
  calls[0].resolve('hello');
  calls[1].resolve('bonjour');
  assert.deepEqual(await both, ['hello', 'hello']);
  assert.equal(await french, 'bonjour');
});

test('blank lines are never looked up', async () => {
  const { calls, lookup } = manualLookup();
  const tr = new LyricTranslator(lookup);
  tr.prefetch('', 'en');
  tr.prefetch('  \n', 'en');
  assert.equal(await tr.get(' ', 'en'), null);
  assert.equal(calls.length, 0);
});

test('a failure is retried after the pause, not before', async (t) => {
  mockClock(t);
  let answer = null;
  let calls = 0;
  const tr = new LyricTranslator(async () => (calls++, answer));

  assert.equal(await tr.get('hola', 'en'), null);
  answer = 'hello';
  t.mock.timers.tick(14_999);
  tr.prefetch('adios', 'en'); // the pause covers every line
  assert.equal(await tr.get('hola', 'en'), null);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  assert.equal(await tr.get('hola', 'en'), 'hello');
  assert.equal(calls, 2);
});

test('the pause doubles up to two minutes and a success resets it', async (t) => {
  mockClock(t);
  let answer = null;
  let calls = 0;
  const tr = new LyricTranslator(async () => (calls++, answer));
  /** Fail once, then check the pause lasts exactly `ms`. */
  const expectPause = async (ms) => {
    const before = calls;
    assert.equal(await tr.get('x', 'en'), null);
    assert.equal(calls, before + 1);
    t.mock.timers.tick(ms - 1);
    assert.equal(await tr.get('x', 'en'), null);
    assert.equal(calls, before + 1, `still paused just before ${ms}`);
    t.mock.timers.tick(1);
  };
  for (const ms of [15_000, 30_000, 60_000, 120_000, 120_000]) await expectPause(ms);
  answer = 'ok';
  assert.equal(await tr.get('good', 'en'), 'ok');
  answer = null;
  await expectPause(15_000);
});

test('failures from the same moment count once', async (t) => {
  mockClock(t);
  const { calls, lookup } = manualLookup();
  const tr = new LyricTranslator(lookup);
  for (const line of ['a', 'b', 'c']) tr.prefetch(line, 'en');
  calls[0].resolve(null);
  calls[1].reject(new Error('offline'));
  await settle();
  t.mock.timers.tick(15_000);
  // A straggler from before the pause doesn't start another one.
  calls[2].resolve(null);
  await settle();
  tr.prefetch('d', 'en');
  assert.equal(calls.length, 4);
  // The next real failure is step two: 30 s.
  calls[3].resolve(null);
  await settle();
  t.mock.timers.tick(29_999);
  tr.prefetch('e', 'en');
  assert.equal(calls.length, 4);
  t.mock.timers.tick(1);
  tr.prefetch('e', 'en');
  assert.equal(calls.length, 5);
});

test('during a pause get() answers at once, even for a line still loading', async (t) => {
  mockClock(t);
  const { calls, lookup } = manualLookup();
  const tr = new LyricTranslator(lookup);
  tr.prefetch('slow', 'en');
  tr.prefetch('bad', 'en');
  calls[1].resolve(null);
  await settle();
  // The mocked clock never moves, so this would hang if it waited.
  assert.equal(await tr.get('slow', 'en'), null);
  // That older request succeeding proves the service works: pause over.
  calls[0].resolve('done');
  await settle();
  assert.equal(await tr.get('slow', 'en'), 'done');
  tr.prefetch('new', 'en');
  assert.equal(calls.length, 3);
});

test('a full cache drops the oldest line only', async () => {
  let calls = 0;
  const tr = new LyricTranslator(async (text) => (calls++, `t:${text}`));
  for (let i = 0; i <= 300; i++) await tr.get(`line ${i}`, 'en');
  assert.equal(calls, 301);
  assert.equal(await tr.get('line 1', 'en'), 't:line 1');
  assert.equal(await tr.get('line 300', 'en'), 't:line 300');
  assert.equal(calls, 301);
  await tr.get('line 0', 'en');
  assert.equal(calls, 302);
});

test('get() and prefetch() never reject or throw', async () => {
  const throwing = new LyricTranslator(() => {
    throw new Error('sync');
  });
  assert.equal(await throwing.get('a', 'en'), null);
  const rejecting = new LyricTranslator(() => Promise.reject(new Error('async')));
  // An unhandled rejection here would fail the test run.
  rejecting.prefetch('a', 'en');
  await settle();
  assert.equal(await rejecting.get('a', 'en'), null);
});

// --------------------------------------------------------- translateText
/** Resolves never; rejects when the signal aborts. The interval keeps Node
 *  alive meanwhile, because AbortSignal.timeout's own timer doesn't. */
function hangUntilAbort(signal) {
  return new Promise((_, reject) => {
    const alive = setInterval(() => {}, 1000);
    signal.addEventListener('abort', () => {
      clearInterval(alive);
      reject(signal.reason);
    });
  });
}

test('translateText joins the segments and keeps the same request', async (t) => {
  const f = t.mock.method(global, 'fetch', async () => ({
    ok: true,
    json: async () => [[['Hello ', 'Hola '], ['world', 'mundo'], null], null, 'es'],
  }));
  assert.equal(await translateText(' Hola mundo ', 'en'), 'Hello world');
  const [url, opts] = f.mock.calls[0].arguments;
  assert.equal(
    url,
    'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=Hola%20mundo',
  );
  assert.deepEqual(opts.headers, { 'User-Agent': 'uvs-chatbox/1.0' });
  assert.equal(await translateText('   ', 'en'), null);
  assert.equal(f.mock.callCount(), 1);
});

test('translateText times out on a hung connection', { timeout: 2000 }, async (t) => {
  t.mock.method(global, 'fetch', (_url, { signal }) => hangUntilAbort(signal));
  assert.equal(await translateText('hola', 'en', 30), null);
});

test('translateText times out on a body that stalls', { timeout: 2000 }, async (t) => {
  t.mock.method(global, 'fetch', async (_url, { signal }) => ({
    ok: true,
    json: () => hangUntilAbort(signal),
  }));
  assert.equal(await translateText('hola', 'en', 30), null);
});

test('translateText returns null for errors and odd replies', async (t) => {
  const replies = [
    async () => ({ ok: false, json: async () => [[['no']]] }),
    async () => ({ ok: true, json: async () => null }),
    async () => ({ ok: true, json: async () => ({ error: 1 }) }),
    async () => ({ ok: true, json: async () => [[]] }),
    async () => {
      throw new TypeError('fetch failed');
    },
  ];
  const f = t.mock.method(global, 'fetch', () => replies[f.mock.callCount()]());
  for (let i = 0; i < replies.length; i++) assert.equal(await translateText('hola', 'en'), null);
  assert.equal(f.mock.callCount(), replies.length);
});

test('a translation that arrives late is announced, one in time is not', async () => {
  const late = [];
  let finish;
  const tr = new LyricTranslator(
    (text) => (text === 'slow' ? new Promise((r) => (finish = r)) : Promise.resolve('quick!')),
    (line) => late.push(line),
  );
  assert.equal(await tr.get('fast', 'en', 20), 'quick!');
  assert.equal(await tr.get('slow', 'en', 5), null);
  assert.deepEqual(late, []);
  finish('done');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(late, ['slow']);
  assert.equal(await tr.get('slow', 'en', 5), 'done');
});
