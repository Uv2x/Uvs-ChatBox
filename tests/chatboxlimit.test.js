// VRChat accepts 5 chatbox messages per 5 seconds and drops the rest. These
// check that OscManager stays under that and that the newest text still
// arrives. Time is faked and packets are captured: nothing touches the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const log = require('electron-log');
const nodeOsc = require('node-osc');

const WINDOW = 5250;

/** Every packet that left, in order, with when it left and where it went. */
let packets = [];
let failWith = null;

class FakeClient {
  constructor(ip, port) {
    this.target = `${ip}:${port}`;
    this.closed = false;
  }
  send(address, ...args) {
    const done = args.pop();
    assert.equal(this.closed, false, 'sent on a closed client');
    packets.push({ at: Date.now(), to: this.target, address, args });
    done(failWith);
  }
  close() {
    this.closed = true;
  }
}
class FakeServer {
  on() {}
  close() {}
}
nodeOsc.Client = FakeClient;
nodeOsc.Server = FakeServer;
const { OscManager } = require(path.join(__dirname, '..', 'dist', 'main', 'osc.js'));

function setup(t) {
  packets = [];
  failWith = null;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  t.mock.method(performance, 'now', () => Date.now());
  const osc = new OscManager();
  return {
    osc,
    // 1 ms at a time, so a timer sees the time it was due at.
    advance: (ms) => {
      for (let i = 0; i < ms; i++) t.mock.timers.tick(1);
    },
    /** Use up the limit with "1" to "5". */
    fill: async () => {
      for (let i = 1; i <= 5; i++) await osc.sendChatbox(String(i), true, false);
      assert.deepEqual(texts(), ['1', '2', '3', '4', '5']);
      packets = [];
    },
  };
}
const texts = () => packets.map((p) => p.args[0]);

test('5 messages go out at once and the 6th waits for a slot', async (t) => {
  const { osc, advance } = setup(t);
  for (let i = 1; i <= 6; i++) await osc.sendChatbox(String(i), true, false);
  assert.deepEqual(texts(), ['1', '2', '3', '4', '5']);
  assert.equal(osc.health().totalSent, 5, 'a waiting message is not counted as sent');

  advance(WINDOW - 1);
  assert.equal(packets.length, 5);
  advance(1);
  assert.deepEqual(texts(), ['1', '2', '3', '4', '5', '6']);
  assert.equal(osc.health().totalSent, 6);
  advance(20_000);
  assert.equal(packets.length, 6, 'sent once only');
});

test('only the newest waiting message is sent', async (t) => {
  const { osc, advance, fill } = setup(t);
  await fill();
  for (const text of ['a', 'b', 'c']) await osc.sendChatbox(text, true, false);
  advance(20_000);
  assert.deepEqual(texts(), ['c']);
});

test('a long random burst never breaks the limit and always ends on the last text', async (t) => {
  const { osc, advance } = setup(t);
  let seed = 42; // repeatable "random"
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let last = '';
  for (let burst = 0; burst < 40; burst++) {
    const count = 1 + Math.floor(random() * 20);
    for (let i = 0; i < count; i++) {
      const clearing = random() < 0.1;
      last = clearing ? '' : `${burst}.${i}`;
      await (clearing ? osc.clear() : osc.sendChatbox(last, true, false));
      advance(Math.floor(random() * 700));
    }
    if (random() < 0.5) advance(Math.floor(random() * 4000));
    else {
      advance(WINDOW);
      assert.equal(texts().at(-1), last);
    }
  }
  advance(WINDOW);
  assert.equal(texts().at(-1), last);
  assert.ok(packets.length > 100);
  for (let i = 5; i < packets.length; i++) {
    const gap = packets[i].at - packets[i - 5].at;
    assert.ok(gap >= WINDOW, `6 messages within ${gap} ms`);
  }
});

test('a clear over the limit replaces the waiting message and still arrives', async (t) => {
  const { osc, advance, fill } = setup(t);
  await fill();
  await osc.sendChatbox('old', true, true);
  await osc.clear();
  assert.deepEqual(texts(), []);
  advance(20_000);
  assert.deepEqual(
    packets.map((p) => p.args),
    [['', true, false]],
  );
});

