#!/usr/bin/env bash
# Apply, check or revert the CollWe runtime patch on the pinned Infinite Canvas
# upstream. The upstream is an npm package inside the product runtime, so the
# patch is applied to the installed copy rather than to a source checkout.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PATCH_FILE="$REPO_ROOT/patches/infinite-canvas/infinite-canvas-1.0.0-collwe-runtime.patch"
TARGET_REL="node_modules/@basketikun/infinite-canvas/dist/index.js"
PRISTINE_SHA="4ce1d78dcb857bfedc0ed92e4d3ca924128f4ee8a6b0285c757a5626157dd123"
PATCHED_SHA="0fd2f9a17c78ebc50147d951068416b183315015fd37fa1330ed0966e3de3219"

action="${1:-check}"
vendor="${2:-${DSH_HOME:+$DSH_HOME/vendor/infinite-canvas}}"

if [ -z "$vendor" ]; then
  echo "用法: scripts/infinite-canvas-patch.sh [check|apply|revert] [vendor 目录]" >&2
  exit 2
fi

target="$vendor/$TARGET_REL"
if [ ! -f "$target" ]; then
  echo "找不到 Infinite Canvas 上游文件: $target" >&2
  exit 2
fi

digest() {
  # 某些平台上的 patch 以文本模式重写文件，把 LF 变成 CRLF。摘要按归一化后的
  # 内容计算，因此与在 macOS 上验证过的产物可比。
  if command -v sha256sum >/dev/null 2>&1; then
    tr -d '\r' < "$1" | sha256sum | cut -d' ' -f1
  else
    tr -d '\r' < "$1" | shasum -a 256 | cut -d' ' -f1
  fi
}

normalize() {
  # 把被 patch 工具改成 CRLF 的文件还原成 LF，使产物与验证过的字节一致。
  if LC_ALL=C grep -q "$(printf '\r')" "$1" 2>/dev/null; then
    tr -d '\r' < "$1" > "$1.collwe-tmp" && mv "$1.collwe-tmp" "$1"
  fi
}

apply_patch() {
  # The vendor directory is a plain npm tree, not a checkout, and it may sit
  # inside another repository. patch applies the file paths relative to the
  # directory it is told to work in; git apply would resolve them against
  # that other repository's root instead.
  if command -v patch >/dev/null 2>&1; then
    patch -p1 -d "$vendor" --no-backup-if-mismatch -r - < "$PATCH_FILE"
  elif command -v git >/dev/null 2>&1; then
    ( cd "$vendor" && git apply --unsafe-paths -p1 "$PATCH_FILE" )
  else
    echo "需要 patch 或 git 才能应用上游补丁" >&2
    exit 3
  fi
}

case "$action" in
  check)
    current="$(digest "$target")"
    if [ "$current" = "$PATCHED_SHA" ]; then
      echo "已应用: $target"
      exit 0
    fi
    if [ "$current" = "$PRISTINE_SHA" ]; then
      echo "未应用: $target"
      exit 1
    fi
    echo "上游文件已漂移，既不是原始版本也不是补丁后的版本: $current" >&2
    exit 3
    ;;
  apply)
    current="$(digest "$target")"
    if [ "$current" = "$PATCHED_SHA" ]; then
      echo "已经应用过，不重复应用: $target"
      exit 0
    fi
    if [ "$current" != "$PRISTINE_SHA" ]; then
      echo "上游文件已漂移，拒绝应用补丁: $current" >&2
      exit 3
    fi
    apply_patch
    echo "已应用: $target"
    ;;
  revert)
    current="$(digest "$target")"
    if [ "$current" = "$PRISTINE_SHA" ]; then
      echo "已经是原始上游，无需回退: $target"
      exit 0
    fi
    if [ "$current" != "$PATCHED_SHA" ]; then
      echo "上游文件已漂移，拒绝回退: $current" >&2
      exit 3
    fi
    if command -v patch >/dev/null 2>&1; then
      patch -R -p1 -d "$vendor" --no-backup-if-mismatch -r - < "$PATCH_FILE"
    elif command -v git >/dev/null 2>&1; then
      ( cd "$vendor" && git apply --unsafe-paths -R -p1 "$PATCH_FILE" )
    else
      echo "需要 patch 或 git 才能回退上游补丁" >&2
      exit 3
    fi
    echo "已回退: $target"
    ;;
  *)
    echo "用法: scripts/infinite-canvas-patch.sh [check|apply|revert] [vendor 目录]" >&2
    exit 2
    ;;
esac
