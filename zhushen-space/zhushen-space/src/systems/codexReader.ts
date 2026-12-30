import type { Article } from '../store/codexLibraryStore';
import { CODEX_MODULES } from '../worldCodexModules';
import { codexNorm, itemCategory, personTags, type CodexEntry } from './worldCodexContextEntries';

const people = 'canon_characters_bio', items = 'unique_assets', plot = 'key_plot_points';
const labels = /^(?:姓名|名称|角色|身份|分类|类型|类别|别名|化名|本名|能力|性格|性格与能力|结局|最终结局|关键事件|主要事件|立场|目标|阵营|所属阵营|势力|所属势力|前置条件|条件|时间|地点|后果|阶段|限制|代价|归属|作用|核心作用|使用条件|取得条件|登场|首次登场|可用时期|成员|代表人物|来源|说明|备注|路线|境界|克制|等级|入门条件|成长路线|力量来源)$/;
const plain = (s: string) => s.replace(/\*\*/g, '').trim();
const titleText = (s: string) => plain(s).replace(/[：:]\s*$/, '').trim();
const isList = /^(?:[-*•]\s+|【\d+】\s*|[（(]\d+[）)]\s*|(?:\d{1,3}|[一二三四五六七八九十]+)[、.．)]\s*)/;
type Block = { title: string; lines: string[]; parts?: string[] };

