#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$DIR/.build/MacosNativeFixture.app"
mkdir -p "$APP_DIR/Contents/MacOS"
cp "$DIR/Info.plist" "$APP_DIR/Contents/Info.plist"
/Library/Developer/CommandLineTools/usr/bin/swiftc \
  -sdk /Library/Developer/CommandLineTools/SDKs/MacOSX.sdk \
  -module-cache-path /tmp/swift-module-cache \
  -O "$DIR/MacosNativeFixture.swift" \
  -o "$APP_DIR/Contents/MacOS/MacosNativeFixture"
echo "$APP_DIR"
