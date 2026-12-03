// ==UserScript==
// @name         1000亿分之一 · 存档互通
// @name:en      1 in 100 Billion · Save Sync
// @namespace    https://github.com/si6moonlxy-cyber/100bcards-sync
// @version      1.0.2
// @description  导出 / 导入 100bcards.com 存档，并可用私有 GitHub Gist 在电脑和手机之间同步进度
// @description:en Export and import 100bcards.com saves, with optional sync between desktop and mobile through your own secret GitHub Gist.
// @author       si6moonlxy-cyber
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/si6moonlxy-cyber/100bcards-sync/main/userscript/100bcards-sync.user.js
// @updateURL    https://raw.githubusercontent.com/si6moonlxy-cyber/100bcards-sync/main/userscript/100bcards-sync.user.js
// @match        https://100bcards.com/*
// @match        https://www.100bcards.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @connect      api.github.com
// @connect      gist.githubusercontent.com
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* ===================== 常量 ===================== */

  const GAME_KEY = 'human-archive-pixel-2';
  const GAME_KEY_PATTERN = /^human-archive/;
  const META_KEY = '100bcards-sync:meta';
  const BACKUP_PREFIX = '100bcards-sync:backup:';
  const ENVELOPE_FORMAT = '100bcards-save-sync';
  const ENVELOPE_VERSION = 1;
  const GIST_FILE = '100bcards-save.json';
  const API_BASE = 'https://api.github.com';
  const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=100bcards-sync';

  const TICK_MS = 8000;          // 同步轮询间隔
  const REMOTE_POLL_MS = 30000;  // 本地没有改动时，多久去云端看一眼
  const PUSH_QUIET_MS = 6000;    // 本机改动后安静多久才自动上传
  const SAVE_KEY_RE = /^\d{1,12}:\d{1,4}$/;

  /* ===================== 小工具 ===================== */

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function safeSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  function safeRemove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }

  function parseJson(text) {
    try { return JSON.parse(text); } catch (e) { return undefined; }
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function timeLabel(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  // 稳定的字符串化：对象键排序，数组保持顺序，用于跨设备比较存档是否相同
  function canonical(value) {
    if (value === null || typeof value !== 'object') {
      const text = JSON.stringify(value);
      return text === undefined ? 'null' : text;
    }
    if (Array.isArray(value)) {
      return '[' + value.map(canonical).join(',') + ']';
    }
    const keys = Object.keys(value).sort();
    return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + canonical(value[k]); }).join(',') + '}';
  }

  function hashText(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0') + '-' + text.length.toString(16);
  }

  function hashSave(data) {
    return data ? hashText(canonical(data)) : '';
  }

  /* ===================== 存档模型 ===================== */

  // 游戏的存档是 { keys: ["123:45", ...], level: {...}, packs: {...}, ... }
  function validSave(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (!Array.isArray(value.keys)) return false;
    for (let i = 0; i < value.keys.length; i += 1) {
      const key = value.keys[i];
      if (typeof key !== 'string' || !SAVE_KEY_RE.test(key)) return false;
    }
    return true;
  }

  function summarize(data) {
    const out = { cards: 0, level: 0, packs: 0, draws: 0 };
    if (!data || typeof data !== 'object') return out;
    if (Array.isArray(data.keys)) out.cards = data.keys.length;
    if (data.level && typeof data.level === 'object' && Number(data.level.lv) > 0) {
      out.level = Number(data.level.lv);
    }
    if (data.packs && typeof data.packs === 'object') {
      Object.keys(data.packs).forEach(function (k) {
        const n = Number(data.packs[k]);
        if (Number.isFinite(n) && n > 0) out.packs += n;
      });
    }
    if (Number.isFinite(Number(data.draws))) out.draws = Number(data.draws);
    return out;
  }

  // 读取游戏存档：先找已知键，找不到再扫描 human-archive*（防游戏更新换键名）
  function readSave() {
    const exact = safeGet(GAME_KEY);
    if (exact) {
      const data = parseJson(exact);
      if (validSave(data)) return { key: GAME_KEY, raw: exact, data: data };
    }
    let length = 0;
    try { length = localStorage.length; } catch (e) { length = 0; }
    for (let i = 0; i < length; i += 1) {
      let key = null;
      try { key = localStorage.key(i); } catch (e) { key = null; }
      if (!key || key === GAME_KEY || !GAME_KEY_PATTERN.test(key)) continue;
      const raw = safeGet(key);
      const data = raw ? parseJson(raw) : undefined;
      if (validSave(data)) return { key: key, raw: raw, data: data };
    }
    return null;
  }

  /* ===================== 存档信封（导出格式） ===================== */

  function makeEnvelope(data, gameKey, deviceId) {
    return {
      format: ENVELOPE_FORMAT,
      version: ENVELOPE_VERSION,
      savedAt: new Date().toISOString(),
      device: deviceId || '',
      gameKey: gameKey || GAME_KEY,
      summary: summarize(data),
      save: data
    };
  }

  // 同时接受本项目信封和游戏原始存档
  function parseEnvelope(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('不是有效的存档 JSON（应当是一个对象）');
    }
    if (value.format === ENVELOPE_FORMAT) {
      if (typeof value.version === 'number' && value.version > ENVELOPE_VERSION) {
        throw new Error('存档版本比脚本新（v' + value.version + '），请更新脚本');
      }
      if (!validSave(value.save)) throw new Error('存档内容校验失败：缺少合法的 keys 数组');
      return {
        data: value.save,
        meta: {
          savedAt: typeof value.savedAt === 'string' ? value.savedAt : '',
          device: typeof value.device === 'string' ? value.device : '',
          summary: value.summary && typeof value.summary === 'object' ? value.summary : summarize(value.save)
        }
      };
    }
    if (validSave(value)) return { data: value, meta: null };
    throw new Error('这不是 1000亿分之一 的存档：找不到 keys 数组');
  }

  /* ===================== 同步决策（纯函数） ===================== */

  // 三路比较：本机 / 云端 / 上次同步时的基线
  function decide(state) {
    const localHash = state.localHash || '';
    const remoteHash = state.remoteHash || '';
    const baseHash = state.baseHash || '';
    if (!remoteHash) return { action: 'push', reason: '云端还没有存档' };
    if (localHash === remoteHash) return { action: 'synced', reason: '两边完全一致' };
    if (baseHash && localHash === baseHash) return { action: 'pull', reason: '本机没动，云端变了' };
    if (baseHash && remoteHash === baseHash) return { action: 'push', reason: '云端没动，本机变了' };
    if (!baseHash && state.localEmpty) return { action: 'pull', reason: '本机是空存档，直接取云端' };
    return { action: 'conflict', reason: baseHash ? '两边都改过' : '首次同步且两边都有存档' };
  }

  /* ===================== 本地备份 ===================== */

  function backupKeys() {
    const keys = [];
    let length = 0;
    try { length = localStorage.length; } catch (e) { length = 0; }
    for (let i = 0; i < length; i += 1) {
      let key = null;
      try { key = localStorage.key(i); } catch (e) { key = null; }
      if (key && key.indexOf(BACKUP_PREFIX) === 0) keys.push(key);
    }
    keys.sort();
    return keys;
  }

  function pruneBackups(keep) {
    const keys = backupKeys();
    while (keys.length > keep) {
      safeRemove(keys.shift());
    }
  }

  function backupRaw(raw) {
    if (!raw) return false;
    const key = BACKUP_PREFIX + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    if (!safeSet(key, raw)) {
      pruneBackups(1);
      if (!safeSet(key, raw)) return false;
    }
    pruneBackups(3);
    return true;
  }

  /* ===================== 网络（GitHub API） ===================== */

  function gmRequest(options) {
    return new Promise(function (resolve, reject) {
      const payload = {
        method: options.method,
        url: options.url,
        headers: options.headers,
        timeout: 25000,
        onload: function (res) { resolve({ status: res.status, text: res.responseText || '' }); },
        onerror: function () { reject(new Error('网络错误：检查网络/代理后重试')); },
        ontimeout: function () { reject(new Error('请求 GitHub 超时')); }
      };
      if (options.body !== undefined) payload.data = options.body;
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest(payload);
        return;
      }
      fetch(options.url, {
        method: options.method,
        headers: options.headers,
        body: options.body
      }).then(function (res) {
        return res.text().then(function (text) { resolve({ status: res.status, text: text }); });
      }).catch(reject);
    });
  }

  function ghRequest(path, options) {
    const opts = options || {};
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const url = /^https?:\/\//.test(path) ? path : API_BASE + path;
    return gmRequest({
      method: opts.method || 'GET',
      url: url,
      headers: headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
  }

  function ghJson(path, options) {
    return ghRequest(path, options).then(function (res) {
      if (res.status === 401) throw new Error('GitHub Token 无效或已过期（需要勾选 gist 权限）');
      if (res.status === 403) throw new Error('GitHub 拒绝请求：权限不足或触发了限流');
      if (res.status === 404) throw new Error('Gist 不存在，或当前 Token 无权访问');
      if (res.status < 200 || res.status >= 300) throw new Error('GitHub 返回 HTTP ' + res.status);
      const data = parseJson(res.text);
      if (data === undefined) throw new Error('GitHub 返回内容不是 JSON');
      return data;
    });
  }

  function readRemote(meta) {
    if (!meta.token || !meta.gistId) throw new Error('还没有配置 Token / Gist');
    return ghJson('/gists/' + encodeURIComponent(meta.gistId) + '?t=' + Date.now(), { token: meta.token })
      .then(function (gist) {
        const file = gist.files && gist.files[GIST_FILE];
        if (!file) return { empty: true, hash: '', data: null, savedAt: '' };
        let content = file.content || '';
        if (file.truncated && file.raw_url) {
          // raw_url 本身就能访问 secret gist，不要把 Token 发给另一个域名
          return ghRequest(file.raw_url, {}).then(function (res) {
            if (res.status < 200 || res.status >= 300) throw new Error('读取 Gist 文件失败 HTTP ' + res.status);
            return res.text;
          }).then(function (text) { return parseRemoteContent(text); });
        }
        return parseRemoteContent(content);
      });
  }

  function parseRemoteContent(content) {
    const parsed = parseJson(content);
    if (parsed === undefined) throw new Error('云端文件不是有效 JSON');
    const env = parseEnvelope(parsed);
    return { empty: false, data: env.data, hash: hashSave(env.data), savedAt: env.meta ? env.meta.savedAt : '' };
  }

  function writeRemote(meta, data, gameKey) {
    const envelope = makeEnvelope(data, gameKey, meta.deviceId);
    const content = JSON.stringify(envelope);
    if (!meta.gistId) {
      return ghJson('/gists', {
        method: 'POST',
        token: meta.token,
        body: {
          description: '1000亿分之一 存档同步（100bcards-sync）',
          public: false,
          files: filesPayload(content)
        }
      }).then(function (created) {
        if (!created || !created.id) throw new Error('创建 Gist 失败');
        meta.gistId = created.id;
        return content;
      });
    }
    return ghJson('/gists/' + encodeURIComponent(meta.gistId), {
      method: 'PATCH',
      token: meta.token,
      body: { files: filesPayload(content) }
    }).then(function () { return content; });
  }

  function filesPayload(content) {
    const files = {};
    files[GIST_FILE] = { content: content };
    return files;
  }

  /* ===================== 设备与设置 ===================== */

  function newDeviceId() {
    const bytes = new Uint8Array(4);
    try {
      const c = window.crypto || window.msCrypto;
      if (c && c.getRandomValues) c.getRandomValues(bytes);
    } catch (e) { /* ignore */ }
    let out = 'dev-';
    for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  function loadMeta() {
    const defaults = {
      token: '',
      gistId: '',
      autoPush: true,
      autoPull: false,
      deviceId: '',
      baseHash: '',
      lastSyncAt: 0,
      lastRemoteAt: 0,
      lastRemoteHash: '',
      dismissedHash: '',
      lastRemoteSavedAt: ''
    };
    let stored = {};
    try { stored = parseJson(safeGet(META_KEY) || '{}') || {}; } catch (e) { stored = {}; }
    const merged = Object.assign(defaults, stored);
    if (!merged.deviceId) merged.deviceId = newDeviceId();
    return merged;
  }

  function saveMeta() {
    safeSet(META_KEY, JSON.stringify(meta));
  }

  /* ===================== 测试钩子（仅测试环境） ===================== */

  const TEST = typeof window !== 'undefined' && !!window.__100BCARDS_SYNC_TEST__;

  if (TEST) {
    window.__100bcardsSync = {
      GAME_KEY: GAME_KEY,
      META_KEY: META_KEY,
      BACKUP_PREFIX: BACKUP_PREFIX,
      ENVELOPE_FORMAT: ENVELOPE_FORMAT,
      canonical: canonical,
      hashText: hashText,
      hashSave: hashSave,
      validSave: validSave,
      readSave: readSave,
      summarize: summarize,
      makeEnvelope: makeEnvelope,
      parseEnvelope: parseEnvelope,
      decide: decide,
      backupRaw: backupRaw,
      backupKeys: backupKeys,
      pruneBackups: pruneBackups,
      loadMeta: loadMeta
    };
    return;
  }

  /* ===================== 运行时状态 ===================== */

  const meta = loadMeta();
  let ui = null;
  let busy = false;
  let tickHandle = null;
  let lastSeenHash = '';
  let lastLocalChangeAt = 0;
  let lastBannerKey = '';
  let writeLock = null;
  const logEntries = [];

  /* ===================== UI ===================== */

  function injectStyles() {
    if (document.getElementById('bcs-style')) return;
    const style = document.createElement('style');
    style.id = 'bcs-style';
    style.textContent = [
      '#bcs-fab{position:fixed;left:10px;bottom:96px;z-index:2147483001;padding:8px 12px;',
      'border-radius:999px;border:1px solid rgba(255,214,140,.55);',
      'background:linear-gradient(160deg,#3a2a62,#221540);color:#f6e7c8;',
      'font:13px/1.2 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;',
      'box-shadow:0 4px 14px rgba(0,0,0,.45);cursor:pointer;user-select:none}',
      '#bcs-fab:active{transform:scale(.97)}',
      '#bcs-panel{position:fixed;left:8px;bottom:140px;z-index:2147483002;',
      'width:min(360px,calc(100vw - 16px));max-height:68vh;overflow:auto;',
      'box-sizing:border-box;padding:10px 12px 12px;border-radius:14px;',
      'border:1px solid rgba(255,214,140,.35);background:rgba(26,17,48,.97);color:#efe6d6;',
      'font:12px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;',
      'box-shadow:0 10px 30px rgba(0,0,0,.6);-webkit-overflow-scrolling:touch}',
      '#bcs-panel[hidden]{display:none}',
      '.bcs-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}',
      '.bcs-title{font-size:14px;font-weight:600;color:#f3d79a;letter-spacing:.5px}',
      '.bcs-x{border:0;background:none;color:#cdbfe4;font-size:18px;line-height:1;padding:2px 6px;cursor:pointer}',
      '.bcs-row{display:flex;gap:6px;margin:6px 0}',
      '.bcs-btn{flex:1;min-width:0;padding:7px 8px;border-radius:9px;cursor:pointer;',
      'border:1px solid rgba(255,214,140,.3);background:rgba(255,255,255,.06);color:#f3e9d6;',
      'font:12px/1.2 inherit}',
      '.bcs-btn:active{background:rgba(255,255,255,.14)}',
      '.bcs-btn.bcs-primary{border-color:rgba(255,214,140,.7);background:rgba(243,215,154,.16)}',
      '.bcs-input{width:100%;box-sizing:border-box;padding:7px 8px;border-radius:9px;',
      'border:1px solid rgba(255,255,255,.18);background:rgba(0,0,0,.35);color:#f3e9d6;font:12px/1.2 inherit}',
      '.bcs-input::placeholder{color:#9b8fb6}',
      '.bcs-status{white-space:pre-line;color:#d9cdec;margin:6px 0 8px;font-size:11.5px}',
      '.bcs-section{margin-top:10px;padding-top:8px;border-top:1px dashed rgba(255,255,255,.14)}',
      '.bcs-label{color:#f3d79a;font-weight:600;margin:2px 0 6px}',
      '.bcs-check{display:flex;align-items:center;gap:6px;margin:6px 0;color:#d9cdec}',
      '.bcs-check input{accent-color:#f3d79a}',
      '.bcs-note{color:#9b8fb6;font-size:11px;margin-top:4px}',
      '.bcs-link{color:#f3d79a;text-decoration:underline;cursor:pointer}',
      '.bcs-paste textarea{width:100%;box-sizing:border-box;height:90px;resize:vertical;',
      'border-radius:9px;border:1px solid rgba(255,255,255,.18);background:rgba(0,0,0,.35);',
      'color:#f3e9d6;font:11px/1.4 ui-monospace,Consolas,monospace;padding:6px}',
      '.bcs-log{max-height:88px;overflow:auto;margin-top:8px;padding-top:6px;',
      'border-top:1px dashed rgba(255,255,255,.14);color:#a99bc4;font-size:10.5px;',
      'font-family:ui-monospace,Consolas,monospace;white-space:pre-line}',
      '#bcs-banner{position:fixed;top:8px;left:8px;right:8px;z-index:2147483003;',
      'max-width:560px;margin:0 auto;padding:8px 10px;border-radius:12px;',
      'background:rgba(26,17,48,.98);border:1px solid rgba(255,214,140,.5);color:#f3e9d6;',
      'font:12px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;',
      'box-shadow:0 8px 24px rgba(0,0,0,.55)}',
      '.bcs-banner-text{margin-bottom:6px}',
      '.bcs-banner-actions{display:flex;gap:6px;flex-wrap:wrap}',
      '.bcs-banner-actions .bcs-btn{flex:0 1 auto;padding:6px 10px}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  function buildPanel() {
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.id = 'bcs-fab';
    fab.textContent = '存档同步';
    fab.addEventListener('click', function () { togglePanel(); });
    document.body.appendChild(fab);

    const panel = document.createElement('div');
    panel.id = 'bcs-panel';
    panel.hidden = true;
    panel.innerHTML = [
      '<div class="bcs-head"><span class="bcs-title">存档同步 · 1000亿分之一</span>',
      '<button type="button" class="bcs-x" data-act="close" aria-label="收起">×</button></div>',
      '<div class="bcs-status" id="bcs-status">读取存档中…</div>',
      '<div class="bcs-row">',
      '<button type="button" class="bcs-btn" data-act="export-file">导出文件</button>',
      '<button type="button" class="bcs-btn" data-act="export-copy">复制 JSON</button>',
      '</div>',
      '<div class="bcs-row">',
      '<button type="button" class="bcs-btn" data-act="import-file">导入文件</button>',
      '<button type="button" class="bcs-btn" data-act="import-paste">粘贴导入</button>',
      '</div>',
      '<div class="bcs-paste" id="bcs-paste" hidden>',
      '<textarea id="bcs-paste-text" spellcheck="false" placeholder="在这里粘贴存档 JSON"></textarea>',
      '<div class="bcs-row">',
      '<button type="button" class="bcs-btn bcs-primary" data-act="paste-ok">确认导入</button>',
      '<button type="button" class="bcs-btn" data-act="paste-cancel">取消</button>',
      '</div>',
      '</div>',
      '<div class="bcs-section">',
      '<div class="bcs-label">GitHub 云同步（可选）</div>',
      '<div class="bcs-row">',
      '<input id="bcs-token" class="bcs-input" type="password" autocomplete="off" spellcheck="false" placeholder="GitHub Token（gist 权限）">',
      '</div>',
      '<div class="bcs-row">',
      '<button type="button" class="bcs-btn" data-act="save-token">保存 Token</button>',
      '<button type="button" class="bcs-btn" data-act="test">测试连接</button>',
      '</div>',
      '<div class="bcs-row">',
      '<input id="bcs-gist" class="bcs-input" spellcheck="false" placeholder="Gist ID（留空则自动创建）">',
      '</div>',
      '<div class="bcs-row">',
      '<button type="button" class="bcs-btn bcs-primary" data-act="push">上传到云端</button>',
      '<button type="button" class="bcs-btn" data-act="pull">从云端载入</button>',
      '</div>',
      '<label class="bcs-check"><input id="bcs-autopush" type="checkbox"> 自动上传（改动后几秒）</label>',
      '<label class="bcs-check"><input id="bcs-autopull" type="checkbox"> 自动拉取并刷新</label>',
      '<div class="bcs-note">Token 只保存在本机；存档写入你自己的私有 Gist。',
      ' <a class="bcs-link" href="' + TOKEN_URL + '" target="_blank" rel="noopener noreferrer">去创建 Token</a>',
      '</div>',
      '</div>',
      '<div class="bcs-log" id="bcs-log"></div>'
    ].join('');
    document.body.appendChild(panel);

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.id = 'bcs-file';
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', function () {
      const file = fileInput.files && fileInput.files[0];
      if (file) readFile(file);
      fileInput.value = '';
    });
    document.body.appendChild(fileInput);

    ui = {
      fab: fab,
      panel: panel,
      status: panel.querySelector('#bcs-status'),
      paste: panel.querySelector('#bcs-paste'),
      pasteText: panel.querySelector('#bcs-paste-text'),
      token: panel.querySelector('#bcs-token'),
      gist: panel.querySelector('#bcs-gist'),
      autoPush: panel.querySelector('#bcs-autopush'),
      autoPull: panel.querySelector('#bcs-autopull'),
      log: panel.querySelector('#bcs-log'),
      fileInput: fileInput
    };

    if (meta.token) ui.token.value = meta.token;
    if (meta.gistId) ui.gist.value = meta.gistId;
    ui.autoPush.checked = !!meta.autoPush;
    ui.autoPull.checked = !!meta.autoPull;

    panel.addEventListener('click', function (event) {
      const target = event.target;
      const btn = target && target.closest ? target.closest('[data-act]') : null;
      if (!btn) return;
      const act = btn.getAttribute('data-act');
      if (act === 'close') { hidePanel(); return; }
      if (act === 'export-file') { doExportFile(); return; }
      if (act === 'export-copy') { doExportCopy(); return; }
      if (act === 'import-file') { ui.fileInput.click(); return; }
      if (act === 'import-paste') { ui.paste.hidden = !ui.paste.hidden; return; }
      if (act === 'paste-cancel') { ui.paste.hidden = true; ui.pasteText.value = ''; return; }
      if (act === 'paste-ok') { importFromText(ui.pasteText.value); return; }
      if (act === 'save-token') { saveTokenFromInput(); return; }
      if (act === 'test') { testConnection(); return; }
      if (act === 'push') { doPush(); return; }
      if (act === 'pull') { doPull(); return; }
    });

    ui.token.addEventListener('change', function () { saveTokenFromInput(); });
    ui.gist.addEventListener('change', function () {
      meta.gistId = ui.gist.value.trim();
      saveMeta();
      logLine(meta.gistId ? '已设置 Gist ID：' + meta.gistId : '已清空 Gist ID');
      renderStatus();
    });
    ui.autoPush.addEventListener('change', function () {
      meta.autoPush = ui.autoPush.checked;
      saveMeta();
      logLine(meta.autoPush ? '已开启自动上传' : '已关闭自动上传');
    });
    ui.autoPull.addEventListener('change', function () {
      meta.autoPull = ui.autoPull.checked;
      saveMeta();
      logLine(meta.autoPull ? '已开启自动拉取' : '已关闭自动拉取');
      if (meta.autoPull) tick(true).catch(function () { /* ignore */ });
    });
  }

  function togglePanel() {
    if (!ui) return;
    if (ui.panel.hidden) {
      ui.panel.hidden = false;
      renderStatus();
    } else {
      hidePanel();
    }
  }

  function hidePanel() {
    if (ui) ui.panel.hidden = true;
  }

  function renderStatus() {
    if (!ui || !ui.status) return;
    const save = readSave();
    const lines = [];
    if (!save) {
      lines.push('本机：还没读到存档，先抽一张卡');
    } else {
      const s = summarize(save.data);
      lines.push('本机：' + s.cards + ' 张卡' + (s.level ? ' · Lv.' + s.level : '') + (s.packs ? ' · 卡包 ' + s.packs + ' 张' : ''));
      if (meta.token && meta.gistId && meta.baseHash) {
        lines.push(hashSave(save.data) !== meta.baseHash ? '状态：有未同步改动' : '状态：与云端一致');
      }
    }
    if (!meta.token) lines.push('云端：未配置（可作为纯导入导出工具）');
    else if (!meta.gistId) lines.push('云端：上传时自动创建私有 Gist');
    else if (meta.lastSyncAt) lines.push('云端：上次同步 ' + timeLabel(meta.lastSyncAt) + ' · Gist ' + meta.gistId.slice(0, 8));
    else lines.push('云端：已配置，尚未同步');
    ui.status.textContent = lines.join('\n');
  }

  function renderLog() {
    if (!ui || !ui.log) return;
    ui.log.textContent = logEntries.join('\n');
  }

  function logLine(text) {
    const d = new Date();
    logEntries.unshift(pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ' ' + text);
    if (logEntries.length > 40) logEntries.length = 40;
    renderLog();
    try { console.log('[100bcards-sync] ' + text); } catch (e) { /* ignore */ }
  }

  function removeBanner() {
    const el = document.getElementById('bcs-banner');
    if (el) el.remove();
    lastBannerKey = '';
  }

  function showBanner(text, actions, sticky) {
    const key = text + '|' + (actions || []).map(function (a) { return a.label; }).join(',');
    if (sticky && key === lastBannerKey) return;
    removeBanner();
    if (sticky) lastBannerKey = key;

    const bar = document.createElement('div');
    bar.id = 'bcs-banner';
    const msg = document.createElement('div');
    msg.className = 'bcs-banner-text';
    msg.textContent = text;
    bar.appendChild(msg);

    const box = document.createElement('div');
    box.className = 'bcs-banner-actions';
    (actions || []).forEach(function (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bcs-btn' + (action.primary ? ' bcs-primary' : '');
      btn.textContent = action.label;
      btn.addEventListener('click', function () {
        removeBanner();
        try { action.run(); } catch (err) { fail(err); }
      });
      box.appendChild(btn);
    });
    if (!actions || !actions.length) {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'bcs-btn';
      close.textContent = '关闭';
      close.addEventListener('click', removeBanner);
      box.appendChild(close);
    }
    bar.appendChild(box);
    document.body.appendChild(bar);

    if (!sticky) {
      setTimeout(function () {
        const el = document.getElementById('bcs-banner');
        if (el === bar) el.remove();
      }, 4000);
    }
  }

  function toast(text) {
    showBanner(text, []);
  }

  function fail(err) {
    const message = err && err.message ? err.message : String(err);
    toast(message);
    logLine('失败：' + message);
  }

  /* ===================== 导入 / 导出 ===================== */

  function buildEnvelopeText() {
    const save = readSave();
    if (!save || !save.data) {
      toast('本机还没有存档，先打开游戏抽一张卡');
      return null;
    }
    const envelope = makeEnvelope(save.data, save.key, meta.deviceId);
    return { save: save, envelope: envelope, text: JSON.stringify(envelope) };
  }

  function doExportFile() {
    const out = buildEnvelopeText();
    if (!out) return;
    const blob = new Blob([out.text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const d = new Date();
    const name = '100bcards-save-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) +
      '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + '.json';
    const release = function () { setTimeout(function () { URL.revokeObjectURL(url); }, 5000); };
    const clickAnchor = function () {
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
    // 安卓 Firefox 会忽略 <a download> 的 blob 下载，优先走 Tampermonkey 的下载 API
    let viaExtension = false;
    if (typeof GM_download === 'function') {
      try {
        GM_download({
          url: url,
          name: name,
          saveAs: false,
          onload: release,
          ontimeout: function () { clickAnchor(); release(); },
          onerror: function () { clickAnchor(); release(); }
        });
        viaExtension = true;
      } catch (e) {
        viaExtension = false;
      }
    }
    if (!viaExtension) {
      clickAnchor();
      release();
    }
    logLine('已导出存档文件（' + summarize(out.save.data).cards + ' 张卡）');
    toast('已开始下载存档文件');
  }

  function doExportCopy() {
    const out = buildEnvelopeText();
    if (!out) return;
    const fallback = function () {
      const ta = document.createElement('textarea');
      ta.value = out.text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      toast(ok ? '已复制到剪贴板' : '复制失败，请改用「导出文件」');
      if (ok) logLine('已复制存档 JSON');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(out.text).then(function () {
        logLine('已复制存档 JSON');
        toast('已复制到剪贴板');
      }).catch(fallback);
    } else {
      fallback();
    }
  }

  function readFile(file) {
    const reader = new FileReader();
    reader.onload = function () { importFromText(String(reader.result || '')); };
    reader.onerror = function () { toast('读取文件失败'); };
    reader.readAsText(file);
  }

  function importFromText(text) {
    if (!text || !text.trim()) {
      toast('内容为空');
      return;
    }
    const parsed = parseJson(text);
    if (parsed === undefined) {
      toast('不是有效的 JSON 文件');
      return;
    }
    let env;
    try {
      env = parseEnvelope(parsed);
    } catch (err) {
      toast(err.message);
      return;
    }
    const current = readSave();
    const cur = summarize(current && current.data);
    const inc = summarize(env.data);
    const message = '导入会用这份存档覆盖本机进度。\n\n' +
      '本机：' + cur.cards + ' 张卡' + (cur.level ? ' · Lv.' + cur.level : '') + '\n' +
      '导入：' + inc.cards + ' 张卡' + (inc.level ? ' · Lv.' + inc.level : '') + '\n' +
      (env.meta && env.meta.savedAt ? '\n存档时间：' + env.meta.savedAt + '\n' : '') +
      '\n会先自动备份本机存档，导入后页面刷新。继续？';
    if (!window.confirm(message)) return;
    applySave(env.data, current && current.key, env.meta);
  }

  /* ===================== 写入并刷新 ===================== */

  // 导入时把游戏自己的写存档函数锁掉，避免它在刷新前用旧的内存状态覆盖刚写入的存档
  function lockGameStorage(key) {
    if (writeLock) return;
    const proto = window.Storage && window.Storage.prototype;
    if (!proto || typeof proto.setItem !== 'function') return;
    const orig = proto.setItem;
    const patched = function (k, v) {
      if (k === key) return;
      return orig.call(this, k, v);
    };
    try {
      proto.setItem = patched;
    } catch (e) {
      return;
    }
    if (proto.setItem === patched) writeLock = { key: key, orig: orig };
  }

  function writeSaveRaw(key, text) {
    const proto = window.Storage && window.Storage.prototype;
    const orig = writeLock ? writeLock.orig : proto && proto.setItem;
    if (!orig) throw new Error('无法访问 localStorage');
    orig.call(localStorage, key, text);
  }

  function unlockGameStorage() {
    if (!writeLock) return;
    const proto = window.Storage && window.Storage.prototype;
    try { proto.setItem = writeLock.orig; } catch (e) { /* ignore */ }
    writeLock = null;
  }

  function applySave(data, key, remoteMeta) {
    const current = readSave();
    const targetKey = key || (current && current.key) || GAME_KEY;
    if (current && current.raw) backupRaw(current.raw);
    lockGameStorage(targetKey);
    // 如果刷新没有发生（例如被浏览器拦截），3 秒后把写锁解开，别把游戏自己的保存卡死
    setTimeout(unlockGameStorage, 3000);
    const text = JSON.stringify(data);
    try {
      writeSaveRaw(targetKey, text);
    } catch (err) {
      unlockGameStorage();
      toast('写入失败：浏览器存储空间不足？');
      return;
    }
    const hash = hashSave(data);
    meta.baseHash = hash;
    meta.lastSyncAt = Date.now();
    meta.lastRemoteHash = hash;
    meta.lastRemoteAt = Date.now();
    if (remoteMeta && remoteMeta.savedAt) meta.lastRemoteSavedAt = remoteMeta.savedAt;
    saveMeta();
    logLine('已载入存档（' + summarize(data).cards + ' 张卡），正在刷新');
    location.reload();
  }

  /* ===================== 云同步 ===================== */

  function requireToken() {
    if (!meta.token) {
      toast('先在面板里填写 GitHub Token（需要 gist 权限）');
      return false;
    }
    return true;
  }

  function saveTokenFromInput() {
    if (!ui) return;
    meta.token = ui.token.value.trim();
    saveMeta();
    logLine(meta.token ? 'Token 已保存（只存本机）' : 'Token 已清空');
    renderStatus();
  }

  function testConnection() {
    if (!requireToken()) return;
    toast('正在检查 Token…');
    ghJson('/user', { token: meta.token }).then(function (user) {
      let message = 'Token 有效：' + (user.login || '未知用户');
      if (meta.gistId) {
        return readRemote(meta).then(function (remote) {
          message += remote.empty
            ? '；Gist 里还没有存档'
            : '；云端 ' + summarize(remote.data).cards + ' 张卡（' + (remote.savedAt || '时间未知') + '）';
          toast(message);
          logLine(message);
        });
      }
      toast(message);
      logLine(message);
      return null;
    }).catch(fail);
  }

  function doPush() {
    if (!requireToken()) return;
    const save = readSave();
    if (!save || !save.data) {
      toast('本机还没有存档');
      return;
    }
    busy = true;
    const check = meta.gistId ? readRemote(meta) : Promise.resolve(null);
    check.then(function (remote) {
      const localHash = hashSave(save.data);
      if (remote && !remote.empty && remote.hash !== localHash) {
        const msg = '云端已有另一份存档（' + summarize(remote.data).cards + ' 张卡）。\n\n' +
          '用本机存档覆盖云端吗？\n本机：' + summarize(save.data).cards + ' 张卡';
        if (!window.confirm(msg)) return null;
      }
      return writeRemote(meta, save.data, save.key).then(function () {
        meta.baseHash = localHash;
        meta.lastSyncAt = Date.now();
        meta.lastRemoteHash = localHash;
        meta.lastRemoteAt = Date.now();
        saveMeta();
        if (ui && meta.gistId && !ui.gist.value) ui.gist.value = meta.gistId;
        logLine('已上传到云端（' + summarize(save.data).cards + ' 张卡）');
        renderStatus();
        toast('已上传到云端');
      });
    }).catch(fail).finally(function () {
      busy = false;
    });
  }

  function doPull() {
    if (!requireToken()) return;
    if (!meta.gistId) {
      toast('还没有 Gist：先点「上传到云端」创建一份');
      return;
    }
    busy = true;
    readRemote(meta).then(function (remote) {
      if (remote.empty) {
        toast('云端还没有存档，先上传一次');
        return;
      }
      const current = readSave();
      const cur = summarize(current && current.data);
      const msg = '用云端存档覆盖本机？\n\n' +
        '本机：' + cur.cards + ' 张卡' + (cur.level ? ' · Lv.' + cur.level : '') + '\n' +
        '云端：' + summarize(remote.data).cards + ' 张卡' + (remote.savedAt ? '（' + remote.savedAt + '）' : '') + '\n\n' +
        '会先自动备份本机存档，然后页面刷新。';
      if (!window.confirm(msg)) return;
      applySave(remote.data, current && current.key, remote);
    }).catch(fail).finally(function () {
      busy = false;
    });
  }

  function tick(manual) {
    if (!manual && document.hidden) return Promise.resolve();
    if (!meta.token || !meta.gistId) return Promise.resolve();
    if (busy) return Promise.resolve();
    const save = readSave();
    if (!save || !save.data) return Promise.resolve();

    const localHash = hashSave(save.data);
    if (lastSeenHash && localHash !== lastSeenHash) lastLocalChangeAt = Date.now();
    lastSeenHash = localHash;
    const dirty = localHash !== (meta.baseHash || '');
    const now = Date.now();
    if (!manual) {
      if (!meta.autoPush && !meta.autoPull) return Promise.resolve();
      const due = dirty || meta.autoPull || now - meta.lastRemoteAt >= REMOTE_POLL_MS;
      if (!due) return Promise.resolve();
    }

    busy = true;
    return readRemote(meta).then(function (remote) {
      meta.lastRemoteAt = Date.now();
      const remoteHash = remote.empty ? '' : remote.hash;
      const decision = decide({
        localHash: localHash,
        remoteHash: remoteHash,
        baseHash: meta.baseHash || '',
        localEmpty: (save.data.keys || []).length === 0
      });

      if (decision.action === 'synced') {
        saveMeta();
        renderStatus();
        return;
      }

      if (decision.action === 'push') {
        if (!manual && !meta.autoPush) return;
        if (!manual && Date.now() - lastLocalChangeAt < PUSH_QUIET_MS) return;
        return writeRemote(meta, save.data, save.key).then(function () {
          meta.baseHash = localHash;
          meta.lastSyncAt = Date.now();
          meta.lastRemoteHash = localHash;
          meta.lastRemoteAt = Date.now();
          saveMeta();
          if (ui && meta.gistId && !ui.gist.value) ui.gist.value = meta.gistId;
          logLine('自动上传完成（' + summarize(save.data).cards + ' 张卡）');
          renderStatus();
        });
      }

      if (decision.action === 'pull') {
        if (meta.autoPull && localHash === meta.baseHash) {
          logLine('检测到云端更新，自动载入并刷新');
          applySave(remote.data, save.key, remote);
          return;
        }
        if (remote.hash !== meta.dismissedHash) {
          showBanner('云端有更新（' + summarize(remote.data).cards + ' 张卡' +
            (remote.savedAt ? ' · ' + remote.savedAt : '') + '）', [
            { label: '载入并刷新', primary: true, run: function () { applySave(remote.data, save.key, remote); } },
            { label: '忽略', run: function () { meta.dismissedHash = remote.hash; saveMeta(); } }
          ], true);
        }
        saveMeta();
        renderStatus();
        return;
      }

      if (manual) {
        toast('冲突：本机和云端都改过，请用「上传到云端」或「从云端载入」手动选择');
      } else {
        showBanner('本机和云端都改过，选一个方向', [
          { label: '用本机覆盖云端', primary: true, run: doPush },
          { label: '载入云端', run: function () { applySave(remote.data, save.key, remote); } },
          { label: '稍后', run: function () { /* nothing */ } }
        ], true);
      }
      saveMeta();
    }).catch(function (err) {
      if (manual) fail(err);
      else logLine('同步失败：' + (err && err.message ? err.message : err));
    }).finally(function () {
      busy = false;
    });
  }

  /* ===================== 启动 ===================== */

  function start() {
    try {
      if (!document.body) return;
      injectStyles();
      buildPanel();
      renderStatus();
      setInterval(function () {
        tick(false).catch(function () { /* ignore */ });
        renderStatus();
      }, TICK_MS);
      tick(false).catch(function () { /* ignore */ });
    } catch (err) {
      try { console.error('[100bcards-sync] 启动失败', err); } catch (e) { /* ignore */ }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
