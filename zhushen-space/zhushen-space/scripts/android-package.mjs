// 构建可交给离线签名机的原始 APK，不在 CI 中保存正式签名密钥。
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { appVersion } from './app-version.mjs';

const version = appVersion(process.cwd());
if (!existsSync('android/app/src/main/assets/public/index.html')) throw Error('请先运行 cap sync android');
for (const id of ['JS-Slash-Runner', 'ST-Prompt-Template']) {
  if (!existsSync('android/app/src/main/assets/public/game-plugins/' + id + '.zip')) throw Error('缺少游戏插件 ' + id);
}
const gradle = ['--no-daemon', '--max-workers=3', ':app:assembleRelease'];
if (process.platform === 'win32') {
  execFileSync('cmd.exe', ['/d', '/c', 'gradlew.bat', ...gradle], { cwd: 'android', stdio: 'inherit' });
} else {
  execFileSync('sh', ['gradlew', ...gradle], { cwd: 'android', stdio: 'inherit' });
}
mkdirSync('dist-mobile-release', { recursive: true });
copyFileSync('android/app/build/outputs/apk/release/app-release-unsigned.apk',
  'dist-mobile-release/Lunhui-' + version + '-android-unsigned.apk');
