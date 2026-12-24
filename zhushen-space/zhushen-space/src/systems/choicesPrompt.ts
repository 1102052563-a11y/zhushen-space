import { CHOICES_FANFIC_SYSTEM, FANFIC_RULE, PLOT_CHOICES_RULE, MINI_THEATER_RULE } from '../promptRules';
import { useCharacters } from '../store/characterStore';
import { useGame } from '../store/gameStore';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { getPrompt, renderPrompt } from '../store/promptOverrideStore';
import type { useSettings } from '../store/settingsStore';
import { useTheater } from '../store/theaterStore';
import type { ChatMessage } from './chatMessage';
import { dispositionLine } from './dispositionGuard';
import { loadLunhuiCharacters, type LunhuiChar } from './lunhuiChars';
import { serializeTasks } from './miscParser';
import { recentNarrative } from './recentNarrative';
import { serializePlayerCard } from './structuredRecall';
import { pickTemplates, buildTheaterStyleBlock } from './theaterTemplates';

// 事实增强（核实正文里的现实可查证元素 → 锁定时代/事实锚点 → 下回合注入防穿帮）。
const FACT_RULE = `<事实增强>
剧情涉及现实可查证元素时，必须确保准确，不确定时**主动联网搜索核实**，优先采用最新/权威信息：
· 历史事件的年份、经过；特定年代的社会风貌与科技水平；历史人物的事迹。
· 真实地名、街道、店铺、地标的名称与位置；建筑外观与布局。
· 商品/各类物品的品牌、型号、价格区间须符合时代；车辆的品牌车型与发售年份。
· 职业行为、法律制度、医学、军事等专业内容的准确性。
规则：可查证的事实**不得臆造**；无法确定时**宁可模糊、不可编造**；故事设定与现实矛盾时**以设定为准**；信息自然融入叙事，禁止百科罗列。
【事实查证】核对当前场景、物品与事件逻辑，确保其 100% 贴合当前时代，不引入任何违和感。
【输出格式】**仅当本轮正文涉及可查证的现实元素时**输出下面这个块（不涉及则完全省略、不要输出空块、不要写"无"）：
【字数硬要求】**「本轮可查证元素」一栏不少于 200 字（中文）**——逐条把元素核实清楚、写具体（给出准确年份/型号/位置/价格区间等，并说明应为何状、有误处如何修正），不要敷衍成一两条。
<details><summary>事实查证</summary>
本轮可查证元素：（逐条"元素 → 核实结论/应为…"；有误的标出修正；详尽展开，合计≥200字）
需锁定的时代/事实锚点：（几条简短事实，每条一句、用；分隔，供后续剧情保持一致；无则写 —）
</details>`;

/* 随机挑 1~多位：1 位最常见，偶尔 2~4 位；多位时取自同一「世界」分组（彼此有关联）。*/
function pickTheaterCharacters(all: LunhuiChar[]): LunhuiChar[] {
  if (!all.length) return [];
  const r = Math.random();
  let count = r < 0.45 ? 1 : r < 0.8 ? 2 : r < 0.95 ? 3 : 4;
  if (count === 1) return [all[Math.floor(Math.random() * all.length)]];
  const byWorld = new Map<string, LunhuiChar[]>();
  for (const c of all) { const w = c.world || '未分组'; (byWorld.get(w) ?? byWorld.set(w, []).get(w)!).push(c); }
  const eligible = [...byWorld.values()].filter((g) => g.length >= 2);
  if (!eligible.length) return [all[Math.floor(Math.random() * all.length)]];
  const group = eligible[Math.floor(Math.random() * eligible.length)];
  count = Math.min(count, group.length);
  const pool = [...group]; const out: LunhuiChar[] = [];
  for (let k = 0; k < count; k++) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  return out;
}
/* 把抽到的人物档案拼成注入块（追加在 MINI_THEATER_RULE 之后的 system 段）。*/
function buildTheaterCharBlock(picked: LunhuiChar[]): string {
  const head = picked.length > 1
    ? `本次抽到 ${picked.length} 位人物（同属「${picked[0].world || '同一世界'}」、彼此存在关联）——写他们之间的互动小剧场`
    : `本次抽到 1 位人物——写他/她的个人日常小剧场`;
  const body = picked.map((c, i) => `── 人物档案 ${i + 1}：${c.name}（所属：${c.world || '未分组'}）──\n${c.content}`).join('\n\n');
  return `【本次小剧场·人物档案（只读取这些档案的信息，不要引入其它人物 / 设定 / 主线剧情）】\n${head}。\n\n${body}`;
}

/* 取正文结尾 ~max 字作为「续写锚点 / 唯一生成起点」：末 max 字即真实结尾（选项须从此处接续，绝不回退到更早段落）。
   若截断处切进句子中段，向后顺移到最近的句末标点/换行，让锚点从一个干净的句子开头起（最多让掉 40%，保证仍留住足够结尾）。*/
