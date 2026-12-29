import type { profileFields } from './hero';
import { beforeFields } from './fieldView';

// 单独补档只允许空白文本。普通结算也可识别这些被精简视图省略的现有栏位。
export const npcProfileFillFields: readonly string[] = [
  '性别', '形态', '性格', '对主角称呼', '背景', '外观', '常驻外貌', '当前动机', '短期目标',
  '长期目标', '外貌详情', '头衔', '职业', '年龄', '自述', '范例台词', '原则底线',
];

// 从本轮行动前的快照提取缺项。重 Roll 复用这份快照，不能读取已经结算的角色。
type Row = Record<string, unknown>;
// 与可写档案一一对应。头衔、排名只在明确授予时记录，不当作必缺资料。
export const heroFields = {
  身份: true, 职业: true, 原职业: true, 所属乐园: true, 契约者编号: true, 烙印等级: true,
  性别: true, 种族: true, 外貌基底: true, 体型: true, 性格: true, 背景: true,
  种族详情: true, 性格详情: true, 生图提示词: true, 头衔: false, 竞技场排名: false,
} as const satisfies Record<keyof typeof profileFields, boolean>;
const requiredHeroFields = Object.entries(heroFields).filter(([, required]) => required).map(([key]) => key);
const common = ['阶位', '生物强度', '形态', '外观', '常驻外貌', '外貌详情', '性格', '当前动机', '短期目标', '背景', '生图标签'];
const npcFields = ['职业', '性别', '年龄', ...common, '对主角称呼', '长期目标'];
const anchors = ['自述', '范例台词', '原则底线'];
const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);

const creationSummary = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('【开局设定】') && !value.includes('【补充背景】');

function missingFields(row: Row, keys: string[], locks = row._锁定) {
  const locked = Array.isArray(locks) ? locks : [];
  return keys.filter(key => {
    const value = row[key];
    return typeof value === 'string' && !value.trim() && !locked.includes(key);
  });
}

export function heroReviewGaps(data: Row) {
  const main = isRow(data.主角档案) ? data.主角档案 : {};
  const missing = missingFields(main, requiredHeroFields);
  const actor = isRow(data.主角) ? missingFields(data.主角, ['外观', '状态'], main._主角锁定) : [];
  const summary = creationSummary(main.背景) && !(Array.isArray(main._锁定) && main._锁定.includes('背景'));
  return { missing, actor, summary };
}

/** 仅列字段名与可信路径，避免把姓名、台词等自由文本再拼成指令。只限制提示长度，不截断变量表。 */
export function profileReview(view: Row, lightIds?: ReadonlySet<string>): string {
  const data = beforeFields(view);
  const { missing: gaps, actor, summary } = heroReviewGaps(data);
  const turn = isRow(data.杂项) ? data.杂项._累计回合 : undefined;
  // 旧档未转职时空栏是合法状态。不能让背包中的行业牌照或原世界岗位触发自动补职。
  const missing = typeof turn === 'number' && turn > 1 ? gaps.filter(key => key !== '职业') : gaps;
  let list = missing.length ? '/主角档案 缺' + missing.join('、') : '';
  const append = (entry: string) => { list += (list ? '。' : '') + entry; };
  for (const key of actor) append('/主角/' + key + ' 未填');
  if (missing.length || actor.length) append('主角空栏已有键，首次填写也用 replace，不用 insert');
  const opening = (turn === 0 || turn === 1) && isRow(data.主角档案);
  if (opening) append('开局沿用创角资料和随行者编号，逐项核对，勿重发物品、天赋或属性');
  if (missing.includes('职业')) append('职业仅写当前已获得的职业');
  if (missing.includes('原职业')) append('原职业只写入园前的工作');
  if (summary) append('/主角档案/背景 仅补确知的出身经历，系统保留创角摘要');
  else if (missing.includes('背景')) append('背景写已知出身和经历');
  if (list) append((opening ? '无依据不填' : '后续仅补缺和确有变化的字段') + '，锁定不改，禁止编造');
  groups: for (const group of ['在场NPC', '宠物']) {
    const roster = data[group];
    if (!isRow(roster)) continue;
    // buildCast 已将点名人物排在前面。离场待召回的人物不参与当场补档。
    for (const [id, row] of Object.entries(roster)) {
      if (!/^[CG]\d{1,12}$/.test(id) || !isRow(row) || row.在场 !== true) continue;
      if (group === '在场NPC' && lightIds?.has(id)) continue;
      const keys = group === '宠物' ? common : [...npcFields];
      if (group === '在场NPC' && typeof row.背景 === 'string' && row.背景.trim()) {
        keys.push(...anchors);
        if (row._已有小传 === false && anchors.every(key => typeof row[key] === 'string' && row[key].trim())) keys.push('新增小传');
      }
      const locked = Array.isArray(row._锁定) ? row._锁定 : [];
      const extra = row.附加信息;
      const positions = !isRow(extra) || locked.includes('附加信息') ? [] :
        ['位置', '种族', '所属势力'].filter(key => extra[key] === '' && !locked.includes('附加信息/' + key));
      const blanks = missingFields(row, keys);
      const missing = [blanks.map(k => k === '新增小传' ? '小传' : k).join('、'), ...positions.map(key => '附加信息/' + key)].filter(Boolean).join('、');
      const initialized = Array.isArray(row._已初始化空栏) ? row._已初始化空栏 : [];
      const tables = ['技能', '天赋', '背包'].filter(key => !initialized.includes(key) &&
        isRow(row[key]) && !Object.keys(row[key]).length && !locked.includes(key) &&
        !locked.includes(key === '背包' ? '新增物品' : '新增' + key) && !(key === '背包' && row._已发初始装备));
      if (!missing && !tables.length) continue;
      const entry = '/' + (group === '在场NPC' ? 'NPC' : group) + '/' + id + (missing ? ' 缺' + missing : '') +
        (tables.length ? ' 尚无' + tables.map(k => k === '背包' ? '物品' : k).join('、') : '');
      if (list.length + entry.length > 430) {
        append('其余在场人物与宠物按变量表逐一核对');
        break groups;
      }
      append(entry);
      // 精简视图省略空字符串，显式给出可写路径，避免模型只更新动机和记忆，漏掉已有的空栏。
      if (group === '在场NPC' && blanks.includes('性格') && list.length < 350) {
        append('若本轮直接互动体现稳定行事特点，单独 replace /NPC/' + id + '/性格，用简短词语概括，勿以一时情绪代替');
      }
    }
  }
  return list ? '行动前档案缺项，优先核对本轮互动者。' + list + '。只补本轮已知项，文字逐项 replace，技能、天赋、物品分别在本人路径下用 insert 追加，例如 /NPC/C1/技能/- 或 /宠物/G1/物品/-。未知留空。' : '';
}
