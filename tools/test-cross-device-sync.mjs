import assert from 'node:assert/strict';
import { createAccountManager } from '../background/account.js';

const USERNAME = 'cross-device@example.com';
const PASSWORD = 'cross-device-password';
let cloud = null;
let tokenId = 0;

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createDevice(initialSettings) {
  const localData = new Map();
  const state = { settings: clone(initialSettings) };
  globalThis.chrome = undefined;
  const device = {
    state,
    localData,
    chrome: {
      storage: {
        local: {
          get: async (key) => ({ [key]: localData.get(key) }),
          set: async (values) => Object.entries(values).forEach(([key, value]) => localData.set(key, clone(value))),
          remove: async (key) => localData.delete(key)
        }
      }
    }
  };
  return device;
}

globalThis.fetch = async (url, options = {}) => {
  const u = new URL(String(url));
  if (u.pathname === '/oauth/token.php') {
    const body = JSON.parse(options.body);
    assert.equal(body.grant_type, 'password');
    assert.equal(body.client_id, 'client_6ffc31c8d2983e52');
    tokenId++;
    return Response.json({
      access_token: `access-${tokenId}`,
      refresh_token: `refresh-${tokenId}`,
      expires_in: 3600,
      user: { username: USERNAME }
    });
  }
  if (u.pathname === '/api/config.php') {
    assert.equal(u.searchParams.get('namespace'), 'chrome-ai-translator');
    if (options.method === 'PUT') {
      const body = JSON.parse(options.body);
      assert.equal(body.namespace, 'chrome-ai-translator');
      assert.equal(typeof body.ciphertext, 'string');
      assert.ok(body.updatedAt > 0);
      cloud = { ciphertext: body.ciphertext, updatedAt: body.updatedAt };
      return Response.json({ code: 0, ok: true, updatedAt: body.updatedAt });
    }
    if (!cloud) return Response.json({ code: 40404, error: 'not_found' }, { status: 404 });
    return Response.json({ code: 0, data: cloud });
  }
  throw new Error(`unexpected request: ${url}`);
};

function managerFor(device) {
  const previousChrome = globalThis.chrome;
  globalThis.chrome = device.chrome;
  const manager = createAccountManager({
    getSettings: async () => clone(device.state.settings),
    pushSettingsToStorage: async (settings) => { device.state.settings = clone(settings); },
    tr: (_settings, key) => key
  });
  globalThis.chrome = previousChrome;
  return manager;
}

async function login(device) {
  const manager = managerFor(device);
  const previousChrome = globalThis.chrome;
  globalThis.chrome = device.chrome;
  try {
    return await manager.handleMessage({ type: 'ACCOUNT_LOGIN', username: USERNAME, password: PASSWORD });
  } finally {
    globalThis.chrome = previousChrome;
  }
}

const work = createDevice({
  provider: 'kimi',
  targetLang: 'en',
  providers: { kimi: { apiKey: 'work-api-key', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k2-0711-preview' } }
});
const home = createDevice({ provider: 'kimi', targetLang: 'zh-CN', providers: { kimi: { apiKey: 'old-home-key' } } });

const workLogin = await login(work);
assert.equal(workLogin.ok, true);
assert.equal(workLogin.direction, 'up');
assert.ok(cloud?.ciphertext);
assert.equal(work.state.settings.providers.kimi.apiKey, 'work-api-key');

const homeLogin = await login(home);
assert.equal(homeLogin.ok, true);
assert.equal(homeLogin.direction, 'down');
assert.equal(home.state.settings.providers.kimi.apiKey, 'work-api-key');
assert.equal(home.state.settings.targetLang, 'en');
assert.equal(home.state.settings._updatedAt, cloud.updatedAt);

console.log('PASS: work upload → home login → cloud download → API Key/settings restored');
