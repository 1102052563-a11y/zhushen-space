#!/usr/bin/env bash
# 在已启动的单台 CI 模拟器中验证发行包。测试密钥与签名 APK 均不进入发布目录。
set -euo pipefail
shopt -s nullglob
out=dist-mobile-release
app=app.zhushen.lunhui
apks=("$out"/*-android-unsigned.apk)
if (( ${#apks[@]} != 1 )); then
  echo "Expected one unsigned APK in $out" >&2
  exit 1
fi
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Android SDK not found}}
signer="$sdk/build-tools/36.0.0/apksigner"
if [[ ! -x "$signer" ]]; then
  signer=$(find "$sdk/build-tools" -mindepth 2 -maxdepth 2 -name apksigner -executable | sort -V | tail -n 1)
  [[ -n "$signer" ]] || { echo "Missing Android build-tools" >&2; exit 1; }
fi

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
keytool -genkeypair -alias androiddebugkey -keystore "$tmp/debug.jks" \
  -keyalg RSA -keysize 2048 -validity 2 -dname "CN=Android Debug" -storepass android -keypass android
"$signer" sign --ks "$tmp/debug.jks" --ks-pass pass:android --key-pass pass:android \
  --out "$tmp/smoke.apk" "${apks[0]}"
"$signer" verify "$tmp/smoke.apk"
adb wait-for-device
adb install -r -t "$tmp/smoke.apk"
adb shell wm dismiss-keyguard
adb logcat -b all -c

launch() {
  adb shell am start -W -n "$app/.MainActivity" | tee "$tmp/start"
  grep -q 'Status: ok' "$tmp/start"
}
check_foreground() {
  adb shell dumpsys activity activities > "$tmp/activities"
  grep -E "(topResumedActivity|mResumedActivity|ResumedActivity).*$app/" "$tmp/activities"
}
trap 'adb exec-out screencap -p > "$out/android-screen.png" || true
      adb logcat -b crash -d || true' ERR
set -E
launch
sleep 8
check_foreground
pid=$(adb shell pidof -s "$app")
[[ -n "$pid" ]]
adb shell input keyevent KEYCODE_HOME
sleep 2
launch
sleep 3
check_foreground
[[ "$(adb shell pidof -s "$app")" == "$pid" ]]
echo "App resumed in process $pid"

# 部分 WebView 不会在无障碍树中公开 DOM，仍保留截图供人工核对。
if timeout 15 adb shell uiautomator dump /sdcard/lunhui-menu.xml &&
   adb exec-out cat /sdcard/lunhui-menu.xml > "$tmp/menu.xml"; then
  if ! grep -oE '开始游戏|读取存档|系统设置|版本与更新|发现新版' "$tmp/menu.xml" | sort -u; then
    echo "::warning::No menu labels in WebView accessibility tree. Check android-screen.png."
  fi
  if grep -Eq '存档是否完整|未能就绪|ERR_FILE_NOT_FOUND|ERR_CONNECTION_REFUSED' "$tmp/menu.xml"; then
    echo "Startup error on screen" >&2
    false
  fi
else
  echo "::warning::UI dump unavailable. Check android-screen.png."
fi
adb exec-out screencap -p > "$out/android-screen.png"
test -s "$out/android-screen.png"
check_foreground
adb logcat -b crash -d > "$tmp/crash"
adb logcat -b events -d -s am_crash am_anr >> "$tmp/crash"
if grep -F "$app" "$tmp/crash"; then
  echo "Detected an app crash or ANR" >&2
  exit 1
fi
