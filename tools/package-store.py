#!/usr/bin/env python3
"""生成可上传 Chrome 应用商店的精简 ZIP。"""

import json
import re
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INCLUDE_FILES = ("manifest.json", "privacy.html")
INCLUDE_DIRS = (
    "_locales",
    "background",
    "content",
    "icons",
    "lib",
    "offscreen",
    "options",
    "popup",
)
REQUIRED_FILES = (
    "manifest.json",
    "background/service-worker.js",
    "background/account.js",
    "background/update-checker.js",
    "background/sso-credentials.local.js",
    "content/content.js",
    "offscreen/offscreen.html",
    "popup/popup.html",
    "options/options.html",
    "privacy.html",
)


def included(relative: Path) -> bool:
    parts = relative.parts
    name = relative.name
    if name in (".DS_Store",) or name.startswith(".fuse_hidden"):
        return False
    if "__pycache__" in parts or relative.suffix in (".pyc", ".zip"):
        return False
    return True


def main() -> None:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    for name in REQUIRED_FILES:
        path = ROOT / name
        if not path.is_file():
            raise SystemExit(f"缺少商店包必需文件: {name}")

    credentials = (ROOT / "background/sso-credentials.local.js").read_text(encoding="utf-8")
    if not re.search(r"CLIENT_ID\s*=\s*['\"]client_[^'\"]+['\"]", credentials):
        raise SystemExit("主凭证缺少有效 CLIENT_ID")
    if not re.search(r"CLIENT_SECRET\s*=\s*['\"][^'\"]+['\"]", credentials):
        raise SystemExit("主凭证 CLIENT_SECRET 为空；请从备份恢复主凭证")

    files = []
    for name in INCLUDE_FILES:
        files.append(ROOT / name)
    for dirname in INCLUDE_DIRS:
        for path in (ROOT / dirname).rglob("*"):
            if path.is_file() and included(path.relative_to(ROOT)):
                files.append(path)

    output = ROOT / "dist" / f"ai-live-translator-v{version}.zip"
    output.parent.mkdir(parents=True, exist_ok=True)
    now = time.localtime()[:6]
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(set(files)):
            relative = path.relative_to(ROOT)
            info = zipfile.ZipInfo(relative.as_posix(), date_time=now)
            info.external_attr = 0o644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, path.read_bytes())

    print(f"已生成: {output}")
    print(f"版本: v{version}; 文件数: {len(set(files))}")
    print("主凭证已包含；密钥内容未打印。")


if __name__ == "__main__":
    main()