test('Stop Everything: the waiting message never leaves, the clear does', async (t) => {
  const { osc, advance, fill } = setup(t);
  await fill();
  await osc.sendChatbox('secret', true, false);
  osc.setPaused(true);
  await osc.clear();
  await osc.sendChatbox('live loop', true, false); // must not push out the clear
  advance(20_000);
  assert.deepEqual(texts(), ['']);
});

test('pausing keeps a clear that was already waiting', async (t) => {
  const { osc, advance, fill } = setup(t);
  await fill();
  await osc.clear();
  osc.setPaused(true);
  advance(20_000);
  assert.deepEqual(texts(), ['']);
});

test('resuming does not bring back what was waiting before the pause', async (t) => {
  const { osc, advance, fill } = setup(t);
  await fill();
  await osc.sendChatbox('old', true, false);
  osc.setPaused(true);
  osc.setPaused(false);
  advance(20_000);
  assert.deepEqual(texts(), []);
});

test('resuming with the clear still waiting: new text wins, else the clear arrives', async (t) => {
  const { osc, advance, fill } = setup(t);
  await fill();
  osc.setPaused(true);
  await osc.clear();
  osc.setPaused(false);
  advance(WINDOW);
  assert.deepEqual(texts(), ['']);

  advance(WINDOW);
  packets = [];
  await fill();
  osc.setPaused(true);
  await osc.clear();
  osc.setPaused(false);
  await osc.sendChatbox('back', true, false);
  advance(20_000);
  assert.deepEqual(texts(), ['back']);
});

test('external chatbox: nothing waiting leaves, not even a clear', async (t) => {
  for (const text of ['old', '']) {
    await t.test(text ? 'a message' : 'a clear', async (t2) => {
      const { osc, advance, fill } = setup(t2);
      await fill();
      await osc.sendChatbox(text, true, false);
      osc.setExternalChatbox(true);
      await osc.clear();
      advance(10_000);
      osc.setExternalChatbox(false);
      advance(10_000);
      assert.deepEqual(texts(), []);
    });
  }
});

test('the notification sound carries over to the message that replaces it', async (t) => {
  const { osc, advance, fill } = setup(t);
  await fill();
  await osc.sendChatbox('ding', true, true);
  await osc.sendChatbox('b', true, false);
  await osc.sendChatbox('c', true, false);
  advance(WINDOW);
  assert.deepEqual(
    packets.map((p) => p.args),
    [['c', true, true]],
  );
  await osc.sendChatbox('d', true, false);
  assert.deepEqual(packets.at(-1).args, ['d', true, false], 'the sound plays once');
});

test('a waiting send that fails is logged; an immediate one still rejects', async (t) => {
  const { osc, advance, fill } = setup(t);
  const warn = t.mock.method(log, 'warn', () => {});
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  await fill();
  await osc.sendChatbox('late', true, false);
  failWith = new Error('network down');
  advance(WINDOW);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(texts(), ['late']);
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(unhandled, []);

  await assert.rejects(osc.sendChatbox('now', true, false), /network down/);
});

test('a waiting message goes to the current address, and closing drops it', async (t) => {
  const { osc, advance, fill } = setup(t);
  osc.configure({ ip: '127.0.0.1', port: 9000, listenPort: 9001 });
  await fill();
  await osc.sendChatbox('moved', true, false);
  osc.configure({ ip: '10.0.0.2', port: 9100, listenPort: 9001 });
  advance(WINDOW);
  assert.deepEqual(
    packets.map((p) => [p.to, p.args[0]]),
    [['10.0.0.2:9100', 'moved']],
  );

  advance(WINDOW);
  packets = [];
  await fill();
  await osc.sendChatbox('too late', true, false);
  osc.close();
  advance(20_000);
  assert.deepEqual(texts(), []);
});

test('typing and avatar parameters are not limited', async (t) => {
  const { osc, fill } = setup(t);
  await fill();
  for (let i = 0; i < 10; i++) {
    await osc.setTyping(true);
    await osc.sendParameter('/avatar/parameters/X', i, 'int');
  }
  assert.equal(packets.length, 20);
});

test('a waiting message does not keep the app open', async () => {
  // Real timers here: the fake ones can't show whether the timer is unref'd.
  const osc = new OscManager();
  for (let i = 1; i <= 6; i++) await osc.sendChatbox(String(i), true, false);
  assert.equal(osc.heldTimer.hasRef(), false);
  osc.close();
  assert.equal(osc.heldTimer, null);
});
