#!/bin/sh
# Prepare the pinned OpenDesign checkout used by the DSH plugin. Data stays under DSH_HOME.
set -eu
ROOT="${DSH_HOME:-$(cd "$(dirname "$0")/../../.." && pwd)/.dsh-home}/open-design"
REF="open-design-v0.27.3"
COMMIT="2fadcd53cdd628e4e5f771f31a7298c15a288658"
mkdir -p "$ROOT"
if [ ! -x "$ROOT/node24/bin/node" ]; then
  curl -fsSL "https://nodejs.org/dist/v24.11.1/node-v24.11.1-darwin-arm64.tar.gz" -o "$ROOT/node24.tar.gz"
  mkdir -p "$ROOT/node24"
  tar -xzf "$ROOT/node24.tar.gz" -C "$ROOT/node24" --strip-components=1
  rm -f "$ROOT/node24.tar.gz"
fi
export PATH="$ROOT/node24/bin:$PATH"
if [ ! -d "$ROOT/src/.git" ]; then
  git clone --depth 1 --branch "$REF" https://github.com/nexu-io/open-design.git "$ROOT/src"
fi
ACTUAL=$(git -C "$ROOT/src" rev-parse HEAD)
if [ "$ACTUAL" != "$COMMIT" ]; then
  echo "upstream commit is $ACTUAL, expected $COMMIT" >&2
  exit 1
fi
cd "$ROOT/src"
corepack enable
corepack prepare pnpm@10.33.2 --activate
pnpm install --frozen-lockfile
echo "ready $REF $COMMIT"
