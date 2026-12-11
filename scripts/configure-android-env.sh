#!/usr/bin/env bash
set -euo pipefail

SDK_DIR="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
if [ -n "${GITHUB_ENV:-}" ]; then
  {
    echo "ANDROID_HOME=$SDK_DIR"
    echo "ANDROID_SDK_ROOT=$SDK_DIR"
  } >> "$GITHUB_ENV"
else
  export ANDROID_HOME="$SDK_DIR"
  export ANDROID_SDK_ROOT="$SDK_DIR"
fi

if [ -n "${ANDROID_NDK_LATEST_HOME:-}" ] && [ -d "$ANDROID_NDK_LATEST_HOME" ]; then
  NDK_DIR="$ANDROID_NDK_LATEST_HOME"
else
  NDK_DIR=$(ls -d "$SDK_DIR"/ndk/* 2>/dev/null | sort -V | tail -n 1 || true)
  if [ -z "$NDK_DIR" ] || [ ! -d "$NDK_DIR" ]; then
    SDKMGR=$(ls "$SDK_DIR"/cmdline-tools/*/bin/sdkmanager 2>/dev/null | sort -V | tail -n 1 || true)
    if [ -z "$SDKMGR" ] || [ ! -x "$SDKMGR" ]; then
      echo "::error::Preinstalled Android NDK and sdkmanager not found under $SDK_DIR" >&2
      exit 1
    fi
    yes | "$SDKMGR" --licenses >/dev/null || true
    for attempt in 1 2 3; do
      if "$SDKMGR" --install "ndk;27.0.12077973" "platforms;android-36" "build-tools;36.0.0"; then
        break
      fi
      if [ "$attempt" -eq 3 ]; then
        echo "::error::sdkmanager --install failed after 3 attempts" >&2
        exit 1
      fi
      SLEEP_SEC=$((attempt * 15))
      echo "sdkmanager --install attempt $attempt failed; retrying in ${SLEEP_SEC}s..."
      sleep "$SLEEP_SEC"
    done
    NDK_DIR="$SDK_DIR/ndk/27.0.12077973"
  fi
fi

if [ -z "$NDK_DIR" ] || [ ! -d "$NDK_DIR" ]; then
  echo "::error::Resolved Android NDK directory does not exist: $NDK_DIR" >&2
  exit 1
fi

TOOLCHAIN="$NDK_DIR/toolchains/llvm/prebuilt/linux-x86_64/bin"
if [ ! -d "$TOOLCHAIN" ]; then
  echo "::error::Android NDK LLVM toolchain directory not found: $TOOLCHAIN" >&2
  exit 1
fi

if [ -x "$TOOLCHAIN/aarch64-linux-android24-clang" ]; then
  CC_BIN="$TOOLCHAIN/aarch64-linux-android24-clang"
  CXX_BIN="$TOOLCHAIN/aarch64-linux-android24-clang++"
else
  CC_BIN=$(ls "$TOOLCHAIN"/aarch64-linux-android*-clang | sort -V | tail -n 1)
  CXX_BIN=$(ls "$TOOLCHAIN"/aarch64-linux-android*-clang++ | sort -V | tail -n 1)
fi
AR_BIN="$TOOLCHAIN/llvm-ar"
RANLIB_BIN="$TOOLCHAIN/llvm-ranlib"

if [ -n "${GITHUB_PATH:-}" ]; then
  echo "$TOOLCHAIN" >> "$GITHUB_PATH"
else
  export PATH="$TOOLCHAIN:$PATH"
fi

if [ -n "${GITHUB_ENV:-}" ]; then
  {
    echo "NDK_HOME=$NDK_DIR"
    echo "CC_aarch64_linux_android=$CC_BIN"
    echo "CXX_aarch64_linux_android=$CXX_BIN"
    echo "AR_aarch64_linux_android=$AR_BIN"
    echo "RANLIB_aarch64_linux_android=$RANLIB_BIN"
    echo "CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER=$CC_BIN"
    echo "CARGO_TARGET_AARCH64_LINUX_ANDROID_AR=$AR_BIN"
  } >> "$GITHUB_ENV"
else
  export NDK_HOME="$NDK_DIR"
  export CC_aarch64_linux_android="$CC_BIN"
  export CXX_aarch64_linux_android="$CXX_BIN"
  export AR_aarch64_linux_android="$AR_BIN"
  export RANLIB_aarch64_linux_android="$RANLIB_BIN"
  export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CC_BIN"
  export CARGO_TARGET_AARCH64_LINUX_ANDROID_AR="$AR_BIN"
fi
