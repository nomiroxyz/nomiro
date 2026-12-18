#!/usr/bin/env bash
# Fetches forge-std (MIT/Apache-2.0) into contracts/lib at a pinned tag, and the runtime code of the live Morpho contracts and
# Poseidon libraries from Robinhood Chain, which the local tests run against. Nothing fetched here is committed.
set -euo pipefail
cd "$(dirname "$0")"
TAG=v1.11.0
if [ ! -d lib/forge-std/.git ]; then
  mkdir -p lib/forge-std
  git -C lib/forge-std init -q
  git -C lib/forge-std fetch -q --depth 1 https://github.com/foundry-rs/forge-std.git "refs/tags/$TAG:refs/tags/$TAG"
  git -c advice.detachedHead=false -C lib/forge-std checkout -q "$TAG"
fi
node ../scripts/fetch-code.mjs lib/code
