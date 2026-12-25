import { usePlayer, type PlayerAttrs, type PlayerProfile } from '../../store/playerStore';
import { useItems } from '../../store/itemStore';
import { useGame } from '../../store/gameStore';
import { useMisc } from '../../store/miscStore';
import { isLockedKey, lkPlayerAttr, lkPlayerField } from '../../store/lockStore';
import { attrCapForTier, realmFromLevel } from '../derivedStats';
import { ATTR_GROWTH_RE } from '../stateApply';
import { applyRepute, defaultRepute, DIM_LABEL, normVisibility, REPUTE_DIMS } from '../reputation';
import { isHomeWorld } from '../worldScope';
import { playerBioStrength } from '../playerVitals';
import { availablePP } from '../skillTree';
import { additions, check, diff, line, number, same, type Data } from './heroFields';

export const dimensions = { 力量: 'str', 敏捷: 'agi', 体质: 'con', 智力: 'int', 魅力: 'cha', 幸运: 'luck' } as const;
export const profileFields = {
  头衔: 'title', 职业: 'profession', 竞技场排名: 'arenaRank', 身份: 'identity', 烙印等级: 'brandLevel',
  契约者编号: 'contractorId', 所属乐园: 'homeParadise', 原职业: 'preParadiseJob',
  外貌基底: 'baseAppearance', 体型: 'bodyType', 性别: 'gender', 种族: 'race', 种族详情: 'raceDetail',
  性格: 'personality', 性格详情: 'personalityDetail', 背景: 'background', 生图提示词: 'imageTags',
} as const satisfies Record<string, keyof PlayerProfile>;

