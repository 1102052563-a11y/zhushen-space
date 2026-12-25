import { quantifyTalent, refreshTalent } from './abilityNumbers';
import { abilityBasis } from './loadoutNumbers';
import { loadoutDetailRules } from './loadoutDetails';
import { useCharacters, type Trait, type Title } from '../../store/characterStore';
import { usePlayer, type Achievement } from '../../store/playerStore';
import { isLockedKey, lkCharTrait } from '../../store/lockStore';
import { additions, check, edits, keyed, line, record, same, type Data } from './heroFields';

const talents = {
  品级: 'rarity', 类型: 'category', 等级: 'level', 效果: 'effect', 描述: 'desc', 来源: 'source', 属性加成: 'attrBonus', 备注: 'note',
} as const;
const titles = {
  获得时间: 'obtainedTime', 品级: 'rarity', 来源: 'source', 效果: 'effect', 额外效果: 'bonusEffect', 描述: 'desc', 已佩戴: 'equipped',
} as const;
const achievements = {
  描述: 'desc', 分类: 'category', 类型: 'type', 品级: 'rarity', 隐藏: 'hidden', 解锁条件: 'condition', 解锁时间: 'unlockTime',
} as const;
const grades = ['D','C','B','A','S','SS','SSS'];
type Kind = '天赋' | '称号' | '成就';
const fields = { 天赋: talents, 称号: titles, 成就: achievements };
const normalized = (v: string) => v.replace(/[\s·•・\-—_,，.。、|｜()（）【】\[\]:：]/g, '').toLowerCase();
const locked = (name: string, field: string) => isLockedKey(lkCharTrait('B1', name, field));

export function talentNumeric(value: unknown, old?: Trait['numeric']): NonNullable<Trait['numeric']> {
  const input = record(value);
  const next: NonNullable<Trait['numeric']> = { ...old, kind: 'talent' };
  for (const [k, v] of Object.entries(input)) {
    if (k === 'kind') check(v === 'talent', '天赋数值类型不符');
    else if (k === 'rarity' || k === 'profile' || k === 'intensity') next[k] = line(v, '天赋数值.' + k);
    else check(old && Object.hasOwn(old, k) && same(v, old[k]), '天赋额外配置只读');
  }
  return next;
}

