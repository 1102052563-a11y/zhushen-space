/** 仅处理本轮正文请求的输入。原文、存档、玩家设置与模型生成参数均不在这里修改。 */
export type PromptMode = 'fast' | 'balanced' | 'immersive' | 'original';
export const PROMPT_BUDGETS: Record<PromptMode, number> = { fast: 10000, balanced: 18000, immersive: 36000, original: 0 };
export const COMBAT_PROMPT_BUDGETS: Record<PromptMode, number> = { fast: 18000, balanced: 30000, immersive: 46000, original: 0 };
export const WORLD_BOOK_BUDGETS: Record<PromptMode, number> = { fast: 4000, balanced: 5000, immersive: 10000, original: 0 };
export const COMBAT_WORLD_BOOK_BUDGETS: Record<PromptMode, number> = { fast: 5000, balanced: 8000, immersive: 15000, original: 0 };
const MODE_NAMES = { fast: '极速', balanced: '均衡', immersive: '沉浸', original: '原始' };
export interface LeanScene {
  mode: PromptMode;
  combat: boolean;
  equipment: boolean;
  loot: boolean;
  quest: boolean;
  settlement: boolean;
  social: boolean;
  trade: boolean;
  uncertain: boolean;
}

export function classifyScene(mode: PromptMode, input: string, previous = '', inBattle = false): LeanScene {
  // 只排除完整的否定短语。后面的“改为修理装备”等独立意图仍参与判断。
  const action = input.replace(/(?:暂时|暂|先)?(?:不想|不打算|不用|不需要|不|没打算)(?:购买|买|卖|出售|换|更换|打造|锻造|查看)(?:任何|这件|新)?(?:装备|武器|防具|饰品|宝石)(?=[\s，,。！？、；;]|$)/g, '');
  const last = previous.replace(/<(state|edit|upstore|状态结算)>[\s\S]*?<\/\1>/gi, '');
  // 上一段可以延续交战状态，但路牌、任务栏等字眼不能替玩家发起新的任务或交易。
  const context = action + '\n' + last.slice(-550);
  const combat = inBattle || /战斗|交战|对战|对决|打斗|格斗|切磋|敌人|敌袭|迎敌|围攻|攻击|反击|偷袭|袭击|迎战|开打|动手|交手|杀|挥刀|拔刀|斩|捅|刺向|拔剑|挥剑|决斗|战场|搏斗|拳头|开枪|出拳|挥拳|扑向|砍|射击|闪避|躲避|格挡|防御|逃跑|逃离|追击|伤害|受伤|重伤|流血|中毒|濒死|死亡|疗伤|治疗|施法|使用能力|发动|施展|施放|动用|释放|技能|天赋|能力值|战力|六维|面板|属性|升级|加点|竞技场|突袭|陷阱|危机|危险|爆炸|boss\b|\b(?:hp|ep|mp)\b/i.test(context);
  const loot = /掉落|战利品|宝箱|开箱|搜刮|缴获|拾取|捡起|奖励|收获|抽奖|爆出/.test(context);
  const equipment = loot || /装备|武器|防具|饰品|法宝|宝石|打造|锻造|锻冶|合成|背包|仓库|物品|道具|穿戴|换装|附魔|强化|镶嵌|洗练|修理|维修|耐久|鉴定|药剂|盘点/.test(context);
  const quest = /任务|委托|悬赏|主线|支线|通关|副本|接取|通缉|讨伐|交付/.test(action);
  const trade = /商店|交易|买|售卖|出售|卖掉|兑换|拍卖|报价|价格|付钱|付款|消费|支付|还价|砍价|花费|转账/.test(action);
  const settlement = /结算|回归乐园|返回乐园|脱离世界|切换世界|进入任务世界|世界传送|世界结束/.test(action);
  const social = /聊|问|交谈|对话|回应|回答|答道|回复|说|交涉|打听|寒暄|打招呼|搭话|交流|安慰|点头|微笑|招手|拜访|道谢|告别|请教|告诉|商量|谈谈|邀请|约会|关系|好感|拥抱|牵手|亲吻|陪伴|讨论|解释|感谢|道歉|你好|早安|晚安/.test(action);
  const everyday = /散步|走向|走进|前往|出门|出发|路过|赶路|逛|看向|看看|查看|观察|环顾|打量|眺望|探索|调查|找找|阅读|翻阅|读书|吃饭|吃点|喝茶|喝水|用餐|休息|睡觉|入睡|睡醒|起床|坐下|等候|等待|欣赏|听听|倾听|风景|洗漱|换衣|洗澡|回房|日常|闲暇|放松/.test(action);
  // 未能判断意图时保留人物细节，仍对规则和世界书分配预算。
  const uncertain = !input.trim() || !(social || everyday || combat || equipment || loot || quest || trade || settlement);
  return { mode, combat, equipment, loot, quest, settlement, social, trade, uncertain };
}