export function attrsView(attrs?: Partial<PlayerAttrs>) {
  return Object.fromEntries(Object.entries(dimensions).map(([k, field]) => [k, attrs?.[field] ?? 0]));
}
function profileView(p: PlayerProfile) {
  const wallet = useItems.getState().currency, stats = useGame.getState().player;
  const fields = Object.entries(profileFields);
  return {
    ...Object.fromEntries(fields.map(([k, field]) => [k, p[field] ?? ''])),
    生物强度: playerBioStrength(),
    _锁定: ['生物强度', ...fields.filter(([, field]) => isLockedKey(lkPlayerField(field)) ||
      ((field === 'baseAppearance' || field === 'contractorId') && !!p[field]?.trim())).map(([k]) => k)],
    _主角锁定: ['appearance', 'status'].filter(field => isLockedKey(lkPlayerField(field))).map(field => field === 'appearance' ? '外观' : '状态'),
    _属性点: p.attrPoints, _真实属性点: p.realAttrPoints, _技能点: wallet.技能点, _黄金技能点: wallet.黄金技能点,
    _潜能点: availablePP(undefined, { charId: 'B1', level: p.level, tier: p.tier }),
    _真实属性: attrsView(p.realAttrs), _已通关: [...(stats.cleared ?? [])],
    _生命名称: p.hpLabel ?? '', _法力名称: p.epLabel ?? '', _血条样式: p.barStyle ?? '',
    _生命系数: structuredClone(p.hpRatio ?? {}), _法力系数: structuredClone(p.epRatio ?? {}),
    _有立绘: !!p.avatar, _立绘标签: p.avatarTags ?? '', _立绘提示词: p.avatarPrompt ?? '',
    _立绘外观: p.avatarAppearance ?? '', _形象特征: structuredClone(p.imageDna ?? null),
  };
}
export function buildHero() {
  const p = usePlayer.getState().profile;
  const repute = p.repute ?? defaultRepute();
  const data = {
    主角档案: profileView(p),
    基础属性: { ...attrsView(p.attrs), _单项上限: attrCapForTier(p.tier, p.level),
      _锁定: Object.entries(dimensions).filter(([, field]) => isLockedKey(lkPlayerAttr(field))).map(([k]) => k) },
    世界声誉: { ...Object.fromEntries(REPUTE_DIMS.map(k => [DIM_LABEL[k], repute[k]])), 传播方式: '' },
    主角经历: (p.deedLog ?? []).map(d => ({ 时间: d.time, 地点: d.location, 描述: d.description, _加入时间: d.addedAt ?? 0 })),
    新增经历: [],
  };
  const rules = [
    '  主角档案:', '    type: object', '    check:',
    '      - 技能点、黄金技能点和潜能点为前端实付后的只读余额。技能树、洗点、技能升级和副职业进修已结算，禁止重复扣费、学习或返还。',
    '      - 开局先核对玩家创建的档案、正文和乐园提示。身份写契约者等身份，职业写已获得的职业，原职业写入园前的工作，三者不能混填。所属乐园、烙印等级、契约者编号逐项核对，编号保留前导零。未知留空，禁止自行选号或写待定。字段用 replace 补入 /主角档案/字段名。',
    '      - 外貌基底记稳定特征，动作、衣着、伤痕写 /主角/外观。生图提示词用与基底一致的英文外观标签。性格和种族用短名，性格详情写行为倾向，种族详情写已知特征和限制。背景若只有创角摘要，补写有依据的来历即可，原设定由系统保留。主角生物强度由前端按基础与有效六维计算资质和战力，只读，禁止提交。',
    '      - 后续只记变化和首次披露的缺项。开局已入库的属性、天赋和背包不可再发。长期状态写 /主角/状态，有期限的效果向 /新增限时状态/- 插入，重要个人转折向 /新增经历/- 插入，同一效果不重复计入状态与属性。',
    '      - 只写首次确认或确有变化的事实，不从单次行为推定永久特征。字段用单行文本，体型限人形、兽形、非人形。头衔是身份文字，称号佩戴在称号表处理。已确定的外貌基底、契约者编号、锁定及下划线字段只读。',
    '  基础属性:', '    type: object', '    check:',
    '      - 力量、敏捷、体质、智力、魅力、幸运为永久基础值。仅按本轮主角明确的永久成长或损失修改对应未锁定维度，非负整数，不能超过阶位上限。',
    '      - 装备、技能、天赋、形态、药效与团队加成不得写入基础属性。普通限时增益用 /新增限时状态/- 的属性加成填写六维增量（如体质 2），到期由前端还原。点数分配由玩家操作，绝不重复发点。',
    '  世界声誉:', '    type: object', '    check:',
    '      - 仅任务世界可变。官方评价、民间口碑、暗域地位、业界声望为 0 至 5 的整数。最多改三个维度，每次一档，须同时填写传播方式（目击、证据或传闻），无人知晓不变。',
    '  主角经历:', '    type: array', '    check:', '      - 历史经历只读。仅记下本轮重要的个人经历，不重复旧事。',
    '  新增经历:', '    type: array', '    check:', '      - 向 /新增经历/- 插入含时间、地点、描述的对象，描述必填。时间及地点省略时使用当前值。',
  ].join('\n');
  return { data, rules };
}

