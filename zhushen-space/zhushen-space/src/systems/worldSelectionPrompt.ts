import type { WorldBook, WorldBookEntry } from '../store/settingsStore';
import type { WorldDetail } from './worldDetail';
import { parseWorldDoc } from './worldDetailInject';
import { isLeisureBook, selectionRuleText, TIER_CNS } from './worldLib';
import { WORLD_GEN_PROMPT } from '../worldGenPrompt';

export interface WorldSelectionContext {
  tier: string; // 一、二……。自定义世界可不指定
  leisure: boolean;
  home: string;
  books: WorldBook[];
  systemPrompt: string;
}

export function normalizeSelectionTier(rank: string) {
  const t = rank.trim().replace(/[阶世界\s]/g, '');
  return /^[1-9]$/.test(t) ? TIER_CNS[Number(t) - 1] : t;
}

// 旧版个人副本仍可能把整本目录、抽签流程和酒馆输出模板写在同一条目里。
// 只摘出目标阶位的背景及点名条目。普通玩家规则保留，既不改写也不重新安装个人书。
function referenceText(entry: WorldBookEntry, names: Set<string>) {
  const raw = selectionRuleText(entry.content.trim());
  if (!raw) return '';
  const legacy = raw.includes('<System_Rules>') && raw.includes('world_count:');
  const prose = /^\s*\d+[.、]\s*\*\*([^*\n|]+?)\*\*\s*[|｜]/;
  const keep: string[] = [];
  if (legacy) {
    const difficulty = raw.match(/difficulty_levels:\s*([\s\S]*?)\r?\n\s*\r?\n/);
    if (difficulty) keep.push(difficulty[1]);
  }
  const lines = raw.split(/\r?\n/);
  let inTemplate = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (legacy && line.includes('<System_Rules>')) inTemplate = true;
    if (legacy && line.includes('</System_Rules>')) { inTemplate = false; continue; }
    const row = line.match(prose);
    if (row) {
      if (names.has(row[1].trim())) keep.push(line);
      continue;
    }
    if (/^\s*[-*]?\s*id:\s*\d+\s*$/.test(line)) {
      const name = lines[i + 1]?.match(/^\s*name:\s*"?([^"]+?)"?\s*$/)?.[1];
      if (name) {
        i++;
        const note = lines[i + 1]?.match(/^\s*note:\s*(.+)$/)?.[1];
        if (note) i++;
        if (note && names.has(name)) keep.push(name + ' ' + note);
        continue;
      }
    }
    if (inTemplate || line === '【世界编号表】') continue;
    const item = line.match(/^\s*[*>" -]*\d+\s*[|｜]([^|｜]+)(?:[|｜](.+))?/);
    if (item) {
      if (item[2] && names.has(item[1].trim())) keep.push(line);
      continue;
    }
    keep.push(line);
  }
  return keep.join('\n').trim();
}

function references(ctx: WorldSelectionContext, names: string[]) {
  const text: string[] = [];
  const selected = new Set(names);
  const context = [ctx.tier, ctx.systemPrompt, ...names].join('\n').toLowerCase();
  for (const book of ctx.books) {
    if (!book.enabled || isLeisureBook(book) !== ctx.leisure) continue;
    for (const entry of book.entries) {
      if (!entry.enabled) continue;
      const keys = entry.key.filter(Boolean);
      // 单字关键词（如“三”）也出现在作品名与正文预设中。阶位目录只按选择器当前阶位命中。
      const tierKeys = keys.filter(k => /选择[一二三四五六七八九]阶世界/.test(k));
      if (tierKeys.length) {
        if (!ctx.tier || !tierKeys.some(k => k.includes(`选择${ctx.tier}阶世界`))) continue;
      } else if (!ctx.leisure && !entry.constant && !(entry.selective && keys.some(k => context.includes(k.toLowerCase())))) {
        continue;
      }
      const body = referenceText(entry, selected);
      if (body) text.push(body);
    }
  }
  return text.join('\n\n');
}

// 同一档案常有一到九阶的互斥开场。只取本阶，缺本阶时按背景设计合适的介入点。
function cutForTier(cut: string, tier: string) {
  if (!cut || !tier) return cut;
  const headers = [...cut.matchAll(/^[ \t]*(?:\*{1,2}|#{1,5})?[ \t]*【?([一二三四五六七八九])阶/gm)];
  if (!headers.length) return cut;
  const i = headers.findIndex(m => m[1] === tier);
  if (i < 0) return '';
  return cut.slice(headers[i].index, headers[i + 1]?.index).trim();
}

// 工坊会保留标有 ABORT 的未核实文档。它们没有可用设定，其中的停写说明不能发给生成模型。
function usableText(value = '') {
  return /(?:^#{1,6}[ \t]+ABORT\s*$|<!--meta\b[^\n]*\bstatus=ABORT\b)/im.test(value) ? '' : value.trim();
}

function detailBlock(detail: WorldDetail, tier: string, size: number) {
  const cut = cutForTier(usableText(detail.cut), tier).slice(0, Math.floor(size * 0.45));
  const source = usableText(detail.plot);
  if (!source && !cut) return '';
  const { core } = parseWorldDoc(source);
  const cap = size - cut.length;
  const plot = core.length ? core.map(({ title, text }) => `【${title}】${text.slice(0, Math.floor(cap / core.length))}`).join('\n') : source;
  return `◆ ${detail.name}\n${plot.slice(0, cap)}` + (cut ? `\n切入参考\n${cut}` : '');
}

export function worldSelectionMessages(ctx: WorldSelectionContext, names: string[], details: WorldDetail[], repair = false) {
  const tier = ctx.leisure ? '一' : ctx.tier;
  const number = TIER_CNS.findIndex(t => t === tier);
  const rank = number < 0 ? (tier ? tier + '阶' : '未指定，按可介入的合理难度填写具体阶位')
    : `${tier}阶（任务 LV.${number * 10 + 1}–${number * 10 + 10}）`;
  const mode = ctx.leisure
    ? '休闲世界。仅主角一名契约者，没有其他契约者。'
    : '任务世界。天启乐园人数最多，轮回乐园最少，圣域、死亡、守望、圣光乐园人数居中。';
  const rules = references(ctx, names);
  // 正文会宽松匹配「世界名·地点」，点名时绝不拿同系列另一部的资料来补。
  const byName = new Map(details.map(d => [d.name, d]));
  const per = Math.min(5000, Math.floor(20000 / names.length));
  const matched = names.flatMap(n => {
    const detail = byName.get(n);
    const block = detail && detailBlock(detail, ctx.leisure ? '' : tier, per);
    return block ? [block] : [];
  });
  const user = [
    `【目标阶位】${rank}\n【主角所属乐园】${ctx.home}，主角计入该乐园。\n【模式】${mode}`,
    rules && '【世界书参考】\n' + rules,
    matched.length && `【同名档案】覆盖 ${matched.length}/${names.length} 个世界，其余也须生成。\n` + matched.join('\n\n'),
    repair && '本次只补上次遗漏或字段不全的世界，请重新输出清单内的完整卡片。',
    `【指定世界清单】\n${JSON.stringify(names)}\n仅输出 ${names.length} 个对象组成的 JSON 数组。逐字核对 name、顺序和数量，逐卡填完全部字段。`,
  ].filter(Boolean).join('\n\n');
  return [{ role: 'system', content: WORLD_GEN_PROMPT }, { role: 'user', content: user }];
}
