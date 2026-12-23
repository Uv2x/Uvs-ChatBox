// The notifications in the headset: what is on the card, and the request.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const card = require(path.join(root, 'dist', 'shared', 'toastCard.js'));
const { notifyRequest, CS_SOURCE } = require(path.join(root, 'dist', 'main', 'vrNotify.js'));
const { waterLine } = require(path.join(root, 'dist', 'shared', 'water.js'));

test('the emoji in front becomes the icon', () => {
  assert.deepEqual(card.toastParts({ kind: 'water', text: waterLine(0) }), {
    icon: '💧',
    title: 'Water break',
    text: 'Time to drink some water.',
  });
  assert.equal(card.toastParts({ kind: 'status', text: '🏳️‍🌈 Party' }).icon, '🏳️‍🌈');
  assert.equal(card.toastParts({ kind: 'status', text: 'Busy' }).icon, '💬');
  assert.equal(card.toastParts({ kind: 'status', text: '🎮' }).text, '🎮');
  assert.equal(card.toastParts({ kind: 'status', text: '2 friends' }).text, '2 friends');
});

test("SteamVR's own message keeps its words", () => {
  assert.equal(card.toastPlain({ kind: 'status', text: '🎮 Gaming' }), 'Status: 🎮 Gaming');
  assert.equal(card.toastPlain({ kind: 'battery', text: '🔋 Left 9%' }), '🔋 Left 9%');
});

test('a name can not add anything to the page', () => {
  const html = card.toastHtml({ kind: 'friend', text: '👋 <img src=x> & "Bob"\njoined' });
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&#60;img src=x&#62; &#38; &#34;Bob&#34;<br>joined'));
});

test('a low battery shows how much is left', () => {
  assert.match(card.toastHtml({ kind: 'battery', text: '🔋 Left hand battery 14%' }), /width:14%/);
  assert.ok(!card.toastHtml({ kind: 'water', text: '💧 100% water' }).includes('class="bar"'));
});

test('damaged settings give the normal look', () => {
  const normal = { style: 'card', place: 'low', size: 'm' };
  assert.deepEqual(card.toastLook(undefined), normal);
  assert.deepEqual(card.toastLook({ style: 'toString', place: 4, size: null }), normal);
  assert.deepEqual(card.toastLook({ style: 'plain', place: 'high', size: 'l' }), {
    style: 'plain',
    place: 'high',
    size: 'l',
  });
});

test('the request carries the card and where it goes', () => {
  const png = Buffer.from([1, 2, 3]);
  const look = card.toastLook({ place: 'high', size: 's' });
  const parts = notifyRequest('C:\\VR', 6000, 'hi', { png, look }).split('\t');
  assert.equal(parts.length, 7);
  assert.deepEqual(Buffer.from(parts[3], 'base64'), png);
  const { width, up } = card.toastSpot(look);
  assert.deepEqual(parts.slice(4).map(Number), [width, up, card.TOAST_AWAY]);
  assert.ok(up > 0 && card.toastSpot(card.toastLook({})).up < 0);
});

test("the function numbers match Valve's file", () => {
  const valve = fs.readFileSync(path.join(root, 'native', 'openvr_api.cs'), 'utf8');
  assert.match(valve, /IVROverlay_Version = "IVROverlay_028"/);
  const from = valve.indexOf('public struct IVROverlay');
  const names = [
    ...valve.slice(from, valve.indexOf('\n}', from)).matchAll(/internal _\w+ (\w+);/g),
  ];
  const at = (name) => names.findIndex((m) => m[1] === name);
  const line = /const int DESTROY = .*?;/.exec(CS_SOURCE)[0];
  const ours = Object.fromEntries([...line.matchAll(/(\w+) = (\d+)/g)].map((m) => [m[1], +m[2]]));
  assert.deepEqual(ours, {
    DESTROY: at('DestroyOverlay'),
    ALPHA: at('SetOverlayAlpha'),
    SORT: at('SetOverlaySortOrder'),
    WIDTH: at('SetOverlayWidthInMeters'),
    PLACE: at('SetOverlayTransformTrackedDeviceRelative'),
    SHOW: at('ShowOverlay'),
    RAW: at('SetOverlayRaw'),
  });
  assert.equal(at('CreateOverlay'), 1);
});