/** 整体预算和档案精简分别判定。只有完整模式和结算绕过整体预算。 */
export function usesBudget(scene: LeanScene) {
  return scene.mode !== 'original' && !scene.settlement;
}

// 只对明确的日常行动折叠人物档案，避免复杂场景丢失技能、物品和人物关系。
export function canLean(scene: LeanScene): scene is LeanScene & { mode: Exclude<PromptMode, 'original'> } {
  return scene.mode !== 'original' && !scene.uncertain && !scene.settlement && !scene.combat
    && !scene.quest && !scene.loot && !scene.equipment && !scene.trade;
}

const shortRules: Record<string, string> = {
  配角独立人格反谄媚: '依据原作、档案与各自日程、原则、目标、利益和口吻演绎 NPC。陌生人关心自己的事，可以质疑、拒绝、谈条件或敌对。立场转变、交心、背叛、和解都需相称代价与时间，禁止因主角身份或实力而集体迎合。',
  对主角态度四轴渐进: '按档案分别演绎信任、尊重、情欲、沉沦四轴（0~100）。信任从戒备到托付，尊重从轻视到敬服。情欲随情境起落，不代表弃守原则。沉沦随越界累积，难以逆转。平常每回合只在相邻阶段小步变化，越高越慢。只在与本人直接相关的强事件下允许显著变化。门槛随性格、原则及关系推进速度而变，慢热时涨幅减半。',
  四阶前禁真实属性: '四阶觉醒前只有普通属性和点数，单项含加成不得超过本阶上限且不超过99。任何输出、奖励与承诺均不得出现真实属性或真实属性点，相关奖励折为普通属性。',
  五阶前禁深渊: '五阶前所有输出（含旁白、对话和隐藏指令）禁止出现“深渊”及衍生词，背景相关线索仅以无名黑暗、未知污染等暗示，明确晋升五阶后才解封。',
  土著不知契约者: '土著按本地身份看待人物，无身份则视为异乡人。只能基于本地线索怀疑，不知道契约者、乐园、系统、外来任务等秘密。主动揭示或有已建立的特殊洞察途径方可知情。契约者认出同类同样需要依据。',
  当地货币报酬: '土著交易、委托、赏金只用当地货币，按本地币名叙述。先写“当地货币名 = 名称”，再用“当地货币 += N”或“当地货币 -= N”记账。离世自动清零。乐园币、魂币限乐园设施、契约者往来及世界结算。',
  属性点真相: '属性点与真实属性点由前端独占，角色面板余额是唯一真相。已加点不重复，严禁自行发放、承诺、扣除或修改 attrPoints/realAttrPoints。仅【结算任务】配合世界结算可发放。',
  强化设施不叙述: '属性加点、技能升级和装备强化、洗练、镶嵌均由玩家在前端即时完成。禁止安排前往强化中心、代操作或重复扣费，已有成长按最新档案自然体现。',
  实力忠于设定不拔高: '按原著设定、既定表现与本世界上限确定阶位、等级与战力。人物不会随主角强弱缩放，实力差距如实体现，成长须有依据。',
  主角会死亡: '按实力和实际伤势结算，禁止剧情护甲、无故锁血或巧合救场。不可逆致命伤或 HP 归零即真正死亡，在<状态结算>如实结至 0，不能继续行动。仅有效保命机制或合理及时的外援可救，须交代依据。',
  击杀阶位上限: '击杀目标按进入时锁定的世界难度阶位封顶。强制环与必经目标不得超过该阶位，贪婪环 optional:true 至多高一阶。不得削弱原作强者，改换合适目标或非正面任务。',
  战斗技能与数值: '交战时按双方档案中真实技能、消耗、倍率、阶位、六维、装备与抗性裁定，回复须有来源，HP/EP 变化符合上限。数值按协议精确结算，正文不露公式、数值或血条。',
  属性战力量化表: '按世界锁定难度、职业和既有档案校准力敏体智魅，个体不超世界巅峰。幸运单列 0~20，前端独占，不计战力。',
};

