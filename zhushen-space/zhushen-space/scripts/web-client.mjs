import { readFileSync } from 'node:fs';

// 加载海报随应用壳缓存，V5.2 影片只缓存实际播放过的分片。
const opening = /^assets\/opening-(?:01-poster|01|02|wordmark|blade)-[\w-]+\.webp$/;

// 只预载启动、恢复、设置和读档所需的静态依赖。其余按需面板在首次使用后才缓存。
function appShell(bundle) {
  const files = new Set(Object.keys(bundle).filter(name => opening.test(name)));
  function include(name) {
    if (files.has(name)) return;
    const chunk = bundle[name];
    if (!chunk || chunk.type !== 'chunk') return;
    files.add(name);
    for (const css of chunk.viteMetadata?.importedCss ?? []) files.add(css);
    for (const dep of chunk.imports) include(dep);
  }
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk') continue;
    if (chunk.isEntry || /^(webRestore|main|GameRuntime|SettingsPanel|WebUpdatesPage|SaveLoadPanel)$/i.test(chunk.name)) {
      include(chunk.fileName);
    }
  }
  return [...files];
}

/** 各端共享客户端版本。网页按部署区分构建，同一版本再次发布仍可更新。 */
export function webClient(version, build) {
  return {
    name: 'lunhui-client',
    config() {
      return { define: {
        'import.meta.env.VITE_WEB_VERSION': JSON.stringify(version),
        'import.meta.env.VITE_WEB_BUILD': JSON.stringify(build),
      } };
    },
    transformIndexHtml() {
      if (build) return [{ tag: 'meta', attrs: { name: 'lunhui-build', content: build } }];
    },
    // 等 Vite 删除纯样式模块的临时 JS，再收集离线资源。
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        if (!build) return; // 桌面安装包不带 Service Worker
        const release = { version, build };
        const shell = appShell(bundle);
        const assets = Object.keys(bundle).filter(name => /^assets\/.+\.(js|css|woff2|webp)$/.test(name)
          || /^assets\/j52-\d{2}-[\w-]+\.mp4$/.test(name));
        const worker = readFileSync(new URL('./web-worker.js', import.meta.url), 'utf8');
        const source = `const RELEASE = ${JSON.stringify({ ...release, shell, assets })};\n${worker}`;
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
        this.emitFile({ type: 'asset', fileName: 'web-version.json', source: JSON.stringify(release) });
      },
    },
  };
}
