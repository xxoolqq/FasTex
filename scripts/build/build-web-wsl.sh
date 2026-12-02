#!/usr/bin/env bash
# Build the demo web tree from upstream source on Linux/WSL, exactly as
# deploy-demo.yml does, then replace ./web with it.
#
#   npm run sync                 # or: git clone --recursive the two repos
#   wsl bash scripts/build/build-web-wsl.sh
#   npm run build
#
# The Tauri shell only consumes build/web; it does not need Node or Rust
# wasm at runtime. This script is for a local source build; the GitHub
# Actions workflow does the same on a clean Ubuntu runner.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
frontends="$root/upstream/PhiTeX-frontends"
[ -d "$frontends/phitex" ] || {
  echo "missing $frontends; run npm run sync first" >&2
  exit 1
}

cd "$frontends"

# npm run sync downloads the two repositories as zips, so `phitex/` inside
# the frontends snapshot is empty. Prefer the sibling PhiTeX checkout; fall
# back to the real submodule when this is a git checkout.
if [ ! -f phitex/Cargo.toml ]; then
  if [ -f ../PhiTeX/Cargo.toml ]; then
    rm -rf phitex
    cp -a ../PhiTeX phitex
  else
    git -c url."https://github.com/".insteadOf=git@github.com: \
      submodule update --init --depth 1 phitex
  fi
fi

npm ci

(
  cd phitex
  rustup toolchain install
  rustup target add wasm32-wasip1-threads wasm32-wasip1
)

pip download --no-deps --only-binary=:all: -d target/minted \
  latexminted==0.7.1 latexrestricted==0.6.2 latex2pydata==0.5.0 pygments==2.19.1

MINTED_WHEELS=target/minted tools/build/build.sh
tools/build/build-web.sh

rm -rf "$root/web"
cp -a build/web "$root/web"
echo "web/ rebuilt from $frontends ($(du -sh "$root/web" | cut -f1))"
