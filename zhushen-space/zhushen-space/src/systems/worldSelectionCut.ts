// 只处理选世界时的发送副本。工坊大多按「阶位标题 → 身份/时点 → 初始事件」分段，
// 后面的开场白、人物表、任务和奖励往往来自另一个阶段，不能当成当前现场。
const tiers = '一二三四五六七八九';
const rank = (s: string) => s ? Number(s) || tiers.indexOf(s) + 1 : 0;
const heading = /^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}【?([一二三四五六七八九1-9])(?:[至~～—-]([一二三四五六七八九1-9]))?阶(?=[（(：:｜·】*\s]|详|补|切入|追加|$)/gm;
const identity = /^[ \t]*(?:-[ \t]*)?\*{0,2}(?:切入|接入)?身份(?:[ \t]*[／/][ \t]*(?:时点|時點|时机))?\*{0,2}[ \t]*[：:]/gm;
const event = /(?:初始事件|开局事件|核心事件|初始|事件)[ \t]*[A-Z]?(?:[（(][^）)\n]{1,35}[）)]|[二三]选一)?\*{0,2}[ \t]*[：:]/;
const afterScene = /开场白建议|開場白建議|(?:开场白?|開場白?|关键NPC(?:立场)?|NPC|主线钩子(?:[／/]支线)?|主线|支线|钩子|任务(?:方向(?:[／/]奖励)?)?|奖励|危险度(?:[／/]规避)?|危|奖|场景补充|收益)\*{0,2}[ \t]*[:：]|。目标[:：]|\*\*【?(?:细部|补场|各阶通用|本阶执行|峰值超阶)/;

// 明确的未填模板有时连「书页为准」都当作人名。丢弃这一个候选，仍可用同阶的其他段落。
const placeholders = [
  /主线对应时点|具名冲突(?:，立刻)?抉择|开局第一幕发生具体冲突|锚定「\s*」|正文[／/]书页为准|真名被呼喊/,
  /锚定[该本]世界主线中与本阶(?:破坏力)?匹配的具体时点|锚定与本阶破坏力匹配的主线时点|锚定本阶主线/,
  /贴合本阶的身份切入原作本阶时点|与【作品来源】相关的贴阶冲突|以贴阶身份进入《/,
  /与本切片相关的编外执行者|标题事件绑定的编外身份|已有编制或小队身份；锚定第一次不可逆站队|旧账本\/尸体\/禁书指向/,
];
const placeholder = (s: string) => placeholders.some(pattern => pattern.test(s));
const empty = /^(?:待补充|待填|待定|[*。\s…-]*)$/;

type Section = { from: number; to: number; title: string; body: string };

