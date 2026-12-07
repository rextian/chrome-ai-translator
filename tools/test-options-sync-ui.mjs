import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../lib/i18n.js';
import { deriveSyncKey, encryptSettings } from '../lib/sync-crypto.js';
import { DEFAULT_SETTINGS } from '../lib/presets.js';
import { createAccountManager } from '../background/account.js';

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...names) { names.forEach((name) => this.values.add(name)); }
  toggle(name, force) {
    if (force === true) this.values.add(name);
    else if (force === false) this.values.delete(name);
    else if (this.values.has(name)) this.values.delete(name);
    else this.values.add(name);
  }
}

class FakeElement {
  constructor(id = '') {
    this.id = id;
    this.value = '';
    this.checked = false;
    this.textContent = '';
    this.innerHTML = '';
    this.href = '';
    this.title = '';
    this.disabled = false;
    this.hidden = false;
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.listeners = {};
    this.classList = new FakeClassList();
    this.className = '';
  }
  appendChild(child) { this.children.push(child); return child; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  setAttribute(name, value) { this[name] = value; }
  focus() {}
  async click() {
    for (const fn of this.listeners.click || []) await fn({ preventDefault() {} });
  }
}

const html = readFileSync(new URL('../options/options.html', import.meta.url), 'utf8');
const elements = new Map();
for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
  elements.set(match[1], new FakeElement(match[1]));
}
elements.get('mfaArea').style.display = 'none';

globalThis.document = {
  documentElement: { lang: '' },
  title: '',
  getElementById: (id) => elements.get(id) || null,
  querySelectorAll: () => [],
  createElement: () => new FakeElement()
};

const USERNAME = 'home@example.com';
const PASSWORD = 'home-password';
const localData = new Map();
const syncData = {
  settings: {
    provider: 'kimi',
    targetLang: 'zh-CN',
    providers: { kimi: { apiKey: 'old-home-key' } },
    asr: { preset: 'siliconflow', apiKey: 'old-asr-key' }
  }
};
const cloudSettings = {
  ...clone(DEFAULT_SETTINGS),
  provider: 'deepseek',
  targetLang: 'en',
  autoTranslate: true,
  pageDisplayMode: 'replace',
  subtitleEnabled: false,
  showOriginal: false,
  _updatedAt: Date.now()
};
cloudSettings.providers.deepseek.apiKey = 'cloud-deepseek-key';
cloudSettings.asr = { preset: 'groq', apiKey: 'cloud-asr-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' };
const key = await deriveSyncKey(PASSWORD, USERNAME);
const cloud = { ciphertext: await encryptSettings(key, cloudSettings), updatedAt: cloudSettings._updatedAt };

const chromeMock = {
  storage: {
    sync: {
      get: async () => ({ settings: clone(syncData.settings) }),
      set: async ({ settings }) => { syncData.settings = clone(settings); }
    },
    local: {
      get: async (key) => ({ [key]: localData.get(key) }),
      set: async (values) => Object.entries(values).forEach(([key, value]) => localData.set(key, clone(value))),
      remove: async (key) => localData.delete(key)
    }
  },
  runtime: {
    getManifest: () => ({ version: '1.9.1' }),
    sendMessage: async (msg) => account.handleMessage(msg)
  },
  tabs: { create: async () => {} }
};
globalThis.chrome = chromeMock;

const account = createAccountManager({
  getSettings: async () => clone(syncData.settings),
  pushSettingsToStorage: async (settings) => { syncData.settings = clone(settings); },
  tr: (_settings, key, vars) => globalThis.AI_TR_I18N.t('zh-CN', key, vars)
});

globalThis.fetch = async (url, options = {}) => {
  const u = new URL(String(url));
  if (u.pathname === '/oauth/token.php') {
    return Response.json({ access_token: 'home-access', refresh_token: 'home-refresh', expires_in: 3600, user: { username: USERNAME } });
  }
  if (u.pathname === '/api/config.php') {
    if (options.method === 'PUT') return Response.json({ code: 0, ok: true });
    return Response.json({ code: 0, data: cloud });
  }
  throw new Error(`unexpected request: ${url}`);
};

await import('../options/options.js');
for (let i = 0; i < 100 && !(elements.get('btnLogin').listeners.click?.length && elements.get('provider').children.length); i++) {
  await new Promise((resolve) => setTimeout(resolve, 10));
}
assert.ok(elements.get('btnLogin').listeners.click?.length, '设置页未完成初始化');
assert.equal(elements.get('llmKey').value, 'old-home-key');

elements.get('accountUsername').value = USERNAME;
elements.get('accountPassword').value = PASSWORD;
await elements.get('btnLogin').click();

assert.equal(syncData.settings.provider, 'deepseek', '云端设置未写入存储');
assert.equal(syncData.settings.providers.deepseek.apiKey, 'cloud-deepseek-key', '云端 API Key 未写入存储');
assert.equal(elements.get('provider').value, 'deepseek', '设置页服务商没有随云端设置刷新');
assert.equal(elements.get('llmKey').value, 'cloud-deepseek-key', '设置页 API Key 没有随云端设置刷新');
assert.equal(elements.get('targetLang').value, 'en', '目标语言没有刷新');
assert.equal(elements.get('asrPreset').value, 'groq', 'ASR 服务没有刷新');
assert.equal(elements.get('asrKey').value, 'cloud-asr-key', 'ASR Key 没有刷新');
assert.equal(elements.get('autoTranslate').checked, true, '自动翻译开关没有刷新');
assert.equal(elements.get('pageDisplayMode').value, 'replace', '页面显示模式没有刷新');
assert.equal(elements.get('subtitleEnabled').checked, false, '字幕开关没有刷新');
assert.equal(elements.get('showOriginal').checked, false, '直播原文开关没有刷新');

// 云端再次更新后，「立即同步」也必须刷新同一批表单字段
const manualCloudSettings = clone(cloudSettings);
manualCloudSettings.providers.deepseek.apiKey = 'cloud-deepseek-key-v2';
manualCloudSettings.targetLang = 'ja';
manualCloudSettings.asr.apiKey = 'cloud-asr-key-v2';
manualCloudSettings._updatedAt = Date.now() + 1000;
cloud.ciphertext = await encryptSettings(key, manualCloudSettings);
cloud.updatedAt = manualCloudSettings._updatedAt;
await elements.get('btnSyncNow').click();
assert.equal(syncData.settings.providers.deepseek.apiKey, 'cloud-deepseek-key-v2');
assert.equal(elements.get('llmKey').value, 'cloud-deepseek-key-v2', '立即同步后 API Key 没有刷新');
assert.equal(elements.get('targetLang').value, 'ja', '立即同步后目标语言没有刷新');
assert.equal(elements.get('asrKey').value, 'cloud-asr-key-v2', '立即同步后 ASR Key 没有刷新');

console.log('PASS: 登录下载及立即同步后，设置页表单与云端存储一致');