function narrativeTail(s: string, max = 300): string {
  const t = (s || '').replace(/\s+$/, '').trim();
  if (t.length <= max) return t;
  let slice = t.slice(-max);
  const m = slice.match(/[。！？…”」』）.!?\n]/);   // 切片里第一个句末/换行边界
  if (m && m.index != null && m.index < max * 0.4) slice = slice.slice(m.index + 1).trim();
  return slice;
}

/* 选项/同人/事实/小剧场 共用判定上下文：主角全卡 + 在场 NPC 全信息 + (可选)当前任务 + 最近五回合正文(背景) + 正文结束锚点(唯一起点) */
function buildChoicesPhaseContext(rows: readonly ChatMessage[], text: string, includeQuest: boolean, assistantMsgId: number): string {
  const P = usePlayer.getState();
  const game = useGame.getState().player;
  const b1 = useCharacters.getState().characters['B1'];
  const playerCard = serializePlayerCard(
    P.profile, game, b1?.skills ?? [], b1?.traits ?? [], useItems.getState().items,
    { maxNpcs: 0, maxSkills: 99, maxItems: 99, maxSubProfs: 99 },
    b1?.titles, b1?.subProfessions, useItems.getState().currency,
    undefined, undefined, undefined, false, true,   // allItems=true：读全部物品栏（含效果），供「剧情选项」据能力/物品设计行动
  );
  const npcBlocks = Object.values(useNpc.getState().npcs)
    .filter((n) => n.onScene && !n.isDead)
    .map((r) => {
      const a = r.attrs;
      const bits = [
        `${r.name || r.id}${r.gender ? `(${r.gender})` : ''}`,
        r.npcTag && `标签:${r.npcTag}`, r.realm && `阶位/身份:${r.realm}`,
        r.profession && `职业:${r.profession}`, r.age && `年龄:${r.age}`,
        a && `六维:力${a.str} 敏${a.agi} 体${a.con} 智${a.int} 魅${a.cha} 幸${a.luck}`,
        r.personality && `性格:${r.personality}`, `好感:${r.favor}`,
        r.principles && `原则底线:${r.principles}`,
        r.sampleLines && `范例台词/口癖:${r.sampleLines}`,
        `对主角态度:${dispositionLine(r)}`,
        (r.items?.length ?? 0) > 0 && `持有物:${r.items.map((it) => `${it.name}(${it.category}${it.gradeDesc ? '·' + it.gradeDesc : ''})`).join('、')}`,
      ].filter(Boolean);
      return '· ' + bits.join(' | ');
    }).join('\n');
  // 当前任务（主线/支线）→ 供「任务导向」选项 A~D 生成（仅生成选项时才取）
  const questText = includeQuest ? serializeTasks(useMisc.getState().tasks ?? []) : '';
  const worldName = useMisc.getState().worldName || '';   // 当前世界名 → 供「原著接轨」判断是否已知原著并联网搜其剧情
  // 主角人设（性格/身份/背景）单独提前置顶 → 选项必须贴合，别写成清一色冷酷装逼
  const pf = P.profile;
  const persona = [
    pf.name && `主角:${pf.name}`, pf.identity && `身份:${pf.identity}`, pf.profession && `职业:${pf.profession}`,
    pf.personality && `性格:${pf.personality}`, pf.personalityDetail && `性格描述:${pf.personalityDetail}`,
    pf.background && `背景:${pf.background}`,
  ].filter(Boolean).join('｜');
  if (!includeQuest) return [
    worldName && '【当前世界】' + worldName,
    persona && '【主角人设】' + persona,
    '【主角全部信息】\n' + playerCard,
    '【在场角色全部信息（含持有物）】\n' + (npcBlocks || '（无）'),
    '【最近五回合正文·仅作背景】\n' + recentNarrative(rows, text, 5, assistantMsgId).slice(-16000),
  ].filter(Boolean).join('\n\n');
  return [
    worldName ? `【当前世界】${worldName}（若为已知原著世界，按"原著接轨"要求联网搜其剧情、让选项接入原著剧情线）` : '',
    persona ? `【主角人设·选项必须贴合此性格与语气（最高优先，勿写成清一色冷酷/逞强）】${persona}` : '',
    `【主角全部信息】\n${playerCard}`,
    `【在场角色全部信息（含持有物）】\n${npcBlocks || '（无）'}`,
    `【当前任务（主线/支线 → 据此生成"任务导向"选项 A~D）】\n${questText}`,
    // 五回合正文降格为「仅作背景」，紧跟其后再压上「正文结束锚点」——治用户报的「选项常回退到前文、不接正文最后内容」。
    `【最近五回合正文·仅作背景（用来把握主角处境/心态/关系基调；⚠不要从这里挑选起点、不要续写这里已经翻篇的场景）】\n${recentNarrative(rows, text, 5, assistantMsgId).slice(-16000)}`,
    `【⚑ 正文结束处 · 选项的唯一生成起点（最高优先，放在最后=最近记忆）】\n以下是本回合正文的结尾原文。8 个选项必须**紧接这一刻**、作为主角在此处的下一步反应 / 行动来设计；严禁回退到上面背景里更早、已经过去的情节，严禁续写已经收尾的场景：\n"""\n…${narrativeTail(text, 300)}\n"""`,
  ].filter(Boolean).join('\n\n');
}