// 极速档缩短出厂规则里的示例和解释，所有写入格式及必填字段照旧。
const quickRules: Record<string, string> = {
  主角状态输出: `每回合正文末尾追加隐藏块，按当前情境刷新三行。位置含已知坐标，外观含姿态、衣着、伤痕等即时状态。
<state>
character.B1.location = "当前具体地点"
character.B1.appearance = "此刻外观与动作"
character.B1.status = "状态名:Emoji(效果|激活条件|结束条件|来源)"
</state>
状态每项须有表情和四段，空段保留 |，多项用中文分号连接，无状态写“一切正常”。`,
  HP_EP结算输出: `每回合正文最末尾必须且仅追加一次隐藏块，使用尖括号，数字与面板一致。主角照抄“主角”行首，在场存活 NPC 逐个用准确姓名各写一行，无人则仅写主角。
<状态结算>
主角 当前HP：<当前值>/<上限> 当前EP：<当前值>/<上限>
<在场NPC准确名字> 当前HP：<当前值>/<上限> 当前EP：<当前值>/<上限>
</状态结算>
只用 HP/EP 原词，禁止别名。按真实上限计入本回合伤害、消耗和恢复，安全休整可自然恢复乃至回满，险境按实际结算，未变化者照抄面板。离场或死亡的 NPC 不列。`,
  编辑语言: `隐藏指令可用 <state>、<upstore> 或 <edit>，勿重复记账。主角档案更新用 <state> 的 character.B1.*。<edit> 每行一条，值加引号，目标用 #稳定id 或准确全名。
item.add {name:"铁剑",cat:"武器",grade:"蓝色"}（可加 owner:"C1"） / item.set 目标 {qty:2} / item.use 目标 x2 (原因) / item.del 目标 (原因) / item.equip 目标 / item.unequip 目标 / item.move 目标 ->C1（取回用 <-C1）
cur.add 乐园币 300 (原因) / cur.sub 灵魂钱币 50
skill.add B1 {name:"火球术",level:"Lv.1"} / skill.del B1 火球术。trait、title 同理，称号可 title.equip B1 称号名。
npc.set C1 {"12":"变化"} / npc.leave C3。fac 同理。territory 或 team 后接 .函数名 [ref] {…}，与 <upstore> 同名。货币与点数不可当物品，换装只装备新物品，禁止删除旧装备。`,
};

// 前缀只放稳定规则，避免角色血量、上轮总结等每轮变动的数据打断缓存。
// 用户预设次序与宏求值顺序保持原样，仅对前端追加的区块分组。
const dynamicTags = new Set(['剧情大总结', '在场NPC当前HPEP', '在场角色编号表', '其他契约者人口', '所属乐园']);
const contextualTags = new Set([
  '叙事人称', '对主角态度四轴渐进',
  '四阶前禁真实属性', '五阶前禁深渊', '土著不知契约者', '当地货币报酬',
  '击杀阶位上限', '装备生成总纲', '战斗技能与数值', '属性战力量化表',
]);

