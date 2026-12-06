/**
 * 版本更新检查模块
 *
 * 数据源（按优先级）：
 *   1. GitHub Releases API  → https://api.github.com/repos/<repo>/releases/latest
 *   2. 仓库 main 分支的 manifest.json（无 release 时回退）
 *
 * 缓存：结果写入 chrome.storage.local['updateCheck']，6 小时内复用，避免频繁请求。
 * 调度：chrome.alarms 每 6 小时触发一次；扩展安装/启动时也会触发一次。
 */

const REPO = 'rextian/chrome-ai-translator';
const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RAW_MANIFEST = `https://raw.githubusercontent.com/${REPO}/main/manifest.json`;
const REPO_HOME = `https://github.com/${REPO}`;
const CACHE_KEY = 'updateCheck';
const CACHE_TTL = 6 * 60 * 60 * 1000; // 6 小时
const ALARM_NAME = 'update-check';

/** semver 比较：a > b 返回 1，a < b 返回 -1，相等返回 0；自动去除 v 前缀 */
export function compareVersions(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

/** 抓取远端最新版本号 + 下载页 URL */
async function fetchLatestRelease() {
  // 优先 releases/latest（含 tag_name 和 html_url）
  try {
    const r = await fetch(RELEASE_API, {
      headers: { 'Accept': 'application/vnd.github+json' },
      cache: 'no-cache'
    });
    if (r.ok) {
      const data = await r.json();
      const tag = data.tag_name || data.name || '';
      const version = String(tag).replace(/^v/i, '').trim();
      if (version) return { version, url: data.html_url || REPO_HOME };
    }
  } catch { /* 网络异常时直接走回退 */ }

  // 回退：直接读 main 分支 manifest.json 的 version 字段
  const r = await fetch(RAW_MANIFEST, { cache: 'no-cache' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const data = await r.json();
  if (!data.version) throw new Error('no_version_in_manifest');
  return { version: data.version, url: REPO_HOME };
}

/** 读取缓存的更新状态，并根据 dismissedVersion 计算 hasUpdate */
export async function getUpdateState() {
  const currentVersion = chrome.runtime.getManifest().version;
  const stored = await chrome.storage.local.get(CACHE_KEY);
  const cached = stored[CACHE_KEY] || null;
  if (!cached || !cached.latestVersion) {
    return { currentVersion, hasUpdate: false, latestVersion: null, releaseUrl: null, checkedAt: cached?.checkedAt || 0, error: cached?.error || null };
  }
  const dismissed = cached.dismissedVersion === cached.latestVersion;
  const hasUpdate = !dismissed && compareVersions(cached.latestVersion, currentVersion) > 0;
  return {
    currentVersion,
    latestVersion: cached.latestVersion,
    releaseUrl: cached.releaseUrl || REPO_HOME,
    checkedAt: cached.checkedAt || 0,
    hasUpdate,
    error: cached.error || null
  };
}

/** 执行一次更新检查；force=false 时 6 小时缓存内复用结果 */
export async function checkUpdate({ force = false } = {}) {
  const stored = await chrome.storage.local.get(CACHE_KEY);
  const cached = stored[CACHE_KEY] || null;
  if (!force && cached?.checkedAt && (Date.now() - cached.checkedAt) < CACHE_TTL) {
    return getUpdateState();
  }
  try {
    const { version, url } = await fetchLatestRelease();
    const next = {
      latestVersion: version,
      releaseUrl: url,
      checkedAt: Date.now(),
      dismissedVersion: cached?.dismissedVersion || null,
      error: null
    };
    // 如果新版本号比被忽略的还新，自动清除忽略标记
    if (next.dismissedVersion && compareVersions(version, next.dismissedVersion) > 0) {
      next.dismissedVersion = null;
    }
    await chrome.storage.local.set({ [CACHE_KEY]: next });
  } catch (e) {
    const next = {
      latestVersion: cached?.latestVersion || null,
      releaseUrl: cached?.releaseUrl || null,
      checkedAt: Date.now(),
      dismissedVersion: cached?.dismissedVersion || null,
      error: (e && e.message) || 'unknown'
    };
    await chrome.storage.local.set({ [CACHE_KEY]: next });
  }
  return getUpdateState();
}

/** 用户点 × 跳过当前版本，下一次同版本不再提示 */
export async function dismissUpdate() {
  const state = await getUpdateState();
  if (!state.latestVersion) return { ok: true };
  const stored = await chrome.storage.local.get(CACHE_KEY);
  const cached = stored[CACHE_KEY] || {};
  cached.dismissedVersion = state.latestVersion;
  await chrome.storage.local.set({ [CACHE_KEY]: cached });
  return { ok: true };
}

/** 在新标签页打开下载页 */
export async function openUpdatePage() {
  const state = await getUpdateState();
  const url = state.releaseUrl || REPO_HOME;
  await chrome.tabs.create({ url });
  return { ok: true };
}

/** 安装/启动钩子：注册定时器并立即触发一次检查 */
export function scheduleUpdateCheck() {
  // alarms 监听器必须在 SW 启动时同步注册
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_NAME) checkUpdate().catch(() => {});
  });
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 360 });
  // 延迟 5 秒做首次检查，避免与扩展初始化竞争
  setTimeout(() => checkUpdate().catch(() => {}), 5000);
}
