import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVersion } from './app-version.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const version = appVersion(root);
const build = process.env.IOS_BUILD_NUMBER || process.env.GITHUB_RUN_NUMBER || '1';
const checkOnly = process.argv.includes('--check');
const source = join(root, 'ios/App/App');
const index = readFileSync(join(root, 'dist-mobile/index.html'));

function run(command, args, cwd = root) {
  execFileSync(command, args, { cwd, stdio: 'inherit' });
}

function checkResources(bundle) {
  assert.ok(index.equals(readFileSync(join(bundle, 'public/index.html'))), 'iOS 资源与本次移动构建不一致');
  const config = JSON.parse(readFileSync(join(bundle, 'capacitor.config.json'), 'utf8'));
  assert.equal(config.appId, 'app.zhushen.lunhui');
  assert.ok(!config.server?.url, '发布版必须使用包内资源');
  for (const id of ['JS-Slash-Runner', 'ST-Prompt-Template']) {
    assert.ok(existsSync(join(bundle, 'public/game-plugins', id + '.zip')), '缺少游戏插件 ' + id);
  }
  for (const name of ['CAPBrowserPlugin', 'FilesystemPlugin', 'SharePlugin']) {
    assert.ok(config.packageClassList?.includes(name), `iOS 缺少原生插件 ${name}`);
  }
  assert.ok(existsSync(join(bundle, 'PrivacyInfo.xcprivacy')), 'iOS 缺少隐私清单');
}

function packageDeviceApp(stage) {
  const derived = join(stage, 'DerivedData');
  run('plutil', ['-lint', join(source, 'Info.plist'), join(source, 'PrivacyInfo.xcprivacy')]);
  run('xcodebuild', [
    '-project', 'ios/App/App.xcodeproj', '-scheme', 'App', '-configuration', 'Release',
    '-destination', 'generic/platform=iOS', '-sdk', 'iphoneos', '-derivedDataPath', derived,
    'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGNING_REQUIRED=NO',
    `MARKETING_VERSION=${version}`, `CURRENT_PROJECT_VERSION=${build}`, 'build',
  ]);

  const app = join(derived, 'Build/Products/Release-iphoneos/App.app');
  checkResources(app);
  const info = JSON.parse(execFileSync('plutil', [
    '-convert', 'json', '-o', '-', join(app, 'Info.plist'),
  ], { encoding: 'utf8' }));
  assert.equal(info.CFBundleShortVersionString, version);
  assert.equal(info.CFBundleVersion, build);
  assert.equal(info.CFBundleIdentifier, 'app.zhushen.lunhui');
  assert.ok(info.CFBundleSupportedPlatforms.includes('iPhoneOS'));
  run('xcrun', ['lipo', join(app, info.CFBundleExecutable), '-verify_arch', 'arm64']);
  assert.ok(!existsSync(join(app, 'embedded.mobileprovision')), '不应包含签名配置文件');
  assert.ok(!existsSync(join(app, '_CodeSignature')), '此脚本只发布未签名的 IPA');

  // 保留可执行权限和框架符号链接，压缩后的顶层必须是 Payload/App.app。
  const filename = `Lunhui-${version}-ios-unsigned.ipa`;
  const archive = join(stage, filename);
  mkdirSync(join(stage, 'Payload'));
  run('ditto', [app, join(stage, 'Payload/App.app')]);
  run('zip', ['-qry', archive, 'Payload'], stage);
  run('unzip', ['-tq', archive]);
  const output = join(root, 'dist-mobile-release');
  mkdirSync(output, { recursive: true });
  copyFileSync(archive, join(output, filename));
  console.log(`已生成 dist-mobile-release/${filename}，安装前需要有效的 Apple 签名。`);
}

assert.match(build, /^[1-9]\d*$/, 'IOS_BUILD_NUMBER 必须是正整数');
assert.ok(checkOnly || process.platform === 'darwin', '构建 IPA 需要 macOS 和 Xcode，其他平台可用 --check 检查资源');
run(process.execPath, [join(root, 'node_modules/@capacitor/cli/bin/capacitor'), 'sync', 'ios']);
checkResources(source);
if (checkOnly) {
  console.log(`iOS ${version} 资源和插件检查通过。`);
} else {
  const stage = mkdtempSync(join(tmpdir(), 'lunhui-ios-'));
  try {
    packageDeviceApp(stage);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
