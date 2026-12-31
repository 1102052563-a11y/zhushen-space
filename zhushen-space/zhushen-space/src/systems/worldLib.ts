/* 世界库解析 / 抽样（纯函数·零依赖）：
   - parseWorldLib：解析世界书「选择N阶世界 / 休闲世界」条目 → {编号→世界名}（从 WorldSelector 抽出，点名 roll 与频道取材共用）。
   - sampleWorldPoolText：从已启用世界书按阶收集全部世界名并随机抽样一批，返回可直接注入提示词的分组文本
     （公共频道生成用：让帖子谈论的副本世界从整个世界库取材，而非预设里举例的几个热门世界）。 */

import { upperShelves, upperTier, upperTiers } from './upperWorlds';

export interface WorldLib { ids: number[]; nameById: Map<number, string>; count: number; }

// 解析「世界选择 / 休闲」世界书条目 → {世界书原始编号 id → 世界名}。**编号沿用世界书 id（可不连续），与世界书逐一对应**，
// 不再用「第几个出现」的连续序号（那会因世界库跳号导致 roll 出的编号和世界对不上）。
// 兼容五种格式：① 四~八阶主库散文式「N. **世界名** | **副标题**：描述」(最高优先·N=编号·取首个粗体为名)、
//   ② 带引号 "id|name"、③ 九阶 bold **id|name**、④ 裸行 id|name、⑤ 休闲 YAML id:/name:。
//   ①置首：四~八阶主世界库以此格式承载数百个世界(旧解析器认不出→roll编号对不上世界)，让规范编号(1=我欲封天…与一~三阶一致)胜出；
//   一~三/九阶无此格式故①命中0、行为不变；同编号撞重保留首个 → 主库编号压过误编号为1的「原生世界」小表。
export function parseWorldLib(content: string, onCollision?: (name: string) => void): WorldLib {
  const nameById = new Map<number, string>();
  const ids: number[] = [];
  const add = (idStr: string, name: string, quoted: boolean) => {
    // "id|name" 的引号已由正则剥离。书名中的 *、日文括号等是原名的一部分。
    const nm = quoted ? name.trim() : name.replace(/\*+/g, '').replace(/^["「\s]+|["」\s]+$/g, '').trim();
    if (!nm) return;
    const id = parseInt(idStr, 10);
    if (!Number.isSafeInteger(id)) return;
    if (nameById.has(id)) {
      if (nameById.get(id) !== nm) onCollision?.(nm);
      return;
    }
    nameById.set(id, nm);
    ids.push(id);
  };
  const patterns = [
    /(?:^|[\r\n])[ \t]*(\d+)[.、]\s*\*\*([^*\n|]+?)\*\*\s*[|｜]/g,
    /"(\d+)\|([^"|]+)"/g,
    /\*\*(\d+)\|([^*|]+)\*\*/g,
    /(?:^|[\r\n])[ \t>*-]*(\d+)\|([^"\n\r*|]+)/g,
    /id:\s*(\d+)\s*[\r\n]+\s*name:\s*"?([^"\n\r]+?)"?\s*(?=[\r\n]|$)/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(content)) !== null) add(m[1], m[2], re === patterns[1]);
  }
  ids.sort((a, b) => a - b);
  return { ids, nameById, count: ids.length };
}

// 结构化鸭子类型：settingsStore 的 WorldBook 天然满足（避免 systems 反向依赖 store 类型）
export interface WorldPoolBook {
  enabled: boolean;
  name?: string;
  builtinKey?: string;
  entries: { enabled: boolean; key?: string[]; content?: string }[];
}

// Fisher-Yates 前 n 个（世界数不足 n 时全取）
function pickN<T>(pool: T[], n: number): T[] {
  const arr = [...pool];
  const take = Math.min(n, arr.length);
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(Math.random() * (arr.length - i));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, take);
}

export const TIER_CNS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;
export const WORLD_PICK_COUNT = 10;
export const isLeisureBook = (b: WorldPoolBook) => b.builtinKey === 'wb-leisure' || b.name === '休闲世界';

// 只替换旧版内置条目的已知段落，保留玩家在后面追加的文字。构建副本和旧存档的发送副本共用。
export function selectionRuleText(content: string) {
  return content
    .replace(/^切入点·googlesearch生成·最高铁则:[\s\S]*?仍禁止虚构。/,
      '优先用对应阶位的档案。简述当地人物、地点、正在发生的事和可介入的事件。资料不全时用可信背景设计任务，不能声称查证过未知情节。')
    .replace(/^休闲世界人数·最高铁则:[\s\S]*?出现在休闲世界。/,
      '仅主角一名契约者，计入主角所属乐园。其他乐园无人派驻。');
}

