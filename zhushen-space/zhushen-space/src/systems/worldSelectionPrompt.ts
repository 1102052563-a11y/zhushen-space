import type { WorldBook, WorldBookEntry } from '../store/settingsStore';
import type { WorldDetail } from './worldDetail';
import { realmIdentity } from './realmIdentity';
import { missionApproach } from './paradiseMission';
import { selectionScene } from './worldSelectionScene';
import { cosmosWorldContext } from './cosmosConsequences';
import { isLeisureBook, selectionRuleText, TIER_CNS } from './worldLib';
import { WORLD_GEN_PROMPT } from '../worldGenPrompt';
import { TIER_LEVEL_RANGE } from './derivedStats';
import { upperTier } from './upperWorlds';
import type { WorldDraw } from './worldShuffle';

export interface WorldSelectionContext {
  tier: string; // 一、二……。自定义世界可不指定
  leisure: boolean;
  home: string;
  books: WorldBook[];
  systemPrompt: string;
  draws?: ReadonlyMap<string, WorldDraw>;
}

export function normalizeSelectionTier(rank: string) {
  const t = rank.trim().replace(/[阶世界\s]/g, '');
  return /^[1-9]$/.test(t) ? TIER_CNS[Number(t) - 1] : upperTier(t) ?? t;
}

// 旧版个人副本仍可能把整本目录、抽签流程和酒馆输出模板写在同一条目里。
// 只摘出目标阶位的背景及点名条目。普通玩家规则保留，既不改写也不重新安装个人书。
function referenceText(entry: WorldBookEntry, names: Set<string>, fallback: Set<string>) {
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
      // 同一世界的旧目录里可能混有多个章节和改名批注。仅在没有本阶开场时取一条干净的同名说明。
      const name = row[1].trim();
      if (fallback.has(name) && !/重复条目|条目重复|替换为[)）]|重复\/|此处改为|[|｜].*[|｜]/.test(line)) {
        keep.push(line);
        fallback.delete(name);
      }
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

function references(ctx: WorldSelectionContext, names: string[], fallback: Set<string>) {
  const text: string[] = [];
  const selected = new Set(names);
  const context = [ctx.tier, ctx.systemPrompt, ...names].join('\n').toLowerCase();
  for (const book of ctx.books) {
    if (!book.enabled || isLeisureBook(book) !== ctx.leisure) continue;
    for (const entry of book.entries) {
      if (!entry.enabled) continue;
      const keys = entry.key.filter(Boolean);
      // 单字关键词（如“三”）也出现在作品名与正文预设中。阶位目录只按选择器当前阶位命中。
      const tierKeys = keys.flatMap(k => k.match(/选择([一二三四五六七八九]阶|(?:巅峰)?(?:绝强|至强)(?:巅峰)?阶?)世界/)?.[1] ?? []);
      if (tierKeys.length) {
        if (!ctx.tier || !tierKeys.some(k => normalizeSelectionTier(k) === ctx.tier)) continue;
      } else if (!ctx.leisure && !entry.constant && !(entry.selective && keys.some(k => context.includes(k.toLowerCase())))) {
        continue;
      }
      const body = referenceText(entry, selected, fallback);
      if (body) text.push(body);
    }
  }
  return text.join('\n\n');
}