export function rerollDirection(direction: string, prev: readonly string[]) {
  let dir = direction.trim();
  if (prev.length) dir += `${dir ? '\n\n' : ''}【上一版选项，请换全新角度、不要重复以下任何一条】\n${prev.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n')}`;
  return dir;
}

/** 正文与提示词在发起时取快照，小剧场的远程人物库与正文悬浮图鉴共用缓存。 */
export async function choicesMessages(ss: ReturnType<typeof useSettings.getState>,
  rows: readonly ChatMessage[], text: string, id: number, direction: string, current: () => boolean) {
  const wantChoices = ss.plotChoices, wantFanfic = ss.fanficMode, wantFact = ss.factCheck, wantTheater = ss.miniTheater;
  const user = buildChoicesPhaseContext(rows, text, wantChoices, id);
  const sysParts = [getPrompt('CHOICES_FANFIC_SYSTEM', CHOICES_FANFIC_SYSTEM)];
  if (wantFanfic) sysParts.push(getPrompt('FANFIC_RULE', FANFIC_RULE));
  if (wantFact) sysParts.push(FACT_RULE);
  if (wantChoices) sysParts.push(renderPrompt(ss.choicesPrompt?.trim() || PLOT_CHOICES_RULE));   // 玩家在设置里自定义了就整段替换，否则用内置；过一遍变量标签
  if (wantTheater) {
    sysParts.push(getPrompt('MINI_THEATER_RULE', MINI_THEATER_RULE));
    const picked = pickTheaterCharacters(await loadLunhuiCharacters());   // 从 wiki 人物条目随机抽 1~多位（多位则同世界·有关联）
    if (!current()) return;
    if (picked.length) sysParts.push(buildTheaterCharBlock(picked));
    // 🎭 花样模板：从玩家维护的清单里随机抽 pickCount 条（全禁用/空则回退内置全集，见 pickTemplates 兜底）
    const T = useTheater.getState();
    T.ensureSeeded();
    const styles = buildTheaterStyleBlock(pickTemplates(useTheater.getState().templates, T.pickCount));
    if (styles) sysParts.push(styles);
  }
  sysParts.push(`【本次输出顺序】${wantFanfic ? '先输出 <details>同人搜索内容</details> 块（涉及已知作品角色才输出，可多个）；' : ''}${wantFact ? '再输出 <details>事实查证</details> 块（涉及现实可查证元素才输出）；' : ''}${wantChoices ? '然后输出 <choices> 块（A~H 共 8 个选项）；' : ''}${wantTheater ? '最后输出 <xiaojuchang> 小剧场块（严格按「小剧场世界书」的 HTML/内联 CSS 折叠格式，与主线无关的番外彩蛋）。' : ''}除这些标签块外不要有任何其它文字。`);
  if (!wantChoices && !wantTheater) sysParts.push('若本轮没有符合条件的同人或事实条目，请只输出 <skip/>。');
  // 越南语环境（且「内容用当前语言生成」开）：强制上述各块的自然语言内容用越南语——直接写进本预设，压过 FANFIC_RULE/FACT_RULE 里的中文格式惯性（全局输出语言指令太靠后易被这两条详规盖过）。
  if (ss.language === 'vi' && ss.evolveOutputLang) {
    sysParts.push(`【输出语言＝Tiếng Việt（越南语）·最高优先】上述各块（同人搜索内容 / 事实查证 / 选项 / 小剧场）中**一切面向玩家阅读的自然语言文字**——同人梗与桥段说明、事实查证的结论与理由、每个选项的文本、小剧场的对白与旁白——**一律用越南语书写**，即便上面的规则示例是用中文写的也要改用越南语。仅保留：① 结构标签本身（<details>、<summary>、<choices>、<xiaojuchang>、A~H 选项字母、HTML 标签与内联 CSS）；② 系统枚举 / 字段名 / 数字 / 代码 / 专有作品原名。一句话：给玩家读的文字→越南语，喂给程序解析的标签结构→原样。`);
  }
  // 手动「重新生成」：玩家自定义方向（最高优先），并要求与上一版明显不同
  const dir = (direction || '').trim();
  if (dir) sysParts.push(`【本次为"重新生成"·玩家自定义方向（最高优先）】请在严格遵守上面各块的全部规则与格式（含各块各自的字数要求）的前提下，让本次产出整体贴合以下方向 / 侧重，并给出与之前明显不同的新内容、不要重复上一版：\n${dir}`);
  return [
    { role: 'system', content: sysParts.join('\n\n') },
    { role: 'user', content: user },
  ];
}
