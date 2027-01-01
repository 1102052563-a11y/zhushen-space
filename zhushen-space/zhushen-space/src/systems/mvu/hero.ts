import { acquiredRoam, acquiredMiefa, activeMiefaTree, acquiredMolian, activeMolianTree, useSkillTree } from '../../store/skillTreeStore';
import { usePlayer, type PlayerAttrs, type PlayerProfile } from '../../store/playerStore';
import { useItems } from '../../store/itemStore';
import { useGame } from '../../store/gameStore';
import { useMisc } from '../../store/miscStore';
import { useResource } from '../../store/resourceStore';
import { onlinePowerBlocked } from '../powerSystem';
import { isRelaxedMvu } from './relaxed';
import { isLockedKey, lkPlayerAttr, lkPlayerField } from '../../store/lockStore';
import { attrCapForTier, realmFromLevel } from '../derivedStats';
import { deedKey, importantDeeds, isImportantDeed } from './heroDeeds';
import { playerBioStrength } from '../playerVitals';
import { availablePP } from '../skillTree';
import { additions, check, creationBackgroundParts, diff, line, number, same, type Data } from './heroFields';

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
    _主角锁定: Object.entries({ appearance: '外观', status: '状态', location: '地点' })
      .filter(([field]) => isLockedKey(lkPlayerField(field))).map(([, label]) => label),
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
  const data = {
    主角档案: profileView(p),
    基础属性: { ...attrsView(p.attrs), _单项上限: attrCapForTier(p.tier, p.level),
      _锁定: Object.entries(dimensions).filter(([, field]) => isLockedKey(lkPlayerAttr(field))).map(([k]) => k) },
    主角经历: importantDeeds(p.deedLog ?? []).map(d => ({ 时间: d.time, 地点: d.location, 描述: d.description, _加入时间: d.addedAt ?? 0 })),
    新增经历: [],
  };
  const rules = [
    '  主角档案:', '    type: object', '    check:',
    ...(acquiredMiefa() || (activeMiefaTree() && useSkillTree.getState().progress.B1?.miefa?.trial) ? ['      - 灭法试炼、青钢影、魔灵、分支、唤醒之碑、先代师承和本源仅由传承页及战斗结算。试炼通过只代表取得交付资格，禁止重复授予、扣除材料或手动转职。'] : []),
    ...(acquiredMiefa()?.route==='daomo' ? ['      - 刀魔化、临界收势与撤离只采信本人实战。第三声钟按原对象交接，不能代替玩家越线、授予清醒或在主线写入告别终章。'] : []),
    ...(acquiredRoam() ? ['      - 漫游猎人的预判须有实际事件，确证和锚不跨战。因果武器仅临时成形。手记、师承、样本和三方交阵按面板回执叙述，禁止代选、授技、发货或重复结算。'] : []),
    ...(acquiredMolian() || (activeMolianTree() && useSkillTree.getState().progress.B1?.molian?.trial) ? ['      - 魔镰试炼仅提供交付资格。攀行录、意志黑焰、师承、练习镰、罪目认可、化身代价和本源由传承页和实际战斗结算。不可代选主修、转职、重复授技、发放装备、扣晶魄或把临时封印写成根除。'] : []),
    '      - 技能点、黄金技能点和潜能点为前端实付后的只读余额。技能树、洗点和技能升级已结算，禁止重复扣费、学习或返还。',
    '      - 开局先核对玩家创建的档案、正文和乐园提示。身份写契约者等身份，职业写已获得的职业，原职业写入园前的工作，三者不能混填。所属乐园、烙印等级、契约者编号逐项核对，编号保留前导零。开局未指定编号由乐园当场分配，确定后不得改号。字段用 replace 补入 /主角档案/字段名。',
    '      - 任务世界的临时岗位和伪装随任务记录，不覆盖契约者身份、长期职业或原职业。只有正式获得职业或转职时才变更职业。',
    '      - 外貌基底记稳定特征，动作、衣着、伤痕写 /主角/外观。生图提示词用与基底一致的英文外观标签。性格和种族用短名，性格详情写行为倾向，种族详情写已知特征和限制。背景若只有创角摘要，补写有依据的来历即可，原设定由系统保留。主角生物强度由前端按基础与有效六维计算资质和战力，只读，禁止提交。',
    '      - 后续只记变化和首次披露的缺项。开局已入库的属性、天赋和背包不可再发。长期状态写 /主角/状态，有期限的效果向 /限时状态/- 插入，重要个人转折向 /经历/- 插入，同一效果不重复计入状态与属性。',
    '      - 只写首次确认或确有变化的事实，不从单次行为推定永久特征。字段用单行文本，体型限人形、兽形、非人形。头衔是身份文字，称号佩戴在称号表处理。已确定的外貌基底、契约者编号、锁定及下划线字段只读。',
    '  基础属性:', '    type: object', '    check:',
    '      - 力量、敏捷、体质、智力、魅力、幸运为永久基础值。仅按本轮主角明确的永久成长或损失修改对应未锁定维度，非负整数，不能超过阶位上限。',
    '      - 装备、技能、天赋、形态、药效与团队加成不得写入基础属性。普通限时增益用 /限时状态/- 的属性加成填写六维增量（如体质 2），到期由前端还原。点数分配由玩家操作，绝不重复发点。',
    '  经历:', '    type: array', '    check:',
    '      - 历史只读，最多显示最近三条重要经历。每轮最多记录一条已发生的重大转折，如主线完成、觉醒、结盟、生死抉择或真相揭露。日常行动、普通战斗和重复经过省略。',
    '      - 向 /经历/- 插入含时间、地点、描述的对象，描述必填。其他确有长期影响的转折可在描述开头标注【重要】。时间及地点省略时使用当前值。',
  ].join('\n');
  return { data, rules };
}

