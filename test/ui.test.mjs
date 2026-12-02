import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
const code = readFileSync(path.join(here, '..', 'userscript', '100bcards-sync.user.js'), 'utf8');

let JSDOM = null;
let VirtualConsole = null;
try {
  ({ JSDOM, VirtualConsole } = await import('jsdom'));
} catch (e) {
  JSDOM = null;
}
const jsdomMissing = JSDOM ? false : '未安装 jsdom（npm install 后再运行）';
const openWindows = new Set();

test.afterEach(() => {
  for (const window of openWindows) window.close();
  openWindows.clear();
});

const GAME_KEY = 'human-archive-pixel-2';
const META_KEY = '100bcards-sync:meta';

function saveA() {
  return { keys: ['1:2', '3:4'], packs: { 'base:1': 2 }, level: { lv: 2, charge: 1 }, draws: 5 };
}

function saveB() {
  return { keys: ['1:2', '3:4', '7:8'], packs: { 'base:1': 9 }, level: { lv: 5, charge: 40 }, draws: 30 };
}

function envelopeFor(save, savedAt) {
  return {
    format: '100bcards-save-sync',
    version: 1,
    savedAt: savedAt || new Date().toISOString(),
    device: 'dev-pc',
    gameKey: GAME_KEY,
    save: save
  };
}

function coreApi() {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://100bcards.com/',
    runScripts: 'outside-only'
  });
  dom.window.__100BCARDS_SYNC_TEST__ = true;
  dom.window.localStorage.clear();
  dom.window.eval(code);
  return dom.window.__100bcardsSync;
}

const core = JSDOM ? coreApi() : null;

function boot(options) {
  const opts = options || {};
  const virtualConsole = new VirtualConsole();
  const errors = [];
  virtualConsole.on('jsdomError', (err) => {
    // location.reload 在 jsdom 里没有实现，属于预期噪声
    if (!/Not implemented/.test(err.message)) errors.push(err.message);
  });
  const dom = new JSDOM('<!doctype html><html><head><title>1 in 100 Billion</title></head><body><div id="app"></div></body></html>', {
    url: 'https://100bcards.com/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole
  });
  openWindows.add(dom.window);
  const { window } = dom;
  const doc = window.document;
  window.localStorage.setItem(GAME_KEY, JSON.stringify(opts.save || saveA()));
  if (opts.meta) window.localStorage.setItem(META_KEY, JSON.stringify(opts.meta));
  window.confirm = () => (opts.confirm === undefined ? true : opts.confirm);

  const requests = [];
  window.GM_xmlhttpRequest = (req) => {
    let body = null;
    try { body = req.data ? JSON.parse(req.data) : null; } catch (e) { body = req.data; }
    const record = { method: req.method, url: req.url, body, headers: req.headers };
    requests.push(record);
    setTimeout(() => {
      let result;
      try {
        result = (opts.handler || (() => ({ status: 404, json: {} })))(record);
      } catch (e) {
        if (req.onerror) req.onerror(e);
        return;
      }
      if (!result) { if (req.onerror) req.onerror(new Error('no handler result')); return; }
      if (req.onload) req.onload({ status: result.status || 200, responseText: result.text !== undefined ? result.text : JSON.stringify(result.json || {}) });
    }, 0);
  };

  window.eval(code);
  return { dom, window, doc, requests, errors };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gistJson(content) {
  return { status: 200, json: { id: 'g1', files: { '100bcards-save.json': { content: content, truncated: false } } } };
}

function bannerButtons(doc) {
  return [...doc.querySelectorAll('#bcs-banner .bcs-btn')];
}

test('面板能加载并显示本机存档摘要', { skip: jsdomMissing }, async () => {
  const { window, doc, errors } = boot({});
  await wait(0);
  doc.getElementById('bcs-fab').click();
  const status = doc.getElementById('bcs-status').textContent;
  assert.match(status, /本机：2 张卡/);
  assert.match(status, /Lv\.2/);
  assert.ok(doc.getElementById('bcs-panel'));
  assert.equal(errors.length, 0, errors.join('\n'));
  window.close();
});

test('检测到云端更新后，点「载入并刷新」会写入存档并备份本机', { skip: jsdomMissing }, async () => {
  const localSave = saveA();
  const remoteSave = saveB();
  const meta = {
    token: 't0ken', gistId: 'g1', autoPush: true, autoPull: false,
    deviceId: 'dev-phone', baseHash: core.hashSave(localSave)
  };
  const { window, doc } = boot({
    save: localSave,
    meta: meta,
    handler: () => gistJson(JSON.stringify(envelopeFor(remoteSave, '2026-12-02T10:00:00.000Z')))
  });
  await wait(100);
  const banner = doc.getElementById('bcs-banner');
  assert.ok(banner, '应出现「云端有更新」提示');
  assert.match(banner.textContent, /云端有更新/);

  const loadButton = bannerButtons(doc).find((b) => b.textContent === '载入并刷新');
  assert.ok(loadButton);
  loadButton.click();
  await wait(20);

  const written = JSON.parse(window.localStorage.getItem(GAME_KEY));
  assert.deepEqual(written, remoteSave);

  const metaAfter = JSON.parse(window.localStorage.getItem(META_KEY));
  assert.equal(metaAfter.baseHash, core.hashSave(remoteSave));

  const backups = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key && key.startsWith('100bcards-sync:backup:')) backups.push(key);
  }
  assert.ok(backups.length >= 1, '导入前应自动备份');
  assert.deepEqual(JSON.parse(window.localStorage.getItem(backups[0])), localSave);
  window.close();
});

test('手动「上传到云端」会写入 Gist 并更新基线', { skip: jsdomMissing }, async () => {
  const save = saveA();
  const meta = {
    token: 't0ken', gistId: 'g1', autoPush: true, autoPull: false,
    deviceId: 'dev-phone', baseHash: core.hashSave(save)
  };
  const { window, doc, requests } = boot({
    save: save,
    meta: meta,
    handler: () => gistJson(JSON.stringify(envelopeFor(save)))
  });
  await wait(50);
  doc.getElementById('bcs-fab').click();
  doc.querySelector('[data-act="push"]').click();
  await wait(100);

  const patch = requests.filter((r) => r.method === 'PATCH');
  assert.equal(patch.length, 1);
  assert.match(patch[0].url, /\/gists\/g1$/);
  const content = patch[0].body.files['100bcards-save.json'].content;
  const envelope = JSON.parse(content);
  assert.equal(envelope.format, '100bcards-save-sync');
  assert.deepEqual(envelope.save, save);
  assert.equal(envelope.device, 'dev-phone');

  const metaAfter = JSON.parse(window.localStorage.getItem(META_KEY));
  assert.equal(metaAfter.baseHash, core.hashSave(save));
  window.close();
});

test('导入文件内容会在确认前显示摘要，取消时不改存档', { skip: jsdomMissing }, async () => {
  const save = saveA();
  const { window, doc } = boot({ save: save, confirm: false });
  await wait(0);
  doc.getElementById('bcs-fab').click();
  doc.querySelector('[data-act="import-paste"]').click();
  doc.getElementById('bcs-paste-text').value = JSON.stringify(envelopeFor(saveB()));
  doc.querySelector('[data-act="paste-ok"]').click();
  await wait(20);
  assert.deepEqual(JSON.parse(window.localStorage.getItem(GAME_KEY)), save);
  window.close();
});
