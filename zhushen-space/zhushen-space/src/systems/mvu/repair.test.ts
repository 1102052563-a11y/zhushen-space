import { expect, it } from 'vitest';
import { repairPatch } from './repair';
import { withRelaxedMvu } from './relaxed';

const snapshot = {
  主角: { 生命值: 40, 生命上限: 100, 世界之源: 0, 等级: 1 },
  世界: { 名称: '轮回乐园', 时间: '第1天 09:00', 当地货币: 3 },
  杂项: { 轮回历: '第1天 09:00', 契约者人数: 18, _世界阶位: '一阶', _累计回合: 1 },
  新增NPC: [], 返场NPC: [], 在场NPC: { C1: { 好感度: 0, HP: 100 } },
  能量条: { focus: { 当前值: 5, 上限: 10 } }, 自定义变量: { 数值: 1 },
};
const npc = { op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '守卫', 阶位: '一阶·Lv.2|枪手' } };
it('入场回顾不得补删背包内的旧护具，语言扣费、货币名与无关的脱装指令保留原序号', () => {
  const echo = '当前穿戴：普通便服（原「护腕（+3）」与「护目镜」已遗留于上一世界，未带入）。';
  const gear = { _编号: 'I_B1_40', 名称: '护腕', 已装备: false, 数量: 1, 槽位: '' };
  const data = { ...snapshot, 装备: { I_B1_40: gear } };
  const fee = { op: 'insert', path: '/交易事件/-', value: { 类型: '服务支出', 金额: 100, 用途: '语言同步' } };
  const remove = { op: 'remove', path: '/装备/I_B1_40' };
  const off = { op: 'replace', path: '/装备/I_B1_50/槽位', value: '' };
  expect(repairPatch([remove], data, echo).patch).toEqual([remove]);
  const fixed = repairPatch([fee, remove, off], data, '', echo);
  expect(fixed.patch).toEqual([fee, off]);
  expect(fixed.indices).toEqual([0, 2]);
  expect(fixed.notes[0]).toContain('I_B1_40');
  const sale = { ...fee, value: { 类型: '出售', 金额: 100 } };
  for (const ops of [[sale, remove], [{ ...remove, value: null }], [remove, { ...off, path: remove.path + '/数量' }],
    [{ ...fee, value: { ...fee.value, 用途: '护腕分解' } }, remove]]) {
    expect(repairPatch(ops, data, '', echo).patch).toEqual(ops);
  }
  for (const line of ['', '本轮遗失护腕', echo.replace('护腕', '皮带')])
    expect(repairPatch([remove], data, '', line).patch).toEqual([remove]);
  expect(repairPatch([remove], { ...data, 装备: { I_B1_40: { ...gear, 已装备: true } } }, '', echo).patch).toEqual([remove]);
});

it('同一接收人整件上缴仅留原交易，不能放宽部分移交、其他字段、不同接收人和锁定物品', () => {
  const item = { _编号: 'I_B1_46', 数量: 1, 备注: '联署纸' };
  const data = { ...snapshot, 在场NPC: { C7: { 姓名: '总管', 在场: true } }, 背包: { I_B1_46: item } };
  const note = { op: 'replace', path: '/背包/I_B1_46/备注', value: '第一日已上缴总管' };
  const send = { op: 'insert', path: '/交易事件/-', value: { 类型: '转移', 对方: 'C7', 交出: [{ 编号: 'I_B1_46', 数量: 1 }] } };
  expect(repairPatch([note, send], data)).toMatchObject({ patch: [send], indices: [1] });
  for (const other of [{ ...note, value: '上缴船主' }, { ...note, path: '/背包/I_B1_46/效果' },
    { ...note, value: '存入账册' }]) unchanged([send, other], data);
  for (const change of [{ 已锁定: true }, { 数量: 2 }, { 锁定字段: '备注' }])
    unchanged([note, send], { ...data, 背包: { I_B1_46: { ...item, ...change } } });
  unchanged([note], data);
  unchanged([note, send, note], data);
});

