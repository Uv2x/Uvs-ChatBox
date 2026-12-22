// Voice commands and the Whisper model download.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const main = (name) => require(path.join(__dirname, '..', 'dist', 'main', name));
const { VoiceCommandMatcher } = main('voiceCommands.js');
const { WhisperDownloader } = main('whisperDownloader.js');

test('voice commands match however the engine writes the sentence', () => {
  const cfg = {
    enabled: true,
    wakeWord: 'uvy',
    commands: [
      { id: 'afk', match: 'set status AFK', actions: [] },
      { id: 'cafe', match: 'café', actions: [] },
      { id: 'empty', match: ' ', actions: [] },
    ],
  };
  const m = new VoiceCommandMatcher(
    () => cfg,
    () => {},
  );
  for (const said of ['uvy set status afk', 'Uvy, set status AFK.', 'UVY: Set status, A' + 'FK!']) {
    assert.equal(m.feed(said), 'afk', said);
  }
  assert.equal(m.feed('Uvy, Café!'), 'cafe');
  assert.equal(m.feed('set status afk'), null, 'no wake word');
  assert.equal(m.feed('uvy'), null);
  assert.equal(m.feed('...'), null);
  cfg.wakeWord = '';
  assert.equal(m.feed('Please set status afk'), 'afk');
});

/** Run `fn` with fetch answering from `reply(signal)`. */
async function withFetch(reply, fn, stallMs = 5000) {
  const real = global.fetch;
  let calls = 0;
  global.fetch = async (_url, opts) => (calls++, reply(opts.signal));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-dl-'));
  const dl = new WhisperDownloader(() => dir, stallMs);
  const events = [];
  dl.on('event', (e) => events.push(e.event));
  try {
    await fn(dl, dir, events, () => calls);
  } finally {
    global.fetch = real;
  }
}
const body = (chunks, signal) =>
  new ReadableStream({
    start(c) {
      for (const x of chunks) c.enqueue(new Uint8Array(x));
      if (signal) signal.addEventListener('abort', () => c.error(signal.reason));
      else c.close();
    },
  });

test('download: asking twice joins the first, the file is complete', () =>
  withFetch(
    () => new Response(body([1000, 2000]), { headers: { 'content-length': '3000' } }),
    async (dl, dir, events, calls) => {
      const [a, b] = await Promise.all([dl.download('tiny'), dl.download('tiny')]);
      assert.equal(a, b);
      assert.equal(calls(), 1);
      assert.equal(fs.statSync(a).size, 3000);
      assert.deepEqual(fs.readdirSync(dir), ['ggml-tiny.bin']);
      assert.equal(events.at(-1), 'done');
      await dl.download('tiny');
      assert.equal(calls(), 2, 'can be downloaded again later');
    },
  ));

test('download: cut short, stalled or refused leaves no half model', async () => {
  const cases = [
    [() => new Response(body([10]), { headers: { 'content-length': '99' } }), /cut short/],
    [(signal) => new Response(body([10], signal)), /stopped/],
    [() => new Response('no', { status: 503 }), /503/],
  ];
  for (const [reply, message] of cases) {
    await withFetch(
      reply,
      async (dl, dir, events) => {
        await assert.rejects(dl.download('base'), message);
        assert.deepEqual(fs.readdirSync(dir), []);
        assert.equal(events.at(-1), 'error');
      },
      300,
    );
  }
});

test('download: a disk that cannot be written is an error, not a crash', () =>
  withFetch(
    () => new Response(body([10])),
    async (dl, dir) => {
      fs.mkdirSync(path.join(dir, 'ggml-small.bin.part'));
      await assert.rejects(dl.download('small'));
    },
  ));
