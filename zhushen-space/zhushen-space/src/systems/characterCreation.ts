/** 写入开局档案的数据。自定义选项在这里已经解析成实际名称。 */
export interface CreationData {
  difficulty: string;
  points: number;
  paradise: string;
  name: string;
  gender: string;       // 性别（解析后：男/女/自定义文本）——生图据此强制 1boy/1girl
  race: string;         // 种族（解析后）
  raceDetail: string;   // 种族详情（自由文本）
  age: string;
  personality: string;
  personalityDetail: string;   // 性格详细描述（自由文本，写入档案 + 注入开场白/AI 上下文）
  prevProfession: string;
  appearance: string;   // 基底外观（不可变，生图始终包含）
  attrs: { str: number; agi: number; con: number; int: number; cha: number; luck: number };
  talentName: string;
  talentEffect: string;
  talentRarity?: string;     // 天赋评级 D~SSS（固定格式）
  talentCategory?: string;   // 天赋类型（属性类/特殊异能类/能量类/技巧类）
  talentLevel?: string;      // 天赋等级（成长档，如 觉醒·Lv.1 / 一阶）
  talentSource?: string;     // 来源/觉醒方式
  talentAttrBonus?: string;  // 属性加成（如 力量+10、智力+15%）
  talentDesc?: string;       // 简描（flavor/点评）
  contractId: string;
  startItemsPrompt?: string;   // 开局携带物品·生成提示词
  startItems?: any[];          // 已生成的携带物品（确认开局入库）
  companionsPrompt?: string;   // 开局随行人物·生成提示词
  companions?: any[];          // 已生成的随行随从（确认开局在场入队）
  canonRoute?: boolean;        // 🛤 原著路线：按原著顺序进入苏晓走过的世界（勾选即激活该系统）
}

/** 表单保留原始输入和自定义选项，预算从难度计算，不作为可编辑字段。 */
export type CreationDraft = Required<Omit<CreationData, 'points'>> & {
  paradiseCustom: string;
  genderCustom: string;
  raceCustom: string;
};

/** 早期模板只要求下列字段，其余字段在读入草稿时补齐。 */
export type CreationTemplateData = Partial<CreationDraft> & Pick<CreationDraft,
  'difficulty' | 'paradise' | 'paradiseCustom' | 'name' | 'age' | 'personality' | 'prevProfession' |
  'attrs' | 'talentName' | 'talentEffect' | 'contractId'
>;

export const DIFFICULTIES: { key: string; points: number; desc: string }[] = [
  { key: '简单',     points: 50, desc: '50 属性点 · 天赋异禀的强者起点' },
  { key: '普通',     points: 40, desc: '40 属性点 · 标准轮回者' },
  { key: '困难',     points: 30, desc: '30 属性点 · 平凡却坚韧' },
  { key: '绝望',     points: 20, desc: '20 属性点 · 先天不足，步步惊心' },
  { key: '无用之人', points: 10, desc: '10 属性点 · 几乎一无所长的废柴开局' },
];

export const PARADISES = ['轮回乐园', '死亡乐园', '圣域乐园', '天启乐园', '圣光乐园', '曙光乐园', '守望乐园', '自定义'];
export const GENDERS = ['男', '女', '其他'];
export const RACES = ['人类', '精灵', '兽人', '妖族', '龙族', '不死族', '机械体', '神祇', '自定义'];
export const TALENT_RARITIES = ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS', '负面'];   // 天赋评级（与正文固定格式一致）
export const TALENT_CATEGORIES = ['属性类', '特殊异能类', '能量类', '技巧类'];   // 天赋类型（不可重复类型约束）

export const ATTRS: { key: keyof CreationData['attrs']; label: string }[] = [
  { key: 'str', label: '力量' }, { key: 'agi', label: '敏捷' }, { key: 'con', label: '体质' },
  { key: 'int', label: '智力' }, { key: 'cha', label: '魅力' }, { key: 'luck', label: '幸运' },
];
export const ATTR_MAX = 10;

function difficultyOf(value: unknown) {
  const key = typeof value === 'string' ? value.trim() : '';
  return DIFFICULTIES.find(d => d.key === key) ?? DIFFICULTIES[1]; // 旧模板未指定或难度失效时用普通
}

function text(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  // 部分导入模板的年龄、ID 或天赋等级是数字。
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : fallback;
}

function clampAttr(value: number) {
  return Math.max(0, Math.min(ATTR_MAX, Math.trunc(value)));
}