/** 先识别显式标题与逐行条目，未知格式原样留在当前卡片。旧版的纯段落也能完整回读。 */
function splitArticle(key: string, content: string) {
  const blocks: Block[] = [];
  let current: Block | undefined;
  const entity = key === people || key === items || key === 'factions' || key === 'power_system';
  const sectioned = /^(?:#{1,6}\s*\S|\*\*[^*\n]+\*\*\s*[：:]?\s*$)/m.test(content);
  const open = (title: string, rest = '', parts?: string[]) => {
    current = { title, lines: rest ? [rest] : [], parts };
    blocks.push(current);
  };
  for (const raw of content.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { current?.lines.push(''); continue; }
    const bullet = isList.test(line);
    const clean = line.replace(isList, '');
    const text = plain(clean);
    const head = clean.match(/^#{1,6}\s*(\S.*)$/) ?? clean.match(/^\*\*([^*]+)\*\*\s*[：:]?$/)
      ?? clean.match(/^【([^\n】]{1,65})】[：:]?$/);
    const name = head && titleText(head[1]);
    if (name && (!current || !labels.test(name))) {
      open(name);
      continue;
    }
    if ((entity || key === plot) && /[｜|]/.test(text)) {
      const parts = text.replace(/^[｜|]|[｜|]$/g, '').split(/[｜|]/).map(s => s.trim());
      const title = titleText(parts[0]);
      if (title && title.length <= 72 && !labels.test(title) && !/^[：:\- ]+$/.test(title)
          && !/[：:。！？]/.test(title) && parts.slice(1).some(Boolean)) {
        open(title, parts.slice(1).join('\n'), parts);
        continue;
      }
    }
    const pair = text.match(/^([^：:。！？]{1,60})[：:]\s*(.+)$/);
    const namedRow = (key === people || key === items) && !/^\s/.test(raw) && !!current?.parts;
    if (pair && !labels.test(pair[1].trim()) &&
        (clean.startsWith('**') || namedRow || !sectioned && (bullet || (!current?.title && entity)))) {
      open(pair[1].trim(), pair[2], [pair[1], pair[2]]);
      continue;
    }
    if ((!sectioned || !current || line.startsWith('【')) && bullet && /^(?:【\d+】|[（(]?\d+|[一二三四五六七八九十]+、)/.test(line)
        && text.length <= 48 && !/[。！？，：:]/.test(text) && !current?.parts) {
      open(text);
      continue;
    }
    if (!current || (!current.title && current.lines.at(-1) === '')) open('');
    current!.lines.push(plain(raw));
  }
  return blocks;
}

function identity(label: string, text: string) {
  const m = label.match(/^(.+?)[（(]([^()（）]+)[）)]$/);
  const title = (m?.[1] ?? label).trim();
  const aliases = new Set<string>();
  function add(raw?: string) {
    if (!raw) return;
    for (const part of raw.replace(/^(?:又名|别名|本名|化名)[：:]?\s*/, '').split(/[,，、／/;；]/)) {
      const alias = part.trim();
      if (alias && alias !== title && alias.length <= 40) aliases.add(alias);
    }
  }
  add(m?.[2]);
  for (const match of text.matchAll(/(?:别名|又名|本名|化名|绰号)[：:]\s*([^。\n；;｜|]{1,90})/g)) add(match[1]);
  add(title.match(/[·・]([^·・]{2,10})$/)?.[1]);
  return { title, aliases: [...aliases] };
}

/** 同名只给出本局对照，不能从原著推断玩家已见、已获得或已达到某阶段。 */
function localIndex(key: string, local: CodexEntry[]) {
  const panel = key === people ? 'npc' : key === items ? 'backpack' : key === 'factions' ? 'faction' : undefined;
  const map = new Map<string, CodexEntry | null>();
  for (const e of local) {
    if (e.key !== key && !(panel && e.key === 'run' && e.target?.panel === panel)) continue;
    const name = codexNorm(e.title);
    if (!name) continue;
    const earlier = map.get(name);
    if (earlier === null) continue;
    if (earlier && earlier.target?.panel === panel && e.target?.panel === panel
        && earlier.target?.id !== e.target?.id) {
      map.set(name, null);
      continue;
    }
    if (!earlier || (e.comparison && !earlier.comparison) ||
        (panel && e.target?.panel === panel && earlier.target?.panel !== panel)) map.set(name, e);
  }
  return map;
}

export function readCodexSection(key: string, section: Article, local: CodexEntry[]): CodexEntry[] {
  const source = section.author === 'player' ? '玩家修订' : section.author === 'import' ? '导入资料'
    : section.sources?.length ? 'AI 整理 · 附检索来源' : section.search ? '已请求联网 · 未返回引文' : 'AI 整理 · 未联网核实';
  const fallback = section.title || CODEX_MODULES.find(m => m.key === key)?.title || '资料原文';
  const counts = new Map<string, number>();
  const index = localIndex(key, local);
  const entries: CodexEntry[] = [];
  for (const block of splitArticle(key, section.content)) {
    const raw = block.lines.join('\n').trim();
    if (!raw && !block.title) continue;
    const label = block.title || fallback;
    const { title, aliases } = key === people || key === items || key === 'factions'
      ? identity(label, raw) : { title: label, aliases: [] };
    const body = raw || label;
    const match = block.title ? index.get(codexNorm(title)) : undefined;
    const count = (counts.get(title) ?? 0) + 1;
    counts.set(title, count);
    const id = 'ai:' + key + ':' + title + (count === 1 ? '' : ':' + count);
    const tags = new Set(match?.tags);
    const entry: CodexEntry = {
      id, key, title, aliases, body, source,
      category: match?.category,
      comparison: match?.key === 'run' ? match.source + ' · 同名记录 · ' + match.body : match?.comparison,
      target: match?.target, change: match?.change, turn: match?.turn, messageId: match?.messageId,
    };
    entry.condition = body.match(/(?:取得条件|获取条件|前置条件|前提条件|获得方式|触发条件|取得方式|前置|前提)[：:]\s*([^。\n;；｜|]{1,120})/)?.[1]?.trim();
    if (key === plot) {
      entry.category = '篇章';
      entry.phase = entries.length + 1;
      entry.stage = block.title || '第' + entry.phase + '段';
    } else if (key === people || key === items) {
      entry.stage = body.match(/(?:首次登场|首次出现|可用时期|出现篇章|登场阶段|阶段)[：:]\s*([^。\n；;，,、｜|]{1,32})/)?.[1]?.trim();
      if (key === people) {
        entry.category = '人物';
        entry.faction = body.match(/(?:所属势力|所属阵营|所属组织|阵营|隶属|势力)[：:]\s*([^\n，,。；;、/｜|]{1,32})/)?.[1]?.trim() || match?.faction;
        for (const tag of personTags(label + '\n' + body)) tags.add(tag);
      } else {
        const kind = block.parts && block.parts.length >= 3 ? block.parts[1] : '';
        entry.category = kind && kind.length <= 14 ? kind.replace(/^(?:类型|类别)[：:]\s*/, '') : itemCategory(title + '\n' + body);
      }
    } else if (key === 'hidden_arc') tags.add('隐藏');
    else if (key === 'factions') entry.category = '势力';
    else if (key === 'power_system') entry.category = '力量体系';
    entry.tags = [...tags];
    entries.push(entry);
  }
  return entries;
}

/** 标题和别名优先，多个词可分别命中阵营、篇章及正文。 */
export function searchCodex(entries: CodexEntry[], query: string): CodexEntry[] {
  const q = codexNorm(query);
  if (!q) return entries;
  const words = query.trim().split(/\s+/).map(codexNorm).filter(Boolean);
  const results: { entry: CodexEntry; rank: number }[] = [];
  for (const entry of entries) {
    const title = codexNorm(entry.title);
    const names = (entry.aliases || []).map(codexNorm);
    let rank = title === q ? 0 : names.includes(q) ? 1 : title.startsWith(q) ? 2
      : names.some(a => a.startsWith(q)) ? 3 : title.includes(q) ? 4 : names.some(a => a.includes(q)) ? 5 : 6;
    if (rank === 6) {
      const meta = [entry.faction, entry.category, entry.stage, entry.condition, entry.change, ...(entry.tags || [])].map(codexNorm);
      if (!meta.some(m => m.includes(q))) {
        const fields = [title, ...names, ...meta, codexNorm(entry.body), codexNorm(entry.comparison)];
        if (!words.every(w => fields.some(s => s.includes(w)))) continue;
        rank = 7;
      }
    }
    results.push({ entry, rank });
  }
  return results.sort((a, b) => a.rank - b.rank).map(r => r.entry);
}
