#!/usr/bin/env bash
set -euo pipefail

RAW_APK="${1:-}"
OUT_APK="${2:-dist-release/BinanceCopyMonitor-v2-android-arm64.apk}"
MODE_OUT="${3:-dist-release/android-signing-mode.txt}"

if [ -z "$RAW_APK" ]; then
  RAW_APK=$(
    find src-tauri -type f -name "*-release*.apk" 2>/dev/null \
      | LC_ALL=C sort \
      | awk '
          /arm64-v8a|aarch64/ { print "1 " $0; next }
          /universal/ { print "2 " $0; next }
          { print "3 " $0 }
        ' \
      | LC_ALL=C sort \
      | head -n 1 \
      | cut -d' ' -f2- || true
  )
fi
if [ -z "$RAW_APK" ] || [ ! -f "$RAW_APK" ]; then
  echo "::error::未找到待签名的 Android release APK 文件。" >&2
  exit 1
fi

if [ -z "${ANDROID_HOME:-}" ] || [ ! -d "$ANDROID_HOME/build-tools" ]; then
  echo "::error::ANDROID_HOME 或 build-tools 目录无效。" >&2
  exit 1
fi

BUILD_TOOLS_DIR=$(ls -d "$ANDROID_HOME"/build-tools/* 2>/dev/null | sort -V | tail -n 1 || true)
if [ -z "$BUILD_TOOLS_DIR" ]; then
  echo "::error::未找到可用的 Android build-tools。" >&2
  exit 1
fi

WORK_DIR=$(mktemp -d)
chmod 700 "$WORK_DIR"
cleanup() {
  unset BCM_KS_PASS BCM_KEY_PASS KS_PASS_VALUE KEY_PASS_VALUE || true
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

KEYSTORE_PATH="$WORK_DIR/release.keystore"
ALIGNED_APK="$WORK_DIR/aligned.apk"
mkdir -p "$(dirname "$OUT_APK")" "$(dirname "$MODE_OUT")"

HAS_B64="${ANDROID_KEYSTORE_BASE64:-}"
HAS_KS_PASS="${ANDROID_KEYSTORE_PASS:-}"
HAS_KEY_PASS="${ANDROID_KEY_PASS:-}"
KEY_ALIAS="${ANDROID_KEY_ALIAS:-bcm}"
if [ -n "${REQUIRE_ANDROID_KEYSTORE:-}" ]; then
  case "${REQUIRE_ANDROID_KEYSTORE}" in
    true|false)
      REQUIRE_PERSISTENT="${REQUIRE_ANDROID_KEYSTORE}"
      ;;
    *)
      echo "::error::REQUIRE_ANDROID_KEYSTORE 取值非法（仅允许 'true' 或 'false'，实际收到：'${REQUIRE_ANDROID_KEYSTORE}'）。" >&2
      exit 1
      ;;
  esac
elif [[ "${GITHUB_REF:-}" == refs/tags/v* ]]; then
  REQUIRE_PERSISTENT="true"
else
  REQUIRE_PERSISTENT="false"
fi

if [ -n "$HAS_B64" ]; then
  if [ -z "$HAS_KS_PASS" ]; then
    echo "::error::已配置 ANDROID_KEYSTORE_BASE64，但缺少 ANDROID_KEYSTORE_PASS，拒绝回退临时密钥。" >&2
    exit 1
  fi
  printf '%s' "$HAS_B64" | tr -d '\r\n ' | base64 --decode > "$KEYSTORE_PATH"
  if [ ! -s "$KEYSTORE_PATH" ]; then
    echo "::error::解码 ANDROID_KEYSTORE_BASE64 后得到空 keystore 文件。" >&2
    exit 1
  fi
  KS_PASS_VALUE="$HAS_KS_PASS"
  KEY_PASS_VALUE="${HAS_KEY_PASS:-$HAS_KS_PASS}"
  SIGNING_MODE="persistent"
else
  if [ -n "$HAS_KS_PASS" ] || [ -n "$HAS_KEY_PASS" ]; then
    echo "::error::已配置 ANDROID_KEYSTORE_PASS/ANDROID_KEY_PASS，但缺少 ANDROID_KEYSTORE_BASE64，拒绝回退临时密钥。" >&2
    exit 1
  fi
  if [ "$REQUIRE_PERSISTENT" = "true" ]; then
    echo "::error::REQUIRE_ANDROID_KEYSTORE=true，但未配置 ANDROID_KEYSTORE_BASE64。请在仓库 Secrets 中配置持久化签名密钥。" >&2
    exit 1
  fi

  echo "::warning title=Android 持久化签名密钥未配置::未检测到 ANDROID_KEYSTORE_BASE64，本次构建将回退使用临时签名密钥，可能导致手机端跨版本覆盖安装提示签名冲突。"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
      echo "### ⚠️ Android 持久化签名密钥未配置"
      echo ""
      echo "本次构建未检测到 \`ANDROID_KEYSTORE_BASE64\` Secret，因此暂由临时密钥签名。请按以下步骤生成并配置持久化密钥："
      echo ""
      echo "1. 生成密钥：\`keytool -genkeypair -v -keystore release.keystore -alias bcm -keyalg RSA -keysize 2048 -validity 10000\`"
      echo "2. 配置 GitHub Secrets：\`ANDROID_KEYSTORE_BASE64\`、\`ANDROID_KEYSTORE_PASS\`、\`ANDROID_KEY_ALIAS\`、\`ANDROID_KEY_PASS\`"
    } >> "$GITHUB_STEP_SUMMARY"
  fi

  if command -v openssl >/dev/null 2>&1; then
    KS_PASS_VALUE=$(openssl rand -hex 24)
  else
    KS_PASS_VALUE=$(dd if=/dev/urandom bs=24 count=1 2>/dev/null | od -An -tx1 | tr -d ' \n')
  fi
  if [ -z "$KS_PASS_VALUE" ] || [ "${#KS_PASS_VALUE}" -lt 32 ]; then
    echo "::error::无法生成足够强度的临时签名密钥口令。" >&2
    exit 1
  fi
  KEY_PASS_VALUE="$KS_PASS_VALUE"
  export BCM_KS_PASS="$KS_PASS_VALUE"
  export BCM_KEY_PASS="$KEY_PASS_VALUE"
  keytool -genkeypair -v \
    -keystore "$KEYSTORE_PATH" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass:env BCM_KS_PASS \
    -keypass:env BCM_KEY_PASS \
    -dname "CN=BCM Terminal,O=Aw999Lab,C=US"
  unset BCM_KS_PASS BCM_KEY_PASS
  SIGNING_MODE="ephemeral"
fi

"$BUILD_TOOLS_DIR/zipalign" -f -p 4 "$RAW_APK" "$ALIGNED_APK"

export BCM_KS_PASS="$KS_PASS_VALUE"
export BCM_KEY_PASS="$KEY_PASS_VALUE"
"$BUILD_TOOLS_DIR/apksigner" sign \
  --ks "$KEYSTORE_PATH" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:BCM_KS_PASS \
  --key-pass env:BCM_KEY_PASS \
  --out "$OUT_APK" \
  "$ALIGNED_APK"
unset BCM_KS_PASS BCM_KEY_PASS

"$BUILD_TOOLS_DIR/apksigner" verify --print-certs "$OUT_APK"
printf '%s\n' "$SIGNING_MODE" > "$MODE_OUT"
echo "Android APK signed in $SIGNING_MODE mode: $OUT_APK"