function view(kind: Kind, item: Trait | Title | Achievement): Data {
  const row: Data = { 名称: item.name };
  for (const [k, f] of Object.entries(fields[kind])) row[k] = Reflect.get(item, f) ?? (['已佩戴','隐藏'].includes(k) ? false : '');
  if (kind === '天赋') {
    row._数值 = structuredClone((item as Trait).numeric ?? null);
    const n = (item as Trait).numeric;
    row.数值 = { kind: 'talent', rarity: n?.rarity ?? '', profile: n?.profile ?? '', intensity: n?.intensity ?? '' };
    row._锁定 = Object.entries(talents).filter(([, f]) => locked(item.name, f)).map(([k]) => k);
    if (locked(item.name, 'numeric')) (row._锁定 as string[]).push('数值');
  }
  return { ...row, _加入时间: item.addedAt, 移除: false };
}
function current() {
  const c = useCharacters.getState().characters.B1;
  return {
    天赋: keyed(c?.traits ?? [], t => t.name, t => view('天赋', t)),
    称号: keyed(c?.titles ?? [], t => t.name, t => view('称号', t)),
    成就: keyed(usePlayer.getState().achievements ?? [], t => t.id, t => view('成就', t)),
  };
}
export function buildHonors() {
  const rows = current();
  const data = { 天赋: rows.天赋.data, 新增天赋: [], 称号: rows.称号.data, 新增称号: [], 成就: rows.成就.data, 新增成就: [] };
  const rules = [
    '  天赋:','    type: object','    check:',
    '      - 按名称修改已觉醒天赋，品级按 D、C、B、A、S、SS、SSS 递增。诅咒类可填负面。名称、锁定词条和下划线字段只读。永久失去时才把移除改为 true。',
    '      - 天赋必须给出具体收益或惩罚，常驻加成写属性加成，触发型在效果内写条件、幅度、时限与触发上限。内部配置由前端维护。',
    '  新增天赋:','    type: array','    check:',
    '      - 仅在本轮点名觉醒或获得时 insert /新增天赋/- 。必填名称、品级、类型、等级、效果，按事实补全描述、来源、属性加成、备注。不能将装备效果当作天赋。',
    '  称号:','    type: object','    check:',
    '      - 按名更新称号；已佩戴为布尔值，换装只需把新称号设为 true，旧称号自动卸下。卸下不等于移除。明确失去时才把移除设为 true。',
    '  新增称号:','    type: array','    check:',
    '      - 确实获得才 insert /新增称号/- 。必填名称和品级，补全获得时间、来源、效果、额外效果、描述、已佩戴。',
    '      - ' + loadoutDetailRules('honors').replaceAll('\n', '\n      - '),
    '  成就:','    type: object','    check:',
    '      - 按编号更新成就，仅明确撤销时将移除设为 true。',
    '  新增成就:','    type: array','    check:',
    '      - 仅在本轮点名解锁时 insert /新增成就/- 。填名称、描述、分类、类型、品级、隐藏（布尔值）、解锁条件、解锁时间。编号由系统生成。',
  ].join('\n');
  return { data, rules };
}
function decode(kind: Kind, changes: Data, name: string, previous?: Data) {
  const patch: Data = {};
  for (const [k, v] of Object.entries(changes)) {
    if (kind === '天赋' && k === '数值') {
      check(!locked(name, 'numeric'), name + '的数值已锁定');
      patch.numeric = talentNumeric(v, previous?._数值 as Trait['numeric']);
      continue;
    }
    const map: Record<string, string> = fields[kind];
    check(Object.hasOwn(map, k), kind + '的' + k + '只读');
    if (kind === '天赋') {
      check(!locked(name, map[k]), name + '的' + k + '已锁定');
      if (k === '品级') {
        check(typeof v === 'string' && (grades.includes(v) && grades.indexOf(v) >= grades.indexOf(String(previous?.品级)) ||
          v === '负面' && (!previous || previous.品级 === '负面')), '天赋品级不合法或降级');
      }
    }
    if (k === '已佩戴' || k === '隐藏') check(typeof v === 'boolean', k + '必须是布尔值');
    else line(v, k, k === '品级' || (kind === '天赋' && k === '效果'));
    patch[map[k]] = v;
  }
  return patch;
}
export function planHonors(before: Data, after: Data, narrative: string) {
  const rows = current(), writes: (() => void)[] = [];
  const c = useCharacters.getState(), p = usePlayer.getState();
  let equipped = '';
  const mark = (name: string) => {
    check(!equipped, '一次只能佩戴一个称号');
    equipped = name;
  };
  const evidence = (name: string, loss = false) => narrative.split(/[。！？\n]/).some(s =>
    normalized(s).includes(normalized(name)) && !/预告|将会|尚未|没有获得|可能获得|可获得|有望|若能|即将/.test(s) &&
    (loss ? /失去|遗忘|剥夺|撤销|移除|消失|销毁|融合消耗|丧失|收回|废除/ : /获得|得到|解锁|达成|觉醒|领悟|授予|赋予|激活|荣获|取得|获取|入手|传承|进化|开启/).test(s));
  for (const kind of ['天赋', '称号', '成就'] as const) {
    check(same(before[kind], rows[kind].data), kind + '列表已改变');
    const existing = [...rows[kind].map.values()].map(x => normalized(x.name));
    const names = new Set(existing);
    for (const { id, old, changes } of edits(before[kind], after[kind])) {
      const source = rows[kind].map.get(id)!;
      const name = source.name;
      check(existing.filter(v => v === normalized(name)).length === 1, kind + '重名，请核对');
      if (changes.移除 === true) {
        check(Object.keys(changes).length === 1 && evidence(name, true), '移除' + name + '缺少明确依据或与改写冲突');
        if (kind === '天赋') check(![...Object.values(talents), 'numeric'].some(f => locked(name, f)), '天赋已锁定');
        writes.push(() => {
          if (kind === '天赋') c.removeTrait('B1', name);
          else if (kind === '称号') c.removeTitle('B1', name);
          else p.removeAchievement(id);
        });
        continue;
      }
      const patch = decode(kind, changes, name, old);
      if (kind === '天赋') {
        Object.assign(patch, refreshTalent(source as Trait, patch, abilityBasis(p.profile)));
        check(Object.keys(patch).every(field => !locked(name, field)), name + '的天赋字段已锁定');
      }
      if (patch.equipped === true) mark(name);
      writes.push(() => {
        if (kind === '天赋') c.updateTrait('B1', name, patch);
        else if (kind === '称号') c.addTitle('B1', { ...source as Title, ...patch });
        else p.addAchievement({ ...source as Achievement, ...patch });
      });
    }
    const added = additions(after['新增' + kind], ['名称', ...Object.keys(fields[kind]), ...(kind === '天赋' ? ['数值'] : [])]);
    for (const entry of added) {
      const { 名称, ...rest } = entry;
      const name = line(名称, kind + '名称', true), key = normalized(name);
      check(key && name.trim() === name && !names.has(key) && evidence(name), '新增' + kind + '重名或正文无明确获得依据，' + name);
      names.add(key);
      const patch = decode(kind, rest, name);
      if (kind !== '成就') check(patch.rarity, kind + '缺少品级');
      if (kind === '天赋') check(patch.effect, '天赋缺少效果');
      if (patch.equipped === true) mark(name);
      writes.push(() => {
        if (kind === '天赋') c.addTrait('B1', quantifyTalent({ name, effect: '', rarity: 'C', desc: '', ...patch }, abilityBasis(p.profile)));
        else if (kind === '称号') c.addTitle('B1', { name, rarity: 'C', ...patch });
        else {
          const ids = new Set(usePlayer.getState().achievements.map(a => a.id));
          let i = 1;
          while (ids.has('A_B1_' + i)) i++;
          p.addAchievement({ id: 'A_B1_' + i, name, desc: '', category: '其他', type: '普通',
            rarity: '白色', hidden: false, condition: '', ...patch });
        }
      });
    }
  }
  return () => {
    if (!writes.length) return;
    const now = current();
    for (const k of ['天赋','称号','成就'] as const) check(same(rows[k].data, now[k].data), k + '已改变');
    for (const write of writes) write();
    if (equipped) c.equipTitle('B1', equipped);
  };
}
