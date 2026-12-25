#!/usr/bin/env bash
# 在 mobile:ios 同步资源后单独编译模拟器版本，真机 IPA 保持不变。
set -euo pipefail
cd "$(dirname "$0")/.."

device=$(xcrun simctl list devices available --json | node -e '
  const { devices } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  const runtimes = Object.keys(devices).filter(key => key.includes(".iOS-"))
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
  const phone = runtimes.flatMap(key => devices[key]).find(d =>
    d.isAvailable !== false && (d.deviceTypeIdentifier?.includes(".iPhone-") || d.name.startsWith("iPhone")));
  if (!phone) throw new Error("Xcode 未安装可用的 iPhone 模拟器");
  console.log(phone.udid, phone.state);
')
read -r udid state <<< "$device"
stage=$(mktemp -d)
cleanup() {
  if [[ "$state" == "Shutdown" ]]; then
    xcrun simctl shutdown "$udid" || true
  fi
  rm -rf -- "$stage"
}
trap cleanup EXIT

version=$(node --input-type=module -e 'import { appVersion } from "./scripts/app-version.mjs"; console.log(appVersion(process.cwd()))')
xcodebuild -quiet -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -sdk iphonesimulator -destination "platform=iOS Simulator,id=$udid" \
  -derivedDataPath "$stage/DerivedData" CODE_SIGN_IDENTITY=- \
  "MARKETING_VERSION=$version" "CURRENT_PROJECT_VERSION=${IOS_BUILD_NUMBER:-${GITHUB_RUN_NUMBER:-1}}" build

app="$stage/DerivedData/Build/Products/Release-iphonesimulator/App.app"
bundle=$(plutil -extract CFBundleIdentifier raw -o - "$app/Info.plist")
xcrun simctl bootstatus "$udid" -b
xcrun simctl install "$udid" "$app"
launch=$(xcrun simctl launch "$udid" "$bundle")
echo "$launch"
pid=${launch##* }
[[ "$pid" =~ ^[0-9]+$ ]]

# 留出 WKWebView 冷启动时间，保留截图后检查启动进程仍在运行。
sleep 10
mkdir -p dist-mobile-release
xcrun simctl io "$udid" screenshot dist-mobile-release/ios-screen.png
test -s dist-mobile-release/ios-screen.png
ps -p "$pid" -o pid=,comm=