export function prepareWorldSelection(ctx: WorldSelectionContext, names: string[], details: WorldDetail[], repair = false,
  reasons?: ReadonlyMap<string, string>) {
  const tier = ctx.leisure ? '一' : normalizeSelectionTier(ctx.tier);
  const number = TIER_CNS.findIndex(t => t === tier);
  const high = upperTier(tier);
  const rank = high ? high + '（任务 LV.' + TIER_LEVEL_RANGE[high].join('–') + '）'
    : number < 0 ? (tier ? tier + '阶' : '未指定，按可介入的合理难度填写具体阶位')
    : `${tier}阶（任务 LV.${number * 10 + 1}–${number * 10 + 10}）`;
  const mode = ctx.leisure
    ? '休闲世界。仅主角一名契约者，没有其他契约者。'
    : '任务世界。天启乐园人数最多，轮回乐园最少，圣域、死亡、守望、圣光乐园人数居中。曙光可秘密介入，勿强行凑齐七方。';
  const home = realmIdentity(ctx.home);
  // 正文会宽松匹配「世界名·地点」，点名时绝不拿同系列另一部的资料来补。
  const byName = new Map(details.map(d => [d.name, d]));
  const per = Math.min(5000, Math.floor(20000 / names.length));
  const fallback = new Set(names);
  const fixedEntries = new Map<string, string>();
  const matched = names.flatMap(n => {
    const detail = byName.get(n) ?? { name: n, plot: '' };
    const block = selectionScene(detail, tier, ctx.leisure, per);
    if (block?.fixed) fixedEntries.set(n, block.cut);
    if (block?.cut) fallback.delete(n);
    return block ? [block.text] : [];
  });
  const rules = references({ ...ctx, tier }, names, new Set(fallback));
  const draws = names.flatMap(name => {
    const draw = ctx.draws?.get(name);
    return draw ? [[name, draw.worldType, draw.ecology, draw.atmosphere, draw.objective]] : [];
  });
  const corrections = repair ? names.flatMap(n => reasons?.has(n) ? [[n, reasons.get(n)]] : []) : [];
  const user = [
    `【目标阶位】${rank}\n【主角所属乐园】${home.name}，主角计入该乐园。\n【模式】${mode}`,
    rules && '【世界书参考】\n' + rules,
    draws.length && '【本批安排】按世界名、类型、生态、风貌、行动方向排列。type 照录。结合当地人物与资源，把方向落实到主线或支线的可验证目标，让生态影响风险或选择。不得套用别卡、另发任务、改写固定现场或授予特殊职衔。'
      + (ctx.leisure ? '只安排当地人的日常活动。' : '对本地人只写可见的本土因果。低阶仅接触外围线索。') + '\n' + JSON.stringify(draws),
    !ctx.leisure && '【' + home.name + '·委托方向】' + home.mission +
      missionApproach(home.name) + '以上做法应服务本批行动方向和固定现场，按本地已有的人物和资源转化，不引入其他世界的专有设定。' +
      '以现场已有利益冲突设计不同做法，主线给出可验证目标与交接凭证，公开风险和时限。常规失败代价参考' +
      home.penalty + '，已有契约和明确豁免优先。同批别重复目标，也不要把本园设施搬到任务世界。',
    fixedEntries.size && '标有【固定现场】的世界已预写切入点。按这一现场填写区域、身份、任务与期限，勿另设开场。entryPoint 照录切入参考，系统以原文为准。现场中的支线是本次游戏设定，不宣称属于原著正史。',
    !ctx.leisure && cosmosWorldContext(names),
    matched.length && `【同名档案】覆盖 ${matched.length}/${names.length} 个世界，其余也须生成。\n` + matched.join('\n\n'),
    fallback.size && '【未提供专用切入参考】' + JSON.stringify([...fallback]) +
      '。用可信的同名设定选择一个可行动的局部场景。地点和身份符合题材，切勿借用其他卡的事件或人物。没有可靠时间线时用相对时间和当下可观察的线索。',
    repair && '本次只补上次遗漏、字段不全或不符合要求的世界，请重新输出清单内的完整卡片。',
    corrections.length && '【上次未通过的原因】' + JSON.stringify(corrections) + '。按目标阶位重新校准现场和任务，不能只修改阶位标签。',
    `【指定世界清单】\n${JSON.stringify(names)}\n仅输出 ${names.length} 个对象组成的 JSON 数组。逐字核对 name、顺序和数量，逐卡填完全部字段。`,
  ].filter(Boolean).join('\n\n');
  const system = WORLD_GEN_PROMPT.replace('「轮回乐园」的任务世界生成器', '主角所属乐园的任务世界生成器');
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  return { messages, fixedEntries };
}

export function worldSelectionMessages(...args: Parameters<typeof prepareWorldSelection>) {
  return prepareWorldSelection(...args).messages;
}
