// The note a quiet update leaves, to notice one that failed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { UpdateMarker, isNewerVersion } = require(
  path.join(__dirname, '..', 'dist', 'main', 'updateMarker.js'),
);

function marker(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-marker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'update-started.json');
  return { file, m: new UpdateMarker(() => file) };
}

test('no quiet update: nothing failed', (t) => {
  assert.equal(marker(t).m.failed('1.1.18'), false);
});

test('the new version runs: all good, and the note is gone', (t) => {
  const { m, file } = marker(t);
  m.leave('1.1.19');
  assert.equal(m.failed('1.1.19'), false);
  assert.equal(fs.existsSync(file), false);
});

test('still the old version: failed, on every start until it is updated', (t) => {
  const { m } = marker(t);
  m.leave('1.1.19');
  assert.equal(m.failed('1.1.18'), true);
  assert.equal(m.failed('1.1.18'), true);
  assert.equal(m.failed('1.2.0'), false);
  assert.equal(m.failed('1.1.18'), false);
});

test('a damaged note is no failure', (t) => {
  const { m, file } = marker(t);
  for (const text of ['', '{', 'null', '{"to":5}', '{"to":""}', '[]']) {
    fs.writeFileSync(file, text);
    assert.equal(m.failed('1.1.18'), false, text);
  }
});

test('a folder that is not there does not stop the update', () => {
  const m = new UpdateMarker(() => path.join(os.tmpdir(), 'uvs-no-such-folder', 'x.json'));
  assert.doesNotThrow(() => m.leave('1.1.19'));
  assert.equal(m.failed('1.1.18'), false);
});

test('versions compare by number', () => {
  assert.ok(isNewerVersion('1.10.0', '1.9.3'));
  assert.ok(!isNewerVersion('1.1.18', '1.1.18'));
  assert.ok(!isNewerVersion('1.1.9', '1.1.18'));
});
