import { parseWorldLib, selectionRuleText } from '../src/systems/worldLib.ts';

type SourceBook = {
  name: string;
  entries: Record<string, { uid: number; key: string[]; comment: string; content: string }>;
};
type Catalog = { worlds: { name: string; lib: string; tiers: string[] }[] };

/**
 * 工坊清单含各阶切入范围及后续增补，旧世界书保留玩家熟悉的编号和剧情简介。
 * 只写游戏自用的预设副本，不把生成结果反写进工坊的输入文件。
 */
export function compileSelectionBook(source: SourceBook, catalog: Catalog, leisure: boolean) {
  const book = structuredClone(source);
  if (!catalog.worlds?.length) throw new Error('工坊世界清单为空');
  const library = leisure ? '休闲' : '主库';
  let count = 0;
  for (const entry of Object.values(book.entries)) {
    entry.content = selectionRuleText(entry.content);
    if (entry.comment.includes('切入点·googlesearch')) {
      entry.comment = '切入点与剧情节点';
      entry.key = ['切入点', 'entry_point'];
      continue;
    }
    const tier = leisure
      ? (entry.key.includes('【选择休闲世界】') ? '休闲' : '')
      : entry.key.join(' ').match(/选择([一二三四五六七八九])阶世界/)?.[1];
    if (!tier) continue;
    const collisions = new Set<string>();
    const { nameById } = parseWorldLib(entry.content, name => collisions.add(name));
    if (!nameById.size) throw new Error(tier + '世界书缺少原始编号');
    const names = new Set(nameById.values());
    const add = (name: string, id: number) => {
      if (names.has(name)) return;
      if (/[|"\r\n]/.test(name)) throw new Error('不支持的世界名 ' + name);
      while (nameById.has(id)) id++;
      nameById.set(id, name);
      names.add(name);
    };
    // 预留旧号段。使用工坊总表的位置，使同一世界的增补号跨阶一致。
    catalog.worlds.forEach((world, i) => {
      if (world.lib === library && world.tiers.includes(tier)) add(world.name, 2001 + i);
    });
    // 原生世界小表与主库从 1 重复计数，另有少量手工录入撞号。只补在原条目所属阶位。
    let extraId = 10001;
    for (const name of collisions) add(name, extraId++);

    // 主库的剧情提示和休闲库的作品备注按原编号保留。只移除旧抽签、自选替补、固定数量及标签模板。
    const prose = new Map<number, string>();
    for (const line of entry.content.split(/\r?\n/)) {
      const match = line.match(/^\s*(\d+)[.、]\s*\*\*([^*|]+?)\*\*\s*[|｜]/);
      if (match && nameById.get(+match[1]) === match[2].trim()) prose.set(+match[1], line.trim());
    }
    for (const m of entry.content.matchAll(/- id:\s*(\d+)\r?\n\s*name:\s*"([^"\r\n]+)"\r?\n\s*note:[ \t]*[^\r\n]+/g)) {
      if (nameById.get(+m[1]) === m[2]) prose.set(+m[1], m[0]);
    }
    const difficulty = entry.content.match(/difficulty_levels:\s*([^\n]+)\s*power:\s*"([^"]+)"\s*threat:\s*"([^"]+)"/);
    const hint = leisure ? '休闲世界固定一阶，以轻松日常、交往和探索为主。'
      : difficulty ? [difficulty[1], difficulty[2], difficulty[3]].join(' ') : tier + '阶';
    entry.content = [
      hint, '【世界编号表】',
      ...[...nameById].sort(([a], [b]) => a - b).map(([id, name]) => prose.get(id) ?? `"${id}|${name}"`),
    ].join('\n');
    count++;
  }
  if (count !== (leisure ? 1 : 9)) throw new Error(library + '阶位条目不全');
  return book;
}
