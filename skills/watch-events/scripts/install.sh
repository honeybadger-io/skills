#!/bin/sh
set -e

REPO="honeybadger-io/skills"
BINARY="honeybadger-websocket-connect"
INSTALL_DIR="${HONEYBADGER_BIN_DIR:-$HOME/.honeybadger/bin}"
INSTALLED="$INSTALL_DIR/$BINARY"

OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64)  ARCH="amd64" ;;
  aarch64) ARCH="arm64" ;;
  arm64)   ARCH="arm64" ;;
esac

LATEST="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null | grep '"tag_name"' | sed 's/.*"websocket-connect\/v\(.*\)".*/\1/')"
if [ -z "$LATEST" ]; then
  echo "honeybadger: could not determine latest version" >&2
  exit 0
fi

if [ -x "$INSTALLED" ]; then
  CURRENT="$("$INSTALLED" --version 2>/dev/null || echo "")"
  if [ "$CURRENT" = "$LATEST" ]; then
    exit 0
  fi
fi

TARBALL="${BINARY}_${LATEST}_${OS}_${ARCH}.tar.gz"
URL="https://github.com/$REPO/releases/download/websocket-connect/v${LATEST}/${TARBALL}"

mkdir -p "$INSTALL_DIR"
echo "honeybadger: installing $BINARY v$LATEST for $OS/$ARCH..." >&2
if curl -fsSL "$URL" | tar -xz -C "$INSTALL_DIR" "$BINARY" 2>/dev/null; then
  chmod +x "$INSTALLED"
  echo "honeybadger: installed $INSTALLED" >&2
else
  echo "honeybadger: download failed (no release for $OS/$ARCH?), skipping" >&2
fi
