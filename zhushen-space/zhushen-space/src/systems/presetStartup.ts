import type { TextGenPreset, WorldBook } from '../store/settingsStore';

/** 同一个游戏运行期只初始化一次。个人库回填后才能改动预设，封面停留不发请求。 */
export function createPresetLoader(load: () => Promise<void>) {
  let restored!: () => void;
  const personal = new Promise<void>(resolve => { restored = resolve; });
  let ready: Promise<void> | undefined;
  function ensureBuiltins() {
    if (!ready) {
      ready = new Promise<void>(resolve => {
        // 保持原有的 8 秒放行策略。超时只结束等待，不跳过个人库回填或重复启动加载。
        const timer = setTimeout(resolve, 8000);
        void personal.then(load).catch(error => console.warn('[内置预设] 载入失败', error)).finally(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return ready;
  }
  return { markWbRestored: restored, ensureBuiltins };
}

export function resolveActivePreset(ss: {
  textPresets: TextGenPreset[]; activeTextPresetId: string | null; activeTextPresetName?: string;
}): TextGenPreset | undefined {
  const list = ss.textPresets || [];
  const byId = ss.activeTextPresetId ? list.filter(p => p && p.id === ss.activeTextPresetId) : [];
  if (byId.length) return byId.find(p => !p.builtin) ?? byId[0];
  const byName = ss.activeTextPresetName ? list.filter(p => p && p.name === ss.activeTextPresetName) : [];
  return byName.find(p => !p.builtin) ?? byName[0] ?? list[0];
}

/** 仅更新原装世界选择书。编辑过的副本仍带 builtinKey，用户另行导入的同名书没有这个键。 */
export function installWorldBook(books: WorldBook[], key: string, parsed: Pick<WorldBook, 'name' | 'entries'>) {
  if (!parsed.entries.length) return books;
  const personal = books.some(b => !b.builtin && (b.builtinKey === key || b.name === parsed.name));
  const previous = books.find(b => b.builtin && b.builtinKey === key);
  if (personal) return previous ? books.filter(b => !b.builtin || b.builtinKey !== key) : books;
  if (previous) {
    return books.flatMap(b => {
      if (b === previous) return [{ ...previous, ...parsed }];
      return b.builtinKey === key ? [] : [b];
    });
  }
  const id = 'builtin:' + key;
  if (books.some(b => b.id === id)) return books;
  return [...books, { ...parsed, id, enabled: true, createdAt: Date.now(), builtin: true, builtinKey: key }];
}
