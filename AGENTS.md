# AGENTS.md — AI 实时翻译助手（Chrome 扩展）

## 项目概览

- **项目**：AI 实时翻译助手 Chrome 扩展（MV3）
- **当前版本**：见 `manifest.json` 的 `version` 字段（最新 v1.9.2）
- **作者**：RexTian · [https://www.rextian.com](https://www.rextian.com)
- **GitHub**：[rextian/chrome-ai-translator](https://github.com/rextian/chrome-ai-translator)（公开，MIT，默认分支 `main`）
- **SSO**：身份认证与配置存储固定走 `https://sso.rextian.com`

## 目录速览

```
manifest.json            # MV3 配置 + 版本号
_locales/                # 5 种语言：zh_CN / zh_TW / ja / ko / en
lib/                     # presets.js（服务商预设）、i18n.js、md5.js
background/
  service-worker.js      # 翻译 / ASR / 直播会话 / 右键菜单
  account.js             # SSO 登录、2FA、token 刷新、配置同步
  sso-credentials.example.js   # 模板（已含 CLIENT_ID，SECRET 为空）
  sso-credentials.local.js     # 真实凭证（.gitignore 排除，勿提交）
content/                 # 划词 / 整页 / YouTube 字幕 / 直播浮窗
offscreen/               # 音频捕获（tabCapture + MediaRecorder）
popup/                   # 扩展弹窗
options/                 # 设置页
server/                  # 早期独立 token 同步参考实现
sso-php/                 # SSO 服务端 PHP 参考
tools/                   # check_i18n.py / make_icons.py / test-sso.mjs / test-sync.mjs
```

## 发版打包约定（重要）

**每次发新版插件打包 zip 时，必须统一使用主凭证，不要清空、不要替换为占位值。**

- 主凭证真值来源：`background/sso-credentials.local.js`
- `CLIENT_ID` 固定为：`client_6ffc31c8d2983e52`
- `CLIENT_SECRET`：以 `c9615493` 开头的那份（完整值见 local.js，**不要**写进任何会提交到 GitHub 的文件）
- 该文件已被 `.gitignore` 排除，**不会**上传到 GitHub，但**会**被 zip 打包进去——这正是预期行为
- 打包前用以下命令快速自检（只核对 ID 与前缀，不打印 secret 全文）：
  ```bash
  grep -c "client_6ffc31c8d2983e52" background/sso-credentials.local.js   # 应为 1
  grep -cE "CLIENT_SECRET\s*=\s*'c9615493" background/sso-credentials.local.js  # 应为 1
  ```
- 若发现 local.js 被误删/重置，先从备份恢复主凭证再打包，不要发空 SECRET 的版本
- 版本号同步：改 `manifest.json` 的 `version`，并在弹窗底部（v1.3.2+）自动展示
- Chrome 商店上传版统一运行 `python3 tools/package-store.py`，生成 `dist/ai-live-translator-vX.Y.Z.zip`；脚本按白名单打包并包含主凭证，不打印 Secret

## 开发注意事项

- 修改服务商/平台列表时同步更新 `lib/presets.js` 与 README 表格
- 新增 UI 文案需同步更新 5 种语言的 `_locales/*/messages.json`，可用 `python3 tools/check_i18n.py` 校验
- 翻译/ASR 逻辑改动后建议跑 `tools/test-sso.mjs`、`tools/test-sync.mjs`
- 云同步改动后必须跑 `node tools/test-cross-device-sync.mjs` 和 `node tools/test-options-sync-ui.mjs`，覆盖工作端上传、家庭端登录下载、设置页刷新及立即同步
- SSO 凭据错误 vs 账号密码错误要在 UI 文案中区分（v1.8.3 起），key 为 `account_err_client`
- 不要 `git commit` / `git push`，除非用户明确要求

## 已知问题

- 项目根的 `.git` 是指向 `/var/folders/.../chrome-ai-translator-meta` 的指针文件，临时目录可能被系统清理导致 Git 元数据丢失。若 `git status` 报 `not a git repository`，从 GitHub 重新 clone 并覆盖本地工作文件即可。