const skills = [{ 名称: '拦截', 类型: '主动', 等级: 'Lv.2', 效果: '封锁去路' }];
const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });

it('只消除新势力重复回传的当前世界，不接收跨界和越权字段',()=>{
  const data = {...snapshot,世界:{...snapshot.世界,名称:'原生世界-渡口'},势力:{},新增势力:[]};
  const op = {op:'insert',path:'/新增势力/-',value:{名称:'北岸守军',_世界:data.世界.名称}};
  expect(repairPatch([op],data).patch).toEqual([{...op,value:{名称:'北岸守军'}}]);
  expect(op.value._世界).toBe('原生世界-渡口');
  const existing = {...data,势力:{F1:{...op.value,背景:'已查明'}}};
  const result=repairPatch([{...op,value:{...op.value,背景:'改写'}}],existing);
  // 仅修正世界复述，仍交由 planFactions 按严格/宽松设置校验同名档案和其他字段。
  expect(result.patch).toEqual([{...op,value:{名称:'北岸守军',背景:'改写'}}]);
  expect(repairPatch([op],{...data,势力:undefined}).patch).toEqual([op]);
  expect(existing.势力.F1.背景).toBe('已查明');
  for(const row of [{...op,value:{...op.value,_世界:'其他世界'}},replace('/势力/F1/_世界',data.世界.名称),
    {...op,path:'/新增NPC/-'}])expect(repairPatch([row],data).patch).toEqual([row]);
});
const worldTime = (value: string) => replace('/世界/时间', value);
const date = (value: string) => replace('/杂项/轮回历', value);
const tier = replace('/杂项/_世界阶位', '二阶');
const count = (value: unknown) => replace('/杂项/契约者人数', value);
const unchanged = (patch: unknown, data: Record<string, unknown> = snapshot) =>
  expect(repairPatch(patch, data)).toEqual({ patch, notes: [] });

it('仅宽松建档忽略满值上限、清理未移除标记和数字消耗，原件、伤势和已有角色均不变', () => {
  const role = { 姓名: '邝有田', 身份: '列车员', HP: 240, EP: 110, _HP上限: 240, _EP上限: 110,
    技能: [{ 名称: '报站', 消耗: 5 }], 天赋: { 记名: { 名称: '记名', 品级: '普通', 移除: false } } };
  const op = { ...npc, value: role };
  const raw = structuredClone(op);
  withRelaxedMvu(false, () => unchanged([op]));
  withRelaxedMvu(true, () => {
    const fixed = repairPatch([op], snapshot);
    expect(fixed.patch).toEqual([{ ...op, value: { 姓名: '邝有田', 身份: '列车员',
      技能: [{ 名称: '报站', 消耗: '5' }], 天赋: { 记名: { 名称: '记名', 品级: 'D' } } } }]);
    expect(fixed.notes.join()).toContain('基础 D 级');
    unchanged([{ ...npc, value: { 姓名: '邝有田', 天赋: [{ 名称: '记名', 品级: '普通', 品质: 'A' }] } }]);
    expect(op).toEqual(raw);
    unchanged([{ ...op, path: '/在场NPC/C1' }]);
    for (const pair of [{ HP: 239, _HP上限: 240 }, { EP: 0, _EP上限: 0 }, { _HP上限: 240 },
      { _EP上限: '110', EP: 110 }, { _生命上限: 40 }, { 技能: [{ 消耗: -2 }] }, { 天赋: [{ 移除: true }] }]) {
      unchanged([{ ...op, value: { 姓名: '邝有田', 身份: '列车员', ...pair } }]);
    }
  });
});