// 仅命中发布时核对过的无宏战斗块。ID 相同的自定义块、修改版、格式和字数要求一律保留。
const battleBlocks: Record<string, readonly number[]> = {
  combat_cot: [690855821, 3406212535, 736690621, 2382497276, 563401470],
  entry_1785244799162: [3643077224],
};
function stockBattleBlock(identifier: string, body: string) {
  if (!Object.hasOwn(battleBlocks, identifier)) return false;
  let hash = 2166136261;
  for (let i = 0; i < body.length; i++) hash = Math.imul(hash ^ body.charCodeAt(i), 16777619);
  return battleBlocks[identifier].includes(hash >>> 0);
}

/** 混合中英文的轻量近似值。不含消息封装、图片和服务商的内部开销。 */
export function estimatePromptTokens(s: string): number {
  let units = 0;
  for (const c of s) units += c.charCodeAt(0) < 128 ? 1 : 4;
  return Math.ceil(units / 4);
}
type Message = { role: string; content: string };
type Groups = Record<string, readonly Message[]>;

/** 每个请求独立计量，避免重跑宏、召回或世界书扫描。 */
export class NarrativeBudget {
  readonly active: boolean;
  readonly scene: LeanScene;
  private savings = new Map<string, number>();
  private labels = new Map<Message, string>();
  constructor(scene: LeanScene, private readonly focusedStory = false) {
    this.scene = scene;
    this.active = usesBudget(scene);
  }
  get target() {
    return this.active ? (this.scene.combat ? COMBAT_PROMPT_BUDGETS : PROMPT_BUDGETS)[this.scene.mode] : 0;
  }
  get bookLimit() {
    return this.active ? (this.scene.combat ? COMBAT_WORLD_BOOK_BUDGETS : WORLD_BOOK_BUDGETS)[this.scene.mode] : 0;
  }
  private bookInfo = '';
  noteBook(hits: number, kept: number, originalChars: number, selected: readonly string[]) {
    if (!this.active) return;
    const tokens = selected.reduce((n, s) => n + estimatePromptTokens(s), 0);
    this.record('世界书', originalChars - selected.reduce((n, s) => n + s.length, 0));
    this.bookInfo = `世界书命中 ${hits} 条，选用 ${kept} 条，含深度注入约 ${tokens} / ${this.bookLimit} Token`
      + (tokens > this.bookLimit ? '（保留必要条目后超出目标）' : '');
  }
  ruleGroup(tag: string) {
    if (!this.active) return 'fixed';
    return dynamicTags.has(tag) ? 'data' : contextualTags.has(tag) ? 'scene' : 'fixed';
  }
  get maxWorldScale() {
    if (!canLean(this.scene) || this.scene.mode === 'immersive') return undefined;
    return this.scene.mode === 'fast' ? 0.6 : 0.85;
  }
  record(label: string, chars: number) {
    if (chars > 0 && this.active) this.savings.set(label, (this.savings.get(label) ?? 0) + chars);
  }
  keepPreset(builtin: boolean, identifier: string, body: string) {
    if (!this.active || this.scene.combat || !builtin || this.scene.mode === 'immersive' || !stockBattleBlock(identifier, body)) return true;
    this.record('内置战斗预设', body.length);
    return false;
  }
  rule(tag: string, body: string, custom = false) {
    if (custom) return body;
    // Only built-in frontend rules. Do not switch budget modes, trim recall,
    // change preset blocks, or remove story/identity and continuity constraints.
    if (this.focusedStory && (tag === '战斗技能与数值' || tag === '属性战力量化表' ||
        tag === '击杀阶位上限' || tag === '属性点真相' || tag === '强化设施不叙述')) {
      const short = shortRules[tag];
      if (short && short.length < body.length) {
        this.record('前端规则', body.length - short.length);
        return short;
      }
    }
    if (!this.active) return body;
    // 生成总纲仍按原始输入触发。沉浸档只撤回已被场景识别排除的否定动作，交战、接续或复合行动保留全文。
    if (this.scene.mode === 'immersive') {
      if (tag !== '装备生成总纲' || !canLean(this.scene)) return body;
      this.record('前端规则', body.length);
      return '';
    }
    if (this.scene.mode === 'balanced' && this.scene.social && tag === '对主角态度四轴渐进') return body;
    if (this.scene.combat && (tag === '战斗技能与数值' || tag === '属性战力量化表')) return body;
    if (this.scene.quest && tag === '击杀阶位上限') return body;
    if ((this.scene.equipment || this.scene.trade || this.scene.loot) && tag === '装备生成总纲') return body;
    const rules = this.scene.mode === 'fast' && Object.hasOwn(quickRules, tag) ? quickRules : shortRules;
    const short = tag === '装备生成总纲' ? '' : Object.hasOwn(rules, tag) ? rules[tag] : body;
    this.record('前端规则', body.length - short.length);
    return short;
  }
  recall(lines: string[]) {
    if (!this.active) return lines;
    const unique = Array.from(new Set(lines));
    if (unique.length !== lines.length) this.record('重复记忆', lines.join('\n\n').length - unique.join('\n\n').length);
    return unique;
  }
  /** 仅移除旧历史中相邻且完整的玩家与正文对。任何其他注入、开场与近期消息均保留。 */
  fit(system: string, messages: Message[], recent: readonly Message[], groups: Groups) {
    for (const [label, items] of Object.entries({ ...groups, 历史原文: recent })) {
      for (const item of items) this.labels.set(item, label);
    }
    if (!this.active) return;
    const keep = this.scene.mode === 'fast' ? 3 : this.scene.mode === 'balanced' ? 5 : 10;
    if (recent.length <= keep + 1) return;
    const target = this.target;
    let size = estimatePromptTokens(system);
    for (const m of messages) size += estimatePromptTokens(m.content);
    if (size <= target) return;
    const positions = new Map(messages.map((m, i) => [m, i]));
    const skip = new Set<Message>();
    for (let i = 0; size > target && i + 1 < recent.length - keep; i++) {
      const a = recent[i], b = recent[i + 1];
      if (a.role !== 'user' || b.role !== 'assistant') continue;
      const start = positions.get(a);
      if (start == null || messages[start + 1] !== b) continue;
      skip.add(a);
      skip.add(b);
      size -= estimatePromptTokens(a.content) + estimatePromptTokens(b.content);
      this.record('较早的完整回合', a.content.length + b.content.length);
      i++;
    }
    if (skip.size) {
      let end = 0;
      for (const m of messages) if (!skip.has(m)) messages[end++] = m;
      messages.length = end;
    }
  }
  report(system: string, messages: readonly Message[]) {
    const s = this.scene;
    const reason = s.mode === 'original' ? '原始输入' : s.settlement ? '结算或换世界' : s.combat ? '战斗或能力'
      : s.quest ? '任务' : s.trade ? '交易' : s.loot ? '掉落' : s.equipment ? '装备或物品'
      : s.uncertain ? '场景不明' : s.social ? '日常交流' : '日常行动';
    const totals = new Map<string, number>();
    let chars = 0, tokens = 0;
    function add(label: string, body: string) {
      if (!body) return;
      chars += body.length;
      const n = estimatePromptTokens(body);
      tokens += n;
      totals.set(label, (totals.get(label) ?? 0) + n);
    }
    add('系统预设与规则', system);
    for (const m of messages) {
      add(this.labels.get(m) ?? (m.content.startsWith('<世界书信息>') ? '世界书与检索' : '其他设定与注入'), m.content);
    }
    const target = this.target;
    const saved = [...this.savings].map(([k, n]) => k + ' ' + n).join('、');
    return [
      MODE_NAMES[s.mode] + ' · ' + reason + (this.active ? ' · 软预算 ' + target : ' · 保留原始输入'),
      this.bookInfo,
      '输入 ' + chars + ' 字符，约 ' + tokens + ' Token（仅估算文本，实际用量以上游返回为准）',
      this.active && tokens > target ? '超过软预算，保留必要信息和近期原文。' : '',
      saved ? '可核对的精简量（字符）  ' + saved : '',
      ...[...totals].sort((a, b) => b[1] - a[1]).map(([k, n]) => k + '  ≈ ' + n + ' Token  ' + (100 * n / tokens).toFixed(1) + '%'),
    ].filter(Boolean).join('\n');
  }
}
