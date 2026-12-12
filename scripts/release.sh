#!/bin/sh
# Tests, then builds the app people install. Result: src-tauri/target/release/bundle/dmg
set -e
cd "$(dirname "$0")/.."
npm test
# Compilers write the full path of every source file into the program, which would give away the
# name of whoever built it. Replace those with neutral ones.
here="$(pwd)"
export RUSTFLAGS="--remap-path-prefix=$here=app --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo --remap-path-prefix=$HOME=home"
export CFLAGS="-ffile-prefix-map=$HOME=home"
npx tauri build
program=src-tauri/target/release/bundle/macos/CustomDesktopTheme.app/Contents/MacOS/custom-desktop-theme
if strings "$program" | grep -q "$HOME"; then
  echo "The program still contains paths from this computer. Don't share it." >&2
  exit 1
fi