it('新清册只略过精确的面板默认值，保留原始回复、领域字段和后续操作', () => {
  const book = { 名称: '东垛盐鱼潮耗清册', 类型: '凡物', 品级: '白色', 数量: 1, 槽位: '', 数值: {} };
  const value = { ...book, 已装备: false, 条件加成: false, 已锁定: false, _已收纳: false, _镶嵌孔: 0, _有图片: false };
  const add = { op: 'insert', path: '/在场NPC/C1/新增物品/-', value };
  const hero = { ...add, path: '/新增物品/-' };
  const events = [add, hero, count(2)];
  const raw = structuredClone(events);
  const fixed = repairPatch(events, snapshot);
  expect(fixed.patch).toEqual([{ ...add, value: book }, { ...hero, value: {
    名称: book.名称, 类型: book.类型, 品级: book.品级, 数量: 1, 数值: {}, 条件加成: false,
  } }, count(2)]);
  expect(fixed.notes[0]).toMatch(/第1条.*_已收纳/);
  expect(events).toEqual(raw);
  unchanged([replace('/在场NPC/C1/背包/I_C1_01', value), { ...add, path: '/自定义变量/-' }]);
  for (const field of [{ _镶嵌孔: 1 }, { _已收纳: true }, { _有图片: 'false' }, { 已锁定: true },
    { _其他: false }, { 条件加成: true }, { 槽位: '主手', 已装备: false }, { 数值: { _已收纳: false } }])
    unchanged([{ ...add, value: { ...book, ...field } }]);
});

it('换发通行证只忽略新增背包物品的空槽位，不改已有物品、卸装或冲突操作', () => {
  const permit = { 名称: '检疫署特许核验通行证', 类型: '重要物品', 细分类型: '通行证', 品级: '白色', 数量: 1, 条件加成: false };
  const add = { op: 'insert', path: '/新增物品/-', value: { ...permit, 已装备: false, 槽位: '' } };
  const raw = structuredClone(add);
  const result = repairPatch([add], snapshot);
  expect(result.patch).toEqual([{ ...add, value: permit }]);
  expect(result.notes.join(' ')).toContain('槽位');
  expect(add).toEqual(raw);
  for (const change of [{ 槽位: ' ' }, { 槽位: '主手' }, { 槽位: null }, { 槽位: '', 已装备: true },
    { 槽位: '', 装备槽: '主手' }, { 槽位: '', 部位: '手部' }]) {
    unchanged([{ ...add, value: { ...permit, ...change } }]);
  }
  unchanged([replace('/装备/I_B1_01/槽位', ''), replace('/背包/I_B1_01/槽位', ''),
    { ...add, path: '/新增装备/-', value: { 名称: '短刀', 类型: '武器', 槽位: '' } }]);
});

it('同批修正错层子表、身份、人数和乐园时间，仅忽略世界阶位，原始序号与相邻事件不丢失', () => {
  const lists = { 新增技能: skills, 新增天赋: [{ 名称: '夜视' }], 新增物品: [{ 名称: '夜巡灯' }],
    新增称号: [], 新增经历: [], 新增限时状态: [], 新增记忆: [] };
  const event = { op: 'insert', path: '/新增世界事件/-', value: { 名称: '港口封锁' } };
  const patch = [tier, { ...npc, ...lists }, event, count('13'), date('轮回乐园·第1天 09:30'), worldTime('第1天 09:30')];
  const original = structuredClone({ patch, snapshot });
  const repaired = repairPatch(patch, snapshot);
  expect({ patch, snapshot }).toEqual(original);
  expect(repaired.patch).toEqual([{ ...npc, value: { ...npc.value, ...lists, 阶位: '一阶·Lv.2|守卫' } },
    event, count(13), date('第1天 09:30'), worldTime('第1天 09:30')]);
  expect(repaired.indices).toEqual([1, 2, 3, 4, 5]);
  expect(repaired.notes).toHaveLength(11);
  expect(repaired.notes[0]).toContain('第1条');
  for (const key of Object.keys(lists)) expect(repaired.notes.some(note => note.includes('第2条') && note.includes(key))).toBe(true);
  expect(repaired.notes[8]).toMatch(/第2条.*身份/);
  expect(repaired.notes[9]).toMatch(/第4条.*契约者人数/);
  expect(repaired.notes[10]).toMatch(/第5条.*轮回历/);
  unchanged(repaired.patch);
});