function growth(narrative: string, name: string, increase: boolean) {
  const player = usePlayer.getState().profile.name;
  return narrative.split(/[。！？”\n]/).some(line => {
    if (!(line.includes(name) || /六维|全属性|全部属性/.test(line))) return false;
    if (/暂时|临时|限时|加成|持续\s*\d+|预计|尚未|即将|下次|有望|可能|如果|并未|没有提升|未能/.test(line)) return false;
    if (/变身|形态|[%％]/.test(line) && !/永久/.test(line)) return false;
    if (/装备|穿戴|佩戴|天赋|技能|药效|宠物|队友|召唤物/.test(line) && !/永久|基础/.test(line)) return false;
    if (/敌人|队友|对方|宠物|召唤物/.test(line) && !line.includes('你') && !(player && line.includes(player))) return false;
    return increase ? ATTR_GROWTH_RE.test(line) || /永久.{0,8}[+＋]\s*\d/.test(line) :
      /下降|损失|降低|削减|丧失|减少|扣除|衰退|[-－]\s*\d/.test(line);
  });
}
export function planHero(before: Data, after: Data, narrative: string, level: number) {
  const p = usePlayer.getState().profile;
  const patch: Partial<PlayerProfile> = {};
  const changedFields: (keyof PlayerProfile)[] = [];
  for (const [k, value] of Object.entries(diff(before.主角档案, after.主角档案))) {
    check(Object.hasOwn(profileFields, k), '主角档案.' + k + '只读');
    const field = profileFields[k as keyof typeof profileFields];
    check(!isLockedKey(lkPlayerField(field)), k + '已锁定');
    if (field === 'baseAppearance' || field === 'contractorId') check(!p[field]?.trim(), k + '已经确定');
    const numbered = field === 'brandLevel' || field === 'contractorId' || field === 'arenaRank';
    const v = line(numbered && typeof value === 'number' ? String(number(value, k)) : value, k, true).trim();
    check(v.length <= 2048 && !/[\p{Cf}]|[A-Za-z_]\w*\s*\(|^(?:未知|待定|暂无|未设定|待补充|不详|[?？-]+)$/u.test(v), k + '不能写入指令或占位符');
    if (field === 'bodyType') check(['人形','兽形','非人形'].includes(v), '体型不合法');
    let text = v;
    if (field === 'background' && p.background.startsWith('【开局设定】')) {
      // 创角摘要中含年龄、难度等没有单独字段的数据，补全来历时不能把这部分抹掉。
      const original = p.background.split('【补充背景】')[0].trimEnd();
      const detail = v.startsWith(original) ? v.slice(original.length).replace(/^\s*(?:【补充背景】)?\s*/, '') : v;
      check(detail && !detail.includes('【开局设定】') && !detail.includes('【补充背景】'), '背景不可覆盖创角设定');
      text = original + '【补充背景】' + detail;
    }
    changedFields.push(field);
    Object.assign(patch, { [field]: text });
  }
  const attrs: Partial<PlayerAttrs> = {};
  const cap = attrCapForTier(level === p.level ? p.tier : realmFromLevel(level), level);
  for (const [k, value] of Object.entries(diff(before.基础属性, after.基础属性))) {
    check(Object.hasOwn(dimensions, k), '属性上限与锁定只读');
    const field = dimensions[k as keyof typeof dimensions];
    check(!isLockedKey(lkPlayerAttr(field)), k + '已锁定');
    const n = number(value, k, 0, cap);
    check(growth(narrative, k, n > p.attrs[field]), k + '缺少本轮永久变化依据');
    attrs[field] = n;
  }
  const { 传播方式, ...repute } = diff(before.世界声誉, after.世界声誉);
  if (Object.keys(repute).length) {
    const world = useMisc.getState().worldName;
    check(world && !isHomeWorld(world), '当前不在任务世界');
    const rep = p.repute ?? defaultRepute();
    const changes = REPUTE_DIMS.filter(k => Object.hasOwn(repute, DIM_LABEL[k])).map(dim => ({
      dim, delta: number(repute[DIM_LABEL[dim]], '声誉', 0, 5) - rep[dim],
    }));
    const visibility = normVisibility(line(传播方式, '声誉传播方式', true));
    const result = applyRepute(rep, changes, { visibility, collapse: /背叛|揭穿|通敌|叛国|恶行败露/.test(narrative) });
    check(changes.every(({dim, delta}) => result.next[dim] === rep[dim] + delta), '声誉调整超限或缺乏公开依据');
    patch.repute = result.next;
  }
  check(same(before.主角经历, after.主角经历), '历史经历只读');
  const descriptions = new Set((p.deedLog ?? []).map(d => d.description));
  const deeds = additions(after.新增经历, ['描述','时间','地点']).map(data => {
    const description = line(data.描述, '经历描述', true);
    check(!descriptions.has(description), '经历重复');
    descriptions.add(description);
    return { description, time: line(data.时间 ?? '', '经历时间'), location: line(data.地点 ?? '', '经历地点') };
  });
  return () => {
    const player = usePlayer.getState();
    for (const field of changedFields) {
      check(!isLockedKey(lkPlayerField(field)) && player.profile[field] === p[field], '档案已锁定或已改变');
    }
    if (Object.keys(patch).length) player.setProfile(patch);
    for (const [field, v] of Object.entries(attrs)) {
      const key = field as keyof PlayerAttrs;
      check(!isLockedKey(lkPlayerAttr(key)) && player.profile.attrs[key] === p.attrs[key], '属性已锁定或已改变');
      player.setAttr(key, v);
    }
    for (const d of deeds) player.appendPlayerDeed({ description: d.description,
      time: d.time || useMisc.getState().worldTime, location: d.location || player.profile.location });
  };
}
