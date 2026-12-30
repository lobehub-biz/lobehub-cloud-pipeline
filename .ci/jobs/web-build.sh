#!/usr/bin/env bash
# Production web build; the dist is uploaded by finish.ts afterwards.
set -euo pipefail

bun run build:spa

ensure_headless_chromium_libs() {
  local browsers_dir bin lib_root lib_dir tmp p deb
  browsers_dir="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
  bin=$(find "$browsers_dir" -maxdepth 3 -name chrome-headless-shell -type f 2>/dev/null | sort -V | tail -n 1)
  [ -n "$bin" ] || return 0
  ldd "$bin" 2>/dev/null | grep -q 'not found' || return 0

  lib_root="$browsers_dir/headless-libs"
  lib_dir="$lib_root/usr/lib/$(uname -m)-linux-gnu"
  if [ ! -f "$lib_dir/libnspr4.so" ] || [ ! -f "$lib_root/fonts.conf" ]; then
    tmp=$(mktemp -d)
    (
      cd "$tmp"
      local pkgs=()
      for p in fontconfig-config fonts-dejavu-core libasound2t64 libasound2 libatk1.0-0t64 libatk1.0-0 \
        libatk-bridge2.0-0t64 libatk-bridge2.0-0 libatspi2.0-0t64 libatspi2.0-0 \
        libavahi-client3 libavahi-common3 libbsd0 libcairo2 libcups2t64 libcups2 \
        libdatrie1 libdrm2 libfontconfig1 libfreetype6 libfribidi0 libgbm1 \
        libgraphite2-3 libharfbuzz0b libmd0 libnspr4 libnss3 libpango-1.0-0 \
        libpixman-1-0 libpng16-16t64 libpng16-16 libthai0 libwayland-server0 \
        libx11-6 libx11-data libxau6 libxcb1 libxcb-render0 libxcb-shm0 \
        libxcomposite1 libxdamage1 libxdmcp6 libxext6 libxfixes3 libxi6 \
        libxkbcommon0 libxrandr2 libxrender1 libxshmfence1; do
        apt-cache madison "$p" 2>/dev/null | grep -q . && pkgs+=("$p")
      done
      apt-get download "${pkgs[@]}"
      mkdir -p "$lib_root/fccache"
      for deb in *.deb; do
        dpkg-deb -x "$deb" "$lib_root"
      done
      printf '<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>%s/usr/share/fonts</dir><dir>/usr/share/fonts</dir><cachedir>%s/fccache</cachedir></fontconfig>\n' "$lib_root" "$lib_root" > "$lib_root/fonts.conf"
    )
    rm -rf "$tmp"
  fi

  export LD_LIBRARY_PATH="$lib_dir:${LD_LIBRARY_PATH:-}"
  export FONTCONFIG_FILE="$lib_root/fonts.conf"
}

# Present after lobehub-biz/lobehub-cloud#4297 lands; verify Home boots cleanly on the built SPA.
if [ -f scripts/smoke-spa-home.mts ]; then
  if [ -z "${PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH:-}" ]; then
    for chrome in /usr/bin/google-chrome /usr/bin/google-chrome-stable /usr/bin/chromium /usr/bin/chromium-browser; do
      if [ -x "$chrome" ]; then
        export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$chrome"
        break
      fi
    done
  fi

  if [ -z "${PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH:-}" ]; then
    pw_bin="./lobehub/node_modules/.bin/playwright"
    if [ ! -x "$pw_bin" ]; then
      pw_bin="pnpm --dir lobehub exec playwright"
    fi
    if sudo -n true 2>/dev/null; then
      $pw_bin install --with-deps chromium-headless-shell
    else
      $pw_bin install chromium-headless-shell
      ensure_headless_chromium_libs
    fi
  fi

  bun run smoke:spa:home
fi
