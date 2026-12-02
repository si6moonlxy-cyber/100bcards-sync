import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.join(here, '..', 'userscript', '100bcards-sync.user.js');
const code = readFileSync(scriptPath, 'utf8');

const SAVE_KEY = 'human-archive-pixel-2';

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key(index) { return Array.from(map.keys())[index] ?? null; },
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(key); },
    clear() { map.clear(); },
    raw: map
  };
}

function sampleSave(overrides = {}) {
  return Object.assign({
    keys: ['12:45', '301:2', '999:120'],
    favorites: ['12:45'],
    draws: 41,
    packs: { 'base:1': 10, 'europe:5': 3 },
    level: { lv: 7, charge: 120 },
    market: { slot: '2026-12-02T12:00:00.000Z', offers: ['base:1'], claimed: [] }
  }, overrides);
}

function boot(storage = makeStorage()) {
  const cryptoStub = { getRandomValues(array) { for (let i = 0; i < array.length; i += 1) array[i] = 0x0a + i; return array; } };
  const windowObject = {
    __100BCARDS_SYNC_TEST__: true,
    crypto: cryptoStub,
    Storage: undefined,
    localStorage: storage
  };
  const context = vm.createContext({
    window: windowObject,
    localStorage: storage,
    console,
    setTimeout,
    clearTimeout,
    Uint8Array,
    Date,
    JSON,
    Math,
    Number,
    String,
    Array,
    Object,
    Promise,
    Error,
    RegExp,
    encodeURIComponent,
    isFinite,
    parseFloat
  });
  vm.runInContext(code, context, { filename: '100bcards-sync.user.js' });
  return { api: windowObject.__100bcardsSync, storage };
}

test('脚本能在测试环境加载并暴露核心 API', () => {
  const { api } = boot();
  assert.ok(api);
  for (const name of ['validSave', 'readSave', 'parseEnvelope', 'makeEnvelope', 'decide', 'hashSave', 'summarize']) {
    assert.equal(typeof api[name], 'function', name + ' 应是函数');
  }
});

test('validSave 只接受游戏的存档结构', () => {
  const { api } = boot();
  assert.equal(api.validSave(sampleSave()), true);
  assert.equal(api.validSave(sampleSave({ keys: [] })), true);
  assert.equal(api.validSave(null), false);
  assert.equal(api.validSave([]), false);
  assert.equal(api.validSave({}), false);
  assert.equal(api.validSave({ keys: 'nope' }), false);
  assert.equal(api.validSave({ keys: [12] }), false);
  assert.equal(api.validSave({ keys: ['bad-key'] }), false);
  assert.equal(api.validSave({ keys: ['1:2'], level: 'x' }), true);
});

test('readSave 先读已知键，再扫描 human-archive* 备用键', () => {
  const save = sampleSave();
  const storage = makeStorage();
  storage.setItem(SAVE_KEY, JSON.stringify(save));
  let { api } = boot(storage);
  let found = api.readSave();
  assert.equal(found.key, SAVE_KEY);
  assert.equal(found.data.keys.length, 3);

  // 游戏更新换了键名时也能找到
  const storage2 = makeStorage({ junk: 'x', 'human-archive-pixel-3': JSON.stringify(save) });
  api = boot(storage2).api;
  found = api.readSave();
  assert.equal(found.key, 'human-archive-pixel-3');

  // 没有存档
  api = boot(makeStorage()).api;
  assert.equal(api.readSave(), null);
});

test('summarize 统计卡数、等级和卡包', () => {
  const { api } = boot();
  const s = api.summarize(sampleSave());
  assert.equal(s.cards, 3);
  assert.equal(s.level, 7);
  assert.equal(s.packs, 13);
  assert.equal(s.draws, 41);
});

test('hashSave 对键顺序不敏感，对内容敏感', () => {
  const { api } = boot();
  const a = { keys: ['1:2'], level: { lv: 3, charge: 1 }, packs: { 'base:1': 2 } };
  const b = { packs: { 'base:1': 2 }, level: { charge: 1, lv: 3 }, keys: ['1:2'] };
  assert.equal(api.hashSave(a), api.hashSave(b));
  b.packs['base:1'] = 3;
  assert.notEqual(api.hashSave(a), api.hashSave(b));
});