// 只有当正文明确给主角安排了同一项临时工作时才忽略误填。保留其他字段，不能把工作转写成契约者身份。
function temporaryAssignment(value: string, narrative: string, name: string) {
  const clean = (s: string) => s.replace(/[\s*「」『』“”【】]/g, '').replace(/的(?=临时)/g, '');
  const job = clean(value);
  if (job.length < 2 || job.length > 80) return false;
  const subjects = ['你', '主角', clean(name || '')].filter(Boolean);
  const clauses = narrative.split(/[。！？；\n]/).map(clean);
  // 同一楼从临时工作转为正式职业时，以明确的职业授予为准。
  if (clauses.some(c => c.includes(job) && /正式转职|(?:获得|解锁)(?:了)?(?:永久|正式)?职业/.test(c))) return false;
  return clauses.some(clause => {
    if (!/临时|暂代|假扮|伪装/.test(clause)) return false;
    const at = clause.indexOf(job);
    if (at < 0) return false;
    const lead = clause.slice(0, at);
    const tail = clause.slice(at + job.length);
    if (tail && !/^[，,、：:（(]/.test(tail)) return false;
    if (/(?:本世界|任务世界|你|主角)临时身份[：:为是]$/.test(lead)) return true;
    if (/临时/.test(job) && lead.endsWith('作为') && /^[，,]你/.test(tail)) return true;
    const action = /(?:将|被安排)?(?:作为|担任|临时担任|暂代|假扮成?|伪装成)$/.exec(lead);
    if (!action || !/临时|暂代|假扮|伪装/.test(action[0] + job)) return false;
    return subjects.some(s => lead.slice(0, action.index).endsWith(s));
  });
}

// 兼容旧档误填的临时岗位。仅在同一段明确注销该标识且职业栏实际恢复未转职时允许清空。
function revokedTemporaryJob(job: string, narrative: string) {
  if (!job?.includes('临时') || /正式|永久/.test(job)) return false;
  const at = narrative.indexOf(job);
  if (at < 0 || !/职业一?栏[^。！？]{0,60}$/.test(narrative.slice(Math.max(0, at - 64), at))) return false;
  const after = narrative.slice(at + job.length, at + job.length + 240);
  const revoked = /注销(?:了)?(?:该|这一|这项)?(?:衍生)?临时(?:雇工)?(?:身份|岗位|职务|标识)/.exec(after);
  if (!revoked || /未|没|不|拒绝|取消|打算|准备|如果|若|尚待/.test(after.slice(0, revoked.index).split(/[。！？；，]/).at(-1)!)) return false;
  return /^.{0,50}职业一?栏(?:已)?(?:恢复|回到)(?:成|为|到)?未转职的?空白/s.test(after.slice(revoked.index + revoked[0].length));
}

// 只拦截明确把临时效果当成永久属性的写入，允许同轮独立的永久成长和普通叙述。
export function checkPermanentStat(narrative: string, field: string) {
  if (isRelaxedMvu()) return;
  const power = useResource.getState().power;
  const active = power?.enabled && !onlinePowerBlocked() && power.forms.find(f => f.id === power.activeId)?.name;
  const sentences = narrative.split(/[。！？；\n]/u);
  const changes = sentences.filter(s => s.includes(field) && /提升|降低|减少|增加|[+＋-]\s*\d/.test(s));
  if (changes.length && changes.every(s => !/永久|永久性|基础值/.test(s) &&
    (/临时|暂时|持续\s*\d+\s*(?:回合|分钟|小时)/.test(s) ||
      active && s.includes(active) && /变身|形态/.test(s)))) {
    check(false, field + '属于临时加成，不写入永久属性');
  }
}

// 创角摘要含年龄、难度等没有单独字段的数据，首轮填写来历时要保留。
export function mergeCreationBackground(previous: string, value: string) {
  const { summary, detail } = creationBackgroundParts(previous, value);
  if (!summary) return value;
  check(detail && !detail.includes('【开局设定】') && !detail.includes('【补充背景】'), '背景不可覆盖创角设定');
  return summary + '【补充背景】' + detail;
}

export function planHero(before: Data, after: Data, narrative: string, level: number) {
  const relaxed = isRelaxedMvu();
  const p = usePlayer.getState().profile;
  const patch: Partial<PlayerProfile> = {};
  const changedFields: (keyof PlayerProfile)[] = [];
  for (const [k, value] of Object.entries(diff(before.主角档案, after.主角档案))) {
    check(Object.hasOwn(profileFields, k), '主角档案.' + k + '只读');
    const field = profileFields[k as keyof typeof profileFields];
    check(!isLockedKey(lkPlayerField(field)), k + '已锁定');
    if (field === 'baseAppearance' || field === 'contractorId') check(!p[field]?.trim(), k + '已经确定');
    const numbered = field === 'brandLevel' || field === 'contractorId' || field === 'arenaRank';
    const clearJob = field === 'profession' && value === '' && (relaxed || revokedTemporaryJob(p.profession, narrative));
    const v = line(numbered && typeof value === 'number' ? String(number(value, k)) : value, k, !clearJob).trim();
    check(v.length <= 2048 && !/[\p{Cf}]|[A-Za-z_]\w*\s*\(|^(?:未知|待定|暂无|未设定|待补充|不详|[?？-]+)$/u.test(v), k + '不能写入指令或占位符');
    if (!relaxed && (field === 'profession' || (field === 'identity' && p.identity?.includes('契约者'))) &&
        temporaryAssignment(v, narrative, p.name)) continue;
    if (field === 'bodyType') check(['人形','兽形','非人形'].includes(v), '体型不合法');
    const text = field === 'background' ? mergeCreationBackground(p.background, v) : v;
    changedFields.push(field);
    Object.assign(patch, { [field]: text });
  }
  const attrs: Partial<PlayerAttrs> = {};
  const cap = attrCapForTier(level === p.level ? p.tier : realmFromLevel(level), level);
  for (const [k, value] of Object.entries(diff(before.基础属性, after.基础属性))) {
    check(Object.hasOwn(dimensions, k), '属性上限与锁定只读');
    const field = dimensions[k as keyof typeof dimensions];
    check(!isLockedKey(lkPlayerAttr(field)), k + '已锁定');
    checkPermanentStat(narrative, k);
    if (!relaxed && !narrative.includes(k) && /(?:力量|敏捷|体质|智力|魅力|幸运)永久(?:提升|降低|增加|减少)/.test(narrative) &&
      !/全属性|六维|所有基础属性/.test(narrative)) check(false, '永久成长与提交的属性维度不一致');
    attrs[field] = number(value, '主角 · ' + k, 0, cap);
  }
  check(same(before.主角经历, after.主角经历), '历史经历只读');
  const deeds = additions(after.新增经历, ['描述','时间','地点']).map(data => {
    const description = line(data.描述, '经历描述', true).trim();
    return { description, time: line(data.时间 ?? '', '经历时间'), location: line(data.地点 ?? '', '经历地点') };
  });
  // 角色面板保留明确追加的经历，提示词仍只展示最近三条重要经历。
  const seen = new Set((p.deedLog ?? []).flatMap(old => typeof old?.description === 'string' ? [deedKey(old.description)] : []));
  const additionsToLog: typeof deeds = [];
  for (const deed of deeds) {
    const key = deedKey(deed.description);
    if (seen.has(key) || !relaxed && !isImportantDeed(deed.description)) continue;
    additionsToLog.push(deed);
    if (!relaxed) break;
    seen.add(key);
  }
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
    for (const deed of additionsToLog) player.appendPlayerDeed({ description: deed.description,
      time: deed.time || useMisc.getState().worldTime, location: deed.location || player.profile.location });
  };
}
