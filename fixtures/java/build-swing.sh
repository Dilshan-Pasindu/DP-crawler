#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
OUT_DIR="$DIR/.build/swing"
mkdir -p "$OUT_DIR"

if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/javac" ]; then
  JAVAC_BIN="$JAVA_HOME/bin/javac"
elif [ -x "/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/javac" ]; then
  JAVAC_BIN="/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/javac"
else
  JAVAC_BIN="$(command -v javac)"
fi

"$JAVAC_BIN" -d "$OUT_DIR" "$DIR/SwingFixture.java"
echo "$OUT_DIR"