export function selectionLibrary(books: WorldPoolBook[], tier: string, leisure: boolean): WorldLib {
  const nameById = new Map<number, string>();
  const collisions = new Set<string>();
  const high = !leisure && upperTier(tier);
  for (const book of books) {
    if (!book.enabled || leisure !== isLeisureBook(book)) continue;
    for (const e of book.entries) {
      if (!e.enabled || (!leisure && (!tier || !e.key?.some(k => high
        ? upperTier(k.match(/选择(绝强巅峰|至强巅峰|巅峰绝强|巅峰至强|绝强|至强)阶?世界/)?.[1] ?? '') === high
        : k.includes(`选择${tier}阶世界`))))) continue;
      const lib = parseWorldLib(e.content || '', name => collisions.add(name));
      for (const [id, name] of lib.nameById) {
        if (!nameById.has(id)) nameById.set(id, name);
        else if (nameById.get(id) !== name) collisions.add(name);
      }
    }
  }
  // 先取自定义同阶条目。内置选择书禁用或删除时不绕过用户设置。
  if (high && books.some(b => b.enabled && (b.builtinKey === 'wb-worldsel' || (!b.builtinKey && b.name === '世界选择')))) {
    const shelf = upperShelves[high];
    const base = 20001 + upperTiers.indexOf(high) * 1000;
    [...Object.keys(shelf.native), ...shelf.derived].forEach((name, index) => {
      const id = base + index;
      if (!nameById.has(id)) nameById.set(id, name);
      else if (nameById.get(id) !== name) collisions.add(name);
    });
  }
  // 玩家导入的多本书也可能都从 1 开始。先留足所有实际编号，再为被遮住的名称分配临时编号，不改个人书。
  if (collisions.size) {
    const known = new Set(nameById.values());
    let next = 10001;
    for (const name of collisions) {
      if (known.has(name)) continue;
      while (nameById.has(next)) next++;
      nameById.set(next++, name);
    }
  }
  // 多个旧编号可指向同一世界，手动点名仍支持全部旧号。随机池按世界名去重，避免抽十张只出九张。
  const first = new Map<string, number>();
  for (const id of [...nameById.keys()].sort((a, b) => a - b)) {
    const name = nameById.get(id)!;
    if (!first.has(name)) first.set(name, id);
  }
  return { nameById, ids: [...first.values()], count: first.size };
}

export function rollPickIds(ids: number[], n = WORLD_PICK_COUNT) {
  return pickN(ids, n);
}

// 合并多条目世界名（同名去重保首个）
function namesOf(entries: { content?: string }[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const e of entries) {
    const lib = parseWorldLib(e.content || '');
    for (const id of lib.ids) {
      const nm = lib.nameById.get(id)!;
      if (!seen.has(nm)) { seen.add(nm); names.push(nm); }
    }
  }
  return names;
}

/* 从已启用世界书收集「选择一~九阶世界」+「休闲世界」的全部世界名，每阶随机抽 perTier 个（休闲抽一半），
   返回按阶分组的多行文本（如「三阶：进击的巨人、咒术回战、…」）；世界库为空返回 ''（调用方据此跳过注入）。
   每次调用重新抽样 → 频道每次刷新谈论的世界随之轮换。条目定位逻辑与 WorldSelector.worldLib 一致。 */
export function sampleWorldPoolText(books: WorldPoolBook[], perTier = 8): string {
  const enabled = books.filter((b) => b.enabled);
  const lines: string[] = [];
  for (const cn of TIER_CNS) {
    const tierKey = `选择${cn}阶世界`;
    const names = namesOf(enabled.flatMap((b) => b.entries.filter((e) => e.enabled && (e.key || []).some((k) => k.includes(tierKey)))));
    if (names.length) lines.push(`${cn}阶：${pickN(names, perTier).join('、')}`);
  }
  const leisure = namesOf(
    enabled
      .filter(isLeisureBook)
      .flatMap((b) => b.entries.filter((e) => e.enabled)),
  );
  if (leisure.length) lines.push(`休闲（恋爱/日常向）：${pickN(leisure, Math.max(3, Math.floor(perTier / 2))).join('、')}`);
  return lines.join('\n');
}
