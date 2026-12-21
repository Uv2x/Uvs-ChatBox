// PC Components line: short hardware names, which GPU is reported, and the
// VRAM part of the chatbox line. Runs against the compiled output
// (`npm test` builds first).
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist', 'main');
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'uvs-pc-'));
const electron = { app: { getPath: () => userData, getVersion: () => '0.0.0-test' } };
const realLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent && parent.filename && parent.filename.startsWith(dist)) {
    return electron;
  }
  return realLoad.call(this, request, parent, ...rest);
};

const { shortCpuName, shortGpuName, pickGpu } = require(path.join(dist, 'stats.js'));
const { formatChatbox } = require(path.join(dist, 'formatter.js'));

test('pc: CPU names lose the marketing words', () => {
  assert.equal(shortCpuName('AMD Ryzen 7 9800X3D 8-Core Processor           '), 'Ryzen 7 9800X3D');
  assert.equal(shortCpuName('13th Gen Intel(R) Core(TM) i7-13700K'), 'i7-13700K');
  assert.equal(shortCpuName('Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz'), 'i5-8250U');
  assert.equal(shortCpuName('Intel(R) Core(TM) Ultra 7 155H'), 'Ultra 7 155H');
  assert.equal(shortCpuName('AMD Ryzen 7 7840HS w/ Radeon 780M Graphics'), 'Ryzen 7 7840HS');
  assert.equal(shortCpuName('AMD Ryzen 5 5600G with Radeon Graphics'), 'Ryzen 5 5600G');
  assert.equal(shortCpuName(''), '');
});

test('pc: GPU names lose the brand prefix', () => {
  assert.equal(shortGpuName('NVIDIA GeForce RTX 5060 Ti'), 'RTX 5060 Ti');
  assert.equal(shortGpuName('NVIDIA RTX A2000'), 'RTX A2000');
  assert.equal(shortGpuName('AMD Radeon RX 7800 XT'), 'RX 7800 XT');
  assert.equal(shortGpuName('AMD Radeon(TM) Graphics'), 'Radeon');
  assert.equal(shortGpuName('Intel(R) UHD Graphics 620'), 'UHD 620');
  assert.equal(shortGpuName('Intel(R) Arc(TM) A770 Graphics'), 'Arc A770');
});

test('pc: the reported GPU is the busy one with the most VRAM', () => {
  const card = {
    name: 'NVIDIA GeForce RTX 5060 Ti',
    vendor: 0x10de,
    totalMB: 16050,
    load: 14,
    usedMB: 5044,
  };
  // DXGI can list the same card twice; the copy Windows has no counters for loses.
  const twin = { ...card, load: null, usedMB: null };
  const igpu = {
    name: 'AMD Radeon(TM) Graphics',
    vendor: 0x1002,
    totalMB: 512,
    load: 2,
    usedMB: 300,
  };
  assert.equal(pickGpu([twin, igpu, card]), card);
  assert.equal(pickGpu([igpu]), igpu);
  // No counters at all yet: still the biggest card, so the name is right.
  assert.equal(pickGpu([{ ...igpu, load: null, usedMB: null }, twin]), twin);
  assert.equal(pickGpu([]), null);
});

function pcLine(stats, pc = {}) {
  return formatChatbox({
    settings: {
      modules: [{ id: 'pcComponents', enabled: true, order: 0, template: 'ignored {cpuLoad}' }],
      customText: '',
      clock24h: true,
      pcComponents: {
        showCpu: true,
        showGpu: true,
        showRam: true,
        showVram: true,
        showNames: false,
        ...pc,
      },
    },
    media: null,
    stats,
    audio: null,
    battery: null,
    afk: null,
    tzIndex: 0,
  });
}

test('pc: the chatbox line shows VRAM in use when known', () => {
  const stats = {
    cpuLoad: 12,
    ramUsed: 14.9,
    ramTotal: 31.7,
    gpuLoad: 0,
    gpuTemp: 43,
    vramTotal: 15.7,
    vramUsed: 4.9,
    cpuName: 'Ryzen 7 9800X3D',
    gpuName: 'RTX 5060 Ti',
  };
  // A GPU idling at 0% still shows (it used to drop out of the line).
  assert.equal(pcLine(stats), '🖥️ CPU 12% | GPU 0%/43° | RAM 14.9/31.7GB | VRAM 4.9/15.7GB');
  assert.equal(
    pcLine(stats, { showNames: true, showRam: false, showVram: false }),
    '🖥️ CPU Ryzen 7 9800X3D 12% | GPU RTX 5060 Ti 0%/43°',
  );
  assert.equal(
    pcLine({ ...stats, vramUsed: undefined }, { showCpu: false, showGpu: false, showRam: false }),
    '🖥️ VRAM 15.7GB',
  );
});

test('second row: one line only, without the pinned statuses', () => {
  const { formatSingleModule } = require(path.join(dist, 'formatter.js'));
  const out = formatSingleModule(
    {
      settings: {
        modules: [{ id: 'ping', enabled: false, order: 0, template: '📶 {ping}ms' }],
        customText: '',
        clock24h: true,
      },
      media: null,
      stats: null,
      audio: null,
      battery: null,
      afk: null,
      tzIndex: 0,
      ping: { ms: 20, label: 'Europe' },
      pinnedTexts: ['🗺️ Exploring worlds'],
    },
    'ping',
  );
  assert.equal(out, '📶 20ms');
});