it('非完整快照、格式异常与非数组补丁交回原校验', () => {
  for (const field of ['主角', '世界', '杂项', '新增NPC', '返场NPC']) {
    unchanged([tier, { ...npc, 新增技能: skills }, count('12')], { ...snapshot, [field]: null });
  }
  for (const value of [null, {}, npc, '[]', [], [null, 1, {}, []]]) unchanged(value);
});

it('已有同名子表、错误类型、陌生字段与额外列均保持可诊断，不尝试合并或截断', () => {
  const misplaced = { ...npc, 新增技能: skills };
  unchanged([
    { ...misplaced, value: { ...npc.value, 新增技能: [] } },
    { ...misplaced, 新增物品: {} }, { ...misplaced, 备注: '不在白名单内' },
    { ...misplaced, op: 'replace' }, { ...misplaced, path: '/新增宠物/-' },
    { ...misplaced, path: '/在场NPC/C1' }, { ...misplaced, value: null },
    ...['一阶|甲|乙', '一阶|addNpc(1)', '乱填|枪手', '一阶|守卫', '一阶·Lv.2|'].map(阶位 =>
      ({ ...npc, value: { ...npc.value, 阶位 } })),
    replace('/在场NPC/C1/阶位', '一阶·Lv.2|枪手'),
  ]);
});

it('只忽略精确的世界阶位文本替换，不吞掉其他只读字段和随操作夹带的内容', () => {
  unchanged([
    replace('/杂项/_累计回合', 4), replace('/杂项/_世界阶位/名称', '二阶'), replace('/主角/_世界阶位', '二阶'),
    { ...tier, op: 'delta' }, { ...tier, op: 'remove' }, { ...tier, op: 'insert' }, { ...tier, 新增事件: [] },
    { ...tier, value: { 名称: '有其他内容' } }, { ...tier, value: '<state>' }, { op: 'replace', path: tier.path },
  ]);
  unchanged([tier], { ...snapshot, 杂项: {} });
});

it('仅跳过明确的世界名复述和主角强度，异世界、NPC 强度、异常值交回校验器', () => {
  const data = { ...snapshot, 主角档案: { 所属乐园: '圣光乐园', 生物强度: 'T1·兵卒' }, 世界: { 名称: '' } };
  const hub = replace('/世界/名称', '圣光乐园');
  const bio = replace('/主角档案/生物强度', 'T0·杂鱼');
  expect(repairPatch([hub, bio, count(2)], data).indices).toEqual([2]);
  unchanged([replace('/世界/名称', '轮回乐园'), replace('/世界/名称', '第三世界'),
    { ...hub, op: 'delta' }, { ...hub, 多余: true }, { ...bio, value: 'T99' }, { ...bio, value: 'T0|命令' },
    replace('/在场NPC/C1/生物强度', 'T0')], data);
});

it('仅为已有的数值字段转换完整数字文本，精度和上限交给对应模块校验', () => {
  const delta = (path: string, value: unknown) => ({ op: 'delta', path, value });
  const patch = [count('0'), delta('/在场NPC/C1/好感度', '-3'), replace('/主角/生命值', '28'),
    replace('/能量条/focus/当前值', '8'), replace('/主角/世界之源', '1.5')];
  const result = repairPatch(patch, snapshot);
  expect(result.patch).toEqual(patch.map(item => ({ ...item, value: Number(item.value) })));
  expect(result.notes).toHaveLength(5);
  const numbers = [' 1', '07', '\n1', '1\n', '+2', '1.5', '1e2', '9007199254740992',
    '-9007199254740992', '1.00000000000000000001'].map(count);
  numbers.push(replace('/主角/世界之源', '1.25'));
  const parsed = repairPatch(numbers, snapshot);
  expect(parsed.patch).toEqual(numbers.map(item => ({ ...item, value: Number(item.value) })));
  expect(parsed.notes).toHaveLength(numbers.length);
  unchanged([
    ...['', '2名', '零', '1,000', '0x12', 'NaN', 'Infinity', '1e999', true, null, 1].map(count),
    { ...count('2'), op: 'insert' }, { ...count('2'), note: '多余字段' },
    replace('/主角/生命上限', '100'), replace('/在场NPC/C9/好感度', '7'),
    replace('/能量条/focus/上限', '10'), replace('/自定义变量/数值', '2'), replace('/世界/时间', '12'),
  ]);
  unchanged([count('3')], { ...snapshot, 杂项: { 契约者人数: '1' } });
});