function sections(raw: string) {
  const headers = [...raw.matchAll(heading)];
  const parts: Section[] = headers.map((h, i) => {
    const block = raw.slice(h.index, headers[i + 1]?.index).trim();
    const title = block.match(/^(?:#{1,6}[^\n]*|\*\*[^\n]*?\*\*|\*[^*\n]*\*|【[^】\n]+】|[^\n]*?阶(?:[（(][^）)\n]*[）)])?)/)?.[0] ?? '';
    const body = block.slice(title.length).trim().replace(/^[：:]\s*/, '');
    return { from: rank(h[1]), to: rank(h[2] ?? h[1]), title, body };
  });

  // 有的工坊增补把低阶段落插到了原有高阶标题与正文之间。仅当低阶末段有两份
  // 独立的「身份＋事件」且紧接着回到原阶以上时，才将多出的第二份归还空标题。
  for (const [index, part] of parts.entries()) {
    if (part.body || part.from !== part.to) continue;
    let i = index + 1;
    while (i < parts.length && parts[i].to < part.from) i++;
    const lower = parts[i - 1];
    if (lower === part || (parts[i]?.from === part.from && !parts[i].title.includes('补'))) continue;
    const records = [...lower.body.matchAll(identity)];
    if (records.length !== 2) continue;
    const first = lower.body.slice(0, records[1].index);
    const second = lower.body.slice(records[1].index);
    if (event.test(first) && event.test(second)) {
      lower.body = first.trim();
      part.body = second.trim();
    }
  }
  return parts;
}

function oneScene(body: string) {
  const again = [...body.matchAll(identity)][1];
  const record = body.slice(0, again?.index);
  const scene = record.split(afterScene, 1)[0].replace(/^[ \t*-]+$/gm, '').trim();
  if (placeholder(scene) || /^补充[：:]/.test(scene) || empty.test(scene.replace(identity, '').trim())) return '';
  const first = scene.match(event);
  if (!first) return scene;

  // 只在明确列出多个场景时择一。角色身份、装备以及同一现场的行动选择也常用「或」。
  let setup = scene.slice(0, first.index).replace(/\n[ \t*-]*$/, '').trim();
  const events = scene.slice(first.index! + first[0].length).trim();
  if (empty.test(events)) return '';
  let initial = events.split(/初始事件|事件[ \t]*(?:[B-D]|[（(][B-D])|[；。]或/, 1)[0].trim();
  if (/^[①1A（(]|选一/.test(initial) || /选一/.test(first[0])) {
    initial = initial.split(/[\n；。][ \t]*(?:[2B][.、）]|[（(][2B][）)])|[；，]?②/, 1)[0].trim();
  }
  if (/(?:锚定|时点可选)[^。\n]*或/.test(setup) && /^[^。；，]{5,}，或/.test(initial) && !/选择|抉择|决定|必须/.test(initial.split('，或', 1)[0])) {
    initial = initial.split('，或', 1)[0];
  }
  if (setup.includes('①')) setup = setup.split(/(?:[；，]或?|\n[ \t*-]*可选)?②/, 1)[0].trim();
  if (initial !== events) {
    setup = setup.split(/[；。][ \t]*(?:B[.、]|B\s*线)/, 1)[0]
      .replace(/((?:锚定|时点可选)[^。\n或]{3,}?)[，、]?或[^。\n]*。?$/, '$1');
  }
  if (!initial) return '';
  // 长段落末尾常跟着逐项行动菜单、失败结局。只取现场段落，避免卡在半句。
  if (initial.length > 400) {
    const opening = initial.split(/\n/, 1)[0].trim();
    const end = opening.lastIndexOf('。', 300);
    initial = end >= 25 ? opening.slice(0, end + 1) : opening;
  }
  setup = setup.split(/若乐园生成略晚|可选场景钩子/, 1)[0].trim();
  const label = /选一/.test(first[0]) ? '初始事件：' : first[0];
  return [setup, label + initial].filter(Boolean).join('\n');
}

export function selectionCut(raw: string, tier: string): string {
  const text = raw.trim();
  if (!text) return '';
  const parts = sections(text);
  if (!parts.length) return oneScene(text);
  const target = rank(tier.trim().replace(/阶$/, ''));
  if (tier.trim() && !target) return '';
  // 自定义点名未指定阶位时只推荐最早一个有内容的阶位，不同时发送互斥的开局。
  const eligible = parts.filter(p => !target || (p.from <= target && target <= p.to));
  if (!target) eligible.sort((a, b) => a.from - b.from);
  let fallback = '';
  let fallbackTier = 0;
  for (const { title, body, from } of eligible) {
    if (!target && fallback && fallbackTier !== from) return fallback;
    if (/阶(?:补|追加|·支线事件池)/.test(title) || placeholder(title)) continue;
    const scene = oneScene(body);
    if (!scene) continue;
    const caption = title.includes('或') && event.test(scene) ? '**' + tiers[(target || from) - 1] + '阶**' : title;
    const candidate = caption + '\n' + scene;
    if (event.test(scene)) return candidate;
    if (!fallback) { fallback = candidate; fallbackTier = from; }
  }
  return fallback;
}
