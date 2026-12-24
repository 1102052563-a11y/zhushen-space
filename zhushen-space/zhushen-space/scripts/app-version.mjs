import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 手机、网页、桌面安装包使用同一个正式版本号。
export function appVersion(root) {
  const manifest = readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8');
  const section = manifest.split(/^[ \t]*\[package\][ \t]*(?:#.*)?$/m)[1]?.split(/^[ \t]*\[/m)[0];
  const version = section?.match(/^[ \t]*version\s*=\s*"([0-9]+\.[0-9]+\.[0-9]+)"[ \t]*(?:#.*)?$/m)?.[1];
  if (!version) throw new Error('无法读取 src-tauri/Cargo.toml 的 [package] version');
  return version;
}