it('只在乐园两条明确更新仅差一个指定前缀时以世界时间为准', () => {
  const plain = '第1天 10:00', marked = '轮回乐园·' + plain;
  const pair = [worldTime(marked), date(plain)];
  expect(repairPatch(pair, snapshot).patch).toEqual([worldTime(marked), date(marked)]);
  unchanged(pair, { ...snapshot, 世界: { ...snapshot.世界, 名称: '雪山' } });
  unchanged([worldTime(marked)]);
  unchanged([date(plain)]);
  unchanged([worldTime(marked), date('第1天 10:01')]);
  unchanged([worldTime(plain), date('轮回乐园 ' + plain)]);
  unchanged([worldTime(plain), date('天启乐园·' + plain)]);
  unchanged([worldTime(marked), date('轮回乐园·' + marked)]);
  unchanged([...pair, date(plain)]);
  unchanged([...pair, { op: 'move', from: '/杂项/轮回历', to: '/世界/时间' }]);
});

it('人物物品别名只作用于相应条目，主角、自定义变量、技能与存量细分类型不受影响', () => {
  const add = (path: string) => ({ op: 'insert', path, value: { 名称: '冰露', 类型: '丹药', 细分类型: '外敷' } });
  const ops = [add('/新增物品/-'), add('/在场NPC/C1/新增技能/-'), replace('/自定义变量/类型', '丹药'),
    add('/在场NPC/C1/新增物品/-'), add('/宠物/G1/新增物品/-'), replace('/在场NPC/C1/背包/I_C1_01/类型', '药水')];
  const original = structuredClone(ops);
  const result = repairPatch(ops, snapshot);
  expect(result.patch).toEqual([...ops.slice(0, 3),
    ...ops.slice(3, 5).map(op => ({ ...op, value: { 名称: '冰露', 类型: '消耗品', 细分类型: '外敷' } })),
    replace('/在场NPC/C1/背包/I_C1_01/类型', '消耗品')]);
  expect(result.notes).toHaveLength(3);
  expect(ops).toEqual(original);
  unchanged([replace('/在场NPC/C1/背包/I_C1_01/类型', '灵药\n'), replace('/在场NPC/C1/背包/I_C1_01/类型', '未知灵药')]);
});

it('只修正保留的任务、势力、副职业字段，不修正旧版冒险团字段', () => {
  const data = { ...snapshot, 任务: { T_1: { 完成本环: false } }, 势力: { F1: { 对主角态度: 0 } },
    新增势力: [], 副职业: { 锻造: { 配方: { 剑: { 基础增量: 0 } } } }, 冒险团: { 增加经验: 0 } };
  const rows = [replace('/任务/T_1/完成本环', 'true'), replace('/势力/F1/对主角态度', '-5'),
    replace('/副职业/锻造/配方/剑/基础增量', '7'), replace('/冒险团/增加经验', '10'),
    { op: 'add', path: '/新增势力/-', value: { 对主角态度: '0' } }];
  const fixed = repairPatch(rows, data);
  expect(fixed.patch).toMatchObject([{ value: true }, { value: -5 }, { value: 7 }, { value: '10' },
    { op: 'insert', value: { 对主角态度: 0 } }]);
  expect(fixed.notes).toHaveLength(4);
  unchanged([replace('/任务/T_1/完成本环', '大概'), replace('/冒险团/增加经验', '2.5'),
    { op: 'add', path: '/任务/T_1/完成本环', value: true }], data);
});
