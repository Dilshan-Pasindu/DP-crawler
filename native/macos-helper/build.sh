#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
OUT_DIR="$DIR/.build"
mkdir -p "$OUT_DIR"
/Library/Developer/CommandLineTools/usr/bin/swiftc \
  -sdk /Library/Developer/CommandLineTools/SDKs/MacOSX.sdk \
  -module-cache-path /tmp/swift-module-cache \
  -O \
  "$DIR/AxEngine.swift" \
  "$DIR/main.swift" \
  -o "$OUT_DIR/MacosAxHelper"
chmod +x "$OUT_DIR/MacosAxHelper"
echo "$OUT_DIR/MacosAxHelper"
