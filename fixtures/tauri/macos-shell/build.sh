#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$DIR/../.build/TauriMacosFixture.app"
mkdir -p "$APP_DIR/Contents/MacOS"
cp "$DIR/Info.plist" "$APP_DIR/Contents/Info.plist"
/Library/Developer/CommandLineTools/usr/bin/swiftc \
  -sdk /Library/Developer/CommandLineTools/SDKs/MacOSX.sdk \
  -module-cache-path /tmp/swift-module-cache \
  -O "$DIR/TauriMacosFixture.swift" \
  -o "$APP_DIR/Contents/MacOS/TauriMacosFixture"
echo "$APP_DIR"