test('makeEnvelope / parseEnvelope 往返一致，也接受原始存档', () => {
  const { api } = boot();
  const save = sampleSave();
  const envelope = api.makeEnvelope(save, SAVE_KEY, 'dev-abcd');
  assert.equal(envelope.format, '100bcards-save-sync');
  assert.equal(envelope.version, 1);
  assert.equal(envelope.device, 'dev-abcd');
  assert.ok(!Number.isNaN(Date.parse(envelope.savedAt)));

  const roundTrip = api.parseEnvelope(JSON.parse(JSON.stringify(envelope)));
  assert.deepEqual(roundTrip.data, save);
  assert.equal(roundTrip.meta.device, 'dev-abcd');

  // 直接导入游戏原始 JSON 也可以
  const raw = api.parseEnvelope(save);
  assert.deepEqual(raw.data, save);
  assert.equal(raw.meta, null);
});

test('parseEnvelope 拒绝垃圾数据', () => {
  const { api } = boot();
  assert.throws(() => api.parseEnvelope(null), /存档/);
  assert.throws(() => api.parseEnvelope('abc'), /存档/);
  assert.throws(() => api.parseEnvelope([]), /存档/);
  assert.throws(() => api.parseEnvelope({ format: '100bcards-save-sync', version: 1 }), /校验失败/);
  assert.throws(() => api.parseEnvelope({ format: '100bcards-save-sync', version: 99, save: sampleSave() }), /版本/);
  assert.throws(() => api.parseEnvelope({ hello: 'world' }), /不是 1000亿分之一/);
});

test('decide 覆盖三路比较的各种情况', () => {
  const { api } = boot();
  const decide = api.decide;

  assert.equal(decide({ localHash: 'L', remoteHash: '', baseHash: '' }).action, 'push');
  assert.equal(decide({ localHash: 'A', remoteHash: 'A', baseHash: 'A' }).action, 'synced');

  // 本机没动，云端变了 → 拉取
  assert.equal(decide({ localHash: 'A', remoteHash: 'B', baseHash: 'A' }).action, 'pull');

  // 云端没动，本机变了 → 上传
  assert.equal(decide({ localHash: 'B', remoteHash: 'A', baseHash: 'A' }).action, 'push');

  // 两边都变了 → 冲突
  assert.equal(decide({ localHash: 'B', remoteHash: 'C', baseHash: 'A' }).action, 'conflict');

  // 首次同步：本机空存档 → 取云端
  assert.equal(decide({ localHash: 'E', remoteHash: 'C', baseHash: '', localEmpty: true }).action, 'pull');

  // 首次同步：两边都有东西 → 冲突，不擅自覆盖
  assert.equal(decide({ localHash: 'B', remoteHash: 'C', baseHash: '' }).action, 'conflict');
});

test('本地备份只保留最近 3 份', () => {
  const { api, storage } = boot();
  for (let i = 0; i < 5; i += 1) assert.equal(api.backupRaw('{"n":' + i + '}'), true);
  const keys = api.backupKeys();
  assert.equal(keys.length, 3);
  for (const key of keys) {
    assert.ok(key.startsWith('100bcards-sync:backup:'));
    assert.ok(storage.getItem(key));
  }
});

test('loadMeta 提供默认设置并生成设备 ID', () => {
  const { api, storage } = boot();
  const meta = api.loadMeta();
  assert.equal(meta.token, '');
  assert.equal(meta.autoPush, true);
  assert.equal(meta.autoPull, false);
  assert.match(meta.deviceId, /^dev-[0-9a-f]{8}$/);

  storage.setItem(api.META_KEY, JSON.stringify({ token: 't0ken', gistId: 'abc' }));
  const loaded = api.loadMeta();
  assert.equal(loaded.token, 't0ken');
  assert.equal(loaded.gistId, 'abc');
  assert.match(loaded.deviceId, /^dev-[0-9a-f]{8}$/);
});