export function createDraft(template?: CreationTemplateData): CreationDraft {
  // 只读取六个合法键。逐项校正异常值，超出总预算的合法点数留给玩家调整。
  const attrs = { str: 0, agi: 0, con: 0, int: 0, cha: 0, luck: 0 };
  for (const { key } of ATTRS) {
    const raw = template?.attrs?.[key];
    const value = typeof raw === 'string' ? Number(raw) : raw;
    if (typeof value === 'number' && Number.isFinite(value)) attrs[key] = clampAttr(value);
  }
  return {
    difficulty: difficultyOf(template?.difficulty).key,
    paradise: text(template?.paradise) || '轮回乐园',
    paradiseCustom: text(template?.paradiseCustom),
    name: text(template?.name),
    gender: text(template?.gender) || '男',
    genderCustom: text(template?.genderCustom),
    race: text(template?.race) || '人类',
    raceCustom: text(template?.raceCustom),
    raceDetail: text(template?.raceDetail),
    age: text(template?.age),
    personality: text(template?.personality),
    personalityDetail: text(template?.personalityDetail),
    prevProfession: text(template?.prevProfession),
    appearance: text(template?.appearance),
    attrs,
    talentName: text(template?.talentName),
    talentEffect: text(template?.talentEffect),
    talentRarity: text(template?.talentRarity, 'C'),
    talentCategory: text(template?.talentCategory, '特殊异能类'),
    talentLevel: text(template?.talentLevel),
    talentSource: text(template?.talentSource, '开局自带'),
    talentAttrBonus: text(template?.talentAttrBonus),
    talentDesc: text(template?.talentDesc),
    contractId: text(template?.contractId),
    startItemsPrompt: text(template?.startItemsPrompt),
    startItems: Array.isArray(template?.startItems) ? structuredClone(template.startItems) : [],
    companionsPrompt: text(template?.companionsPrompt),
    companions: Array.isArray(template?.companions) ? structuredClone(template.companions) : [],
    canonRoute: !!template?.canonRoute,
  };
}

export function creationBudget(draft: CreationDraft) {
  const total = difficultyOf(draft.difficulty).points;
  const used = ATTRS.reduce((sum, { key }) => sum + draft.attrs[key], 0);
  return { total, used, remaining: total - used };
}

export function nextCreationAttr(current: number, requested: number, remaining: number) {
  if (!Number.isFinite(requested)) return current;
  const next = clampAttr(requested);
  const delta = next - current;
  // 切换难度后可能超额，仍允许逐点减到新预算以内。
  return delta > 0 && delta > remaining ? current : next;
}

export function setCreationAttr(draft: CreationDraft, key: keyof CreationDraft['attrs'], requested: number): CreationDraft {
  const current = draft.attrs[key];
  const next = nextCreationAttr(current, requested, creationBudget(draft).remaining);
  return next === current ? draft : { ...draft, attrs: { ...draft.attrs, [key]: next } };
}

export function resolveCreation(draft: CreationDraft): CreationData {
  const difficulty = difficultyOf(draft.difficulty);
  return {
    difficulty: difficulty.key,
    points: difficulty.points,
    paradise: draft.paradise === '自定义' ? draft.paradiseCustom.trim() || '自定义乐园' : draft.paradise,
    name: draft.name.trim() || '无名者',
    gender: draft.gender === '其他' ? draft.genderCustom.trim() || '其他' : draft.gender,
    race: draft.race === '自定义' ? draft.raceCustom.trim() || '自定义种族' : draft.race,
    raceDetail: draft.raceDetail.trim(),
    age: draft.age.trim(),
    personality: draft.personality.trim(),
    personalityDetail: draft.personalityDetail.trim(),
    prevProfession: draft.prevProfession.trim(),
    appearance: draft.appearance.trim(),
    attrs: { ...draft.attrs },
    talentName: draft.talentName.trim(),
    talentEffect: draft.talentEffect.trim(),
    talentRarity: draft.talentRarity.trim(),
    talentCategory: draft.talentCategory.trim(),
    talentLevel: draft.talentLevel.trim(),
    talentSource: draft.talentSource.trim(),
    talentAttrBonus: draft.talentAttrBonus.trim(),
    talentDesc: draft.talentDesc.trim(),
    contractId: draft.contractId.trim(),
    startItemsPrompt: draft.startItemsPrompt.trim(),
    startItems: draft.startItems,
    companionsPrompt: draft.companionsPrompt.trim(),
    companions: draft.companions,
    canonRoute: draft.canonRoute,
  };
}
export function startingQuantity(value: unknown): number {
  if (typeof value !== 'string' && typeof value !== 'number') return 1;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 1;
}

export function displayAge(age?: string) {
  const value = age?.trim() || '未知';
  return /^[0-9０-９]+(?:[.．]\d+)?(?:\s*岁)?$/.test(value) ? value.replace(/\s*岁$/, '') + '岁' : value;
}
