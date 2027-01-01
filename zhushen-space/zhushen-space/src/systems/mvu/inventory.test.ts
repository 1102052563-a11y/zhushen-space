import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useItems, type InventoryItem } from '../../store/itemStore';
import { useLocks, lkItemField } from '../../store/lockStore';
import { itemCoreReset, reconcileItems, seedItemsIfEmpty } from '../ledger/itemCore';
import { runStateTransaction } from '../stateTransaction';
import { buildInventory, planInventory } from './inventory';
import { withMvuBounds } from './limits';
import { prepareMvuSettlement } from './narrative';
import { parseMvuReply } from './protocol';

type Row = Record<string, unknown>;
type View = { 背包: Record<string, Row>; 新增物品: Row[] };
const snapshot = (input = '') => buildInventory(input).data as View;
const items = () => useItems.getState().items;
const pill: InventoryItem = {
  id: 'I_B1_001', name: '止血药', category: '消耗品', quantity: 3, gradeDesc: '绿色',
  effect: '原药效'.repeat(160), equipped: false, tags: ['止血'], notes: '备用', acquisition: '初始',
  image: 'data:image/png;base64,never-send', numeric: { grade: 2, statLines: [{ display: '可恢复10点' }] }, addedAt: 5,
};
const gem = { 名称: '湖心宝石', 类型: '宝石', 品级: '蓝色', 数量: 1, 效果: '力量+2',
  标签: ['水', '亮'], 宝石部位: '武器', 宝石属性: '力量', 细分类型: '切割宝石', 获得途径: '钓鱼', 外观: '透明',
  产地: '湖底', 备注: '宝贵', 简介: '湖心的水滴', 评分: '35', 词缀: '清新', 主动效果: '照亮', 持续时长: '1小时',
  条件加成: true };
const reply = (ops: unknown[]) => '<UpdateVariable><Analysis>Changed items.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';

beforeEach(() => {
  useItems.setState({ items: [{ ...pill }], recentlyDeleted: [] });
  seedItemsIfEmpty(items());
});
afterEach(() => {
  useItems.setState(useItems.getInitialState());
  useLocks.setState(useLocks.getInitialState());
  itemCoreReset();
});

describe('MVU 完整背包', () => {
  it.each([
    {settlementChestId:'settlement:chest:clear:V',category:'重要物品' as const},
    {exchangeCost:{purchaseId:'world-exchange:V:realm',currency:'乐园币' as const,price:400}},
  ])('有独立凭证的通关箱或兑换物不能通过增量变成两件', receipt=>{
    useItems.setState({items:[{...pill,...receipt,quantity:1}]});
    const before=snapshot(),next=structuredClone(before);
    next.背包[pill.id].数量=2;
    // 沿用 MVU 数量越界自动钳制，只核对落地结果，避免因超额增量阻塞整轮。
    planInventory(before,next)();
    expect(items()[0]).toMatchObject({...receipt,quantity:1});
  });
  it('同轮两份具名文书当面烧毁，第三份随身留存，按各自编号结算一次', () => {
    const rows = ['莫尔签章市政请愿联署纸', '外区清运预案抄件', '外区清运文书登记簿'].map((name, i): InventoryItem =>
      ({ id:'I_B1_' + (46 + i), name, quantity:1, category:'重要物品', gradeDesc:'白色', effect:'凭证', equipped:false, tags:[], addedAt:i+1 }));
    useItems.setState({ items:rows });
    itemCoreReset();
    seedItemsIfEmpty(rows);
    const story = '  - **文档变动**：《外区清运预案抄件》与《外区清运文书登记簿》已于昨夜被霍尔顿当面烧毁；' +
      '莫尔医生签章的《市政请愿联署纸》仍由我贴身携带。';
    const ops = [{ op:'replace', path:'/物品/I_B1_46/备注', value:'入宫时贴身携带' },
      { op:'remove', path:'/物品/I_B1_47' }, { op:'remove', path:'/物品/I_B1_48' }];
    const result = prepareMvuSettlement(story, { update:reply(ops) }, '', [], { strict:true, relaxed:true });
    expect(result.issues).toBeUndefined();
    expect(result.apply).toBeTypeOf('function');
    runStateTransaction('文书核销', result.apply!);
    expect(items()).toMatchObject([{ id:'I_B1_46', notes:'入宫时贴身携带' }]);
    expect(useItems.getState().recentlyDeleted.map(row => row.id).sort()).toEqual(['I_B1_47','I_B1_48']);
    expect(reconcileItems(items())).toEqual([]);
  });

  it('只认唯一、单份、已实际焚毁的具名文书，不从邻句、理由、赝品或他人物品推断', () => {
    const doc: InventoryItem = { id:'I_B1_47', name:'清运抄件', category:'重要物品', quantity:1,
      gradeDesc:'白色', effect:'凭证', equipped:false, tags:[], addedAt:1 };
    const check = (story:string, rows=[doc]) => {
      useItems.setState({items:rows});
      const before=snapshot(), next=structuredClone(before);
      next.背包[doc.id].数量=0;
      return () => planInventory(before,next,story,undefined,'烧毁《清运抄件》');
    };
    expect(check('《清运抄件》已当面焚毁。')).not.toThrow();
    for (const story of [
      '《清运抄件》未被当面烧毁。', '《清运抄件》已被当面烧毁？', '《清运抄件》已被送去准备焚毁。',
      '如果约定成立，《清运抄件》已被当面烧毁。', '他说：“《清运抄件》已被当面烧毁。”',
      '《清运抄件》与《账册》只烧了边角。', '《清运抄件》贴身保管，《账册》已当面烧毁。',
      '《清运抄件》仍由我携带；《账册》已当面烧毁。', '《清运抄件副本》已当面烧毁。',
      '《清运抄件》已被误传烧毁。', '《清运抄件》已被当场焚毁；《清运抄件》仍在我手里。',
      '对方的《清运抄件》已当面烧毁。', '我已出售《清运抄件》，买家当场焚毁。', '只有另一份文书被烧成黑灰。'
    ]) expect(check(story), story).toThrow();
    const done='《清运抄件》已当面焚毁。';
    expect(check(done,[doc,{...doc,id:'I_B1_48'}])).toThrow();
    for (const patch of [{quantity:2},{archived:true},{locked:true},{category:'材料' as const}])
      expect(check(done,[{...doc,...patch}])).toThrow();
  });

  it('宽松模式接收任务凭证的来源别名，严格模式和冲突来源仍拒绝', () => {
    const badge = { 名称: '检修签认条', 类型: '重要物品', 品级: '白色', 数量: 1, 效果: '检修授权', 来源: '查验台' };
    const grant = (value: object, relaxed: boolean) => prepareMvuSettlement('查验台签发检修签认条。',
      { update: reply([{ op: 'insert', path: '/物品/-', value }]) }, '', [], { relaxed });
    expect(grant(badge, false).issues).toBeDefined();
    expect(grant({ ...badge, 获得途径: '码头' }, true).issues).toBeDefined();
    const result = grant(badge, true);
    expect(result.issues).toBeUndefined();
    runStateTransaction('领取检修签认条', result.apply!);
    expect(items()[1]).toMatchObject({ name: badge.名称, acquisition: badge.来源 });
  });

  it('宽松模式只给新领普通凭证补白色，保留模型原文、来源和只读列修正记录', () => {
    const badge = {
      名称: '第三检疫区·临时检疫铜牌', 类型: '重要物品', 细分类型: '临时检疫铜牌', 数量: 1,
      效果: '港务督查署核发的铜牌，供客栈验牌和哨卡核验编号', 外观: '黄铜钢印', 简介: '仅限本人随身携带',
      获得途径: '苦水巷检疫分站文书核发', 标签: ['铜牌', '检疫', '宵禁', '凭证'],
      已装备: false, 已锁定: false, _已收纳: false, 条件加成: false, _镶嵌孔: 0, _有图片: false, _加入时间: 8, 数值: {},
    };
    const source = { update: reply([{ op: 'insert', path: '/物品/-', value: badge }]) };
    const text = '文书把第三检疫区·临时检疫铜牌递给你。';
    const result = prepareMvuSettlement(text, source, '', [], { relaxed: true });
    expect(result.issues).toBeUndefined();
    expect(result.repairs?.join('')).toMatch(/略过重复字段.*临时检疫铜牌.*白色/);
    expect(items()).toEqual([pill]);
    runStateTransaction('领取凭证', result.apply!);
    expect(items()[1].addedAt).not.toBe(badge._加入时间);
    expect(source.update).toBe(reply([{ op: 'insert', path: '/物品/-', value: badge }]));
    expect(items()[1]).toMatchObject({ name: badge.名称, gradeDesc: '白色', quantity: 1, acquisition: badge.获得途径,
      effect: badge.效果, tags: badge.标签, numeric: {} });
    expect(reconcileItems(items())).toEqual([]);
  });

  it('宽松模式按有效评分补品级，保留显式品级，不推断特殊物品和旧物', () => {
    const stock = { 名称: '绷带', 类型: '消耗品', 数量: 1, 效果: '包扎' };
    const permit = { 名称: '通行证', 类型: '重要物品', 数量: 1, 效果: '核验身份' };
    const added = [stock, { ...stock, 名称: '药棉', 评分: 25 }, { ...stock, 名称: '纱布', 品级: '蓝色' },
      { ...permit, 名称: '神秘通行证', 效果: '核验身份，其他作用不明' },
      { ...permit, 名称: '出入证', 数值: { grade: 3 } }, { ...permit, 主动效果: '传送' },
      { ...stock, 名称: '奇特药水', 评分: '未鉴定(估值300)' }, { ...stock, 名称: '干粮', 效果: '' },
      { 名称: '晶核', 类型: '重要物品', 数量: 1, 效果: '引导能量' }];
    const update = reply(added.map(value => ({ op: 'insert', path: '/物品/-', value })));
    const result = prepareMvuSettlement('你领到了物资。', { update }, '', [], { relaxed: true });
    expect(result.issues).toBeUndefined();
    expect(result.repairs?.filter(note => note.includes('未填品级'))).toEqual([
      expect.stringMatching(/绷带.*白色/), expect.stringMatching(/药棉.*评分.*绿色/),
    ]);
    runStateTransaction('确认物资', result.apply!);
    expect(items().map(it => it.gradeDesc)).toEqual(['绿色', '白色', '绿色', '蓝色', '', '', '', '', '', '']);
    expect(items()[0]).toEqual(pill);
    expect(reconcileItems(items())).toEqual([]);
  });

  it('严格审核仍允许普通凭证保留未说明的品级', () => {
    const value = { 名称: '港口通行证', 类型: '重要物品', 数量: 1, 效果: '核验身份' };
    const update = reply([{ op: 'insert', path: '/物品/-', value }]);
    const result = prepareMvuSettlement('你领到港口通行证。', { update }, '', [], { strict: true });
    expect(result.issues).toBeUndefined();
    runStateTransaction('保留原品级', result.apply!);
    expect(items()[1].gradeDesc).toBe('');
    const adjust = reply([{ op: 'replace', path: '/物品/' + items()[1].id + '/备注', value: '收好' }]);
    const revised = prepareMvuSettlement('你收好通行证。', { update: adjust }, '', [], { relaxed: true });
    runStateTransaction('只补备注', revised.apply!);
    expect(items()[1]).toMatchObject({ gradeDesc: '', notes: '收好' });
  });

  it('非交易扣至零的说明性备注不写回，锁定、成交、改属性仍拦截', () => {
    const before = snapshot(), next = structuredClone(before), fixes: string[] = [];
    Object.assign(next.背包[pill.id], { 数量: 0, 备注: '已全部用尽' });
    const plan = (sold = new Set<string>()) => planInventory(before, next, '已用尽最后三份止血药。', sold, '', fixes);
    const apply = plan();
    expect(fixes.join('')).toContain('备注');
    expect(() => plan(new Set([pill.id]))).toThrow('成交');
    next.背包[pill.id].效果 = '改写原词条';
    expect(() => plan()).toThrow('详情');
    next.背包[pill.id].效果 = before.背包[pill.id].效果;
    useLocks.getState().lock(lkItemField(pill.id, 'notes'), '备用');
    expect(apply).toThrow('锁定');
    useLocks.getState().clearLocks();
    apply();
    expect(items()).toEqual([]);
    expect(useItems.getState().recentlyDeleted[0]).toMatchObject({ notes: '备用' });
  });
  it('正文用药剂泛称时，库存唯一或输入明确指定才按编号扣一份', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 2;
    expect(() => planInventory(before, next, '一口喝下药剂。')).not.toThrow();
    const other = { ...pill, id: 'I_B1_002', name: '解毒药' };
    useItems.setState({ items: [...items(), other] });
    const two = snapshot(), chosen = structuredClone(two);
    chosen.背包[pill.id].数量 = 2;
    expect(() => planInventory(two, chosen, '喝下药剂。')).toThrow('扣除');
    expect(() => planInventory(two, chosen, '喝下药剂。', undefined, '喝下解毒药')).toThrow('扣除');
    expect(() => planInventory(two, chosen, '没有喝下药剂。', undefined, '喝下止血药')).toThrow('扣除');
    expect(() => planInventory(two, chosen, '只是看着药剂。', undefined, '喝下止血药')).toThrow('扣除');
    const both = structuredClone(chosen);
    both.背包[other.id].数量 = 2;
    expect(() => planInventory(two, both, '喝下药剂。', undefined, '喝下止血药')).toThrow('扣除');
    planInventory(two, chosen, '喝下了一瓶药剂。', undefined, '喝下止血药')();
    expect(items().map(it => it.quantity)).toEqual([2, 3]);
  });

  it.each(['你把止血药消耗光了。', '你用完了全部止血药。', '止血药已全部耗尽。'])('整堆 remove 通过原有用量校验，只出库一次 %s', story => {
    const update = reply([{ op: 'remove', path: '/物品/' + pill.id }]);
    const result = prepareMvuSettlement(story, { update }, '', [], { strict: true, relaxed: true });
    expect(result.plan.pending).toBeUndefined();
    expect(items()).toEqual([pill]);
    runStateTransaction('整堆用尽', result.apply!);
    expect(items()).toEqual([]);
    expect(useItems.getState().recentlyDeleted).toMatchObject([{ id: pill.id, quantity: 3, deleteKind: 'used' }]);
    expect(reconcileItems(items())).toEqual([]);
  });

  it('整件移除不接受部分使用、否定、疑问、重复指令和字段锁', () => {
    const op = { op: 'remove', path: '/物品/' + pill.id };
    const plan = (story: string, ...ops: unknown[]) =>
      prepareMvuSettlement(story, { update: reply(ops) }, '', [], { strict: true, relaxed: true });
    for (const story of ['你喝下一瓶止血药。', '你没把止血药消耗光。', '你把止血药消耗光了吗？', '队友用光了止血药。'])
      expect(plan(story, op).apply, story).toBeUndefined();
    const full = '你把止血药消耗光了。';
    const quantity = { op: 'replace', path: op.path + '/数量', value: 1 };
    for (const ops of [[op, op], [op, quantity], [quantity, op], [{ ...op, value: 0 }]])
      expect(plan(full, ...ops).apply).toBeUndefined();
    const ready = plan(full, op);
    useLocks.getState().lock(lkItemField(pill.id, 'notes'), '备用');
    expect(plan(full, op).apply).toBeUndefined();
    expect(ready.apply).toThrow('锁定');
    expect(items()).toEqual([pill]);
    expect(useItems.getState().recentlyDeleted).toEqual([]);
  });

  it('按本轮实际数量服药并扣除材料，用尽只进入一次回收站', () => {
    const ore = { ...pill, id: 'I_B1_002', name: '寒铁矿', category: '材料' as const, quantity: 2 };
    useItems.setState({ items: [...items(), ore] });
    itemCoreReset();
    seedItemsIfEmpty(items());
    const before = snapshot();
    const next = parseMvuReply(reply([
      { op: 'delta', path: '/背包/I_B1_001/数量', value: -1 },
      { op: 'replace', path: '/背包/I_B1_002/数量', value: 0 },
    ]), before);
    const apply = planInventory(before, next, '你服下一瓶止血药，锻造消耗了两块寒铁矿。');
    runStateTransaction('服药与锻造', apply);
    expect(items()).toEqual([{ ...pill, quantity: 2 }]);
    expect(useItems.getState().recentlyDeleted).toMatchObject([{ id: ore.id, deleteKind: 'used', quantity: 2 }]);
    expect(reconcileItems(items())).toEqual([]);
    expect(() => apply()).toThrow();
  });

  it('未消费、非本件、数量矛盾不能扣掉一整组，保留所有原记录', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 0;
    for (const text of ['你没有喝下止血药。', '你准备服下止血药。', '止血药还在，消耗了一块矿石。',
      '你服用一瓶止血药。', '你消耗止血药×2。', '敌人喝下止血药。', '只展示了止血药。']) {
      expect(() => planInventory(before, next, text)).toThrow('扣除');
    }
    expect(items()).toEqual([pill]);
  });

  it('同一楼多次服药按明确用量合计，忽略最初未执行的计划，整组用尽只入一次回收站', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 0;
    planInventory(before, next, '你准备服下一瓶止血药。你先喝下一瓶止血药。夜里又服用了两瓶止血药。')();
    expect(items()).toEqual([]);
    expect(useItems.getState().recentlyDeleted).toMatchObject([{ id: pill.id, quantity: 3, deleteKind: 'used' }]);
    expect(reconcileItems(items())).toEqual([]);
  });

  it('成交按核准编号部分交付或全部转出，账本不重复记账，不能借交易改写词条', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 1;
    const sold = new Set([pill.id]);
    planInventory(before, next, '成交。', sold)();
    expect(items()[0].quantity).toBe(1);
    expect(reconcileItems(items())).toEqual([]);
    const rest = structuredClone(next);
    rest.背包[pill.id].数量 = 0;
    rest.背包[pill.id].效果 = '新效果';
    expect(() => planInventory(next, rest, '成交。', sold)).toThrow('成交');
    rest.背包[pill.id].效果 = pill.effect;
    const apply = planInventory(next, rest, '成交。', sold);
    useLocks.getState().lock(lkItemField(pill.id, 'effect'));
    expect(() => apply()).toThrow('锁定');
    useLocks.getState().clearLocks();
    apply();
    expect(items()).toEqual([]);
    expect(useItems.getState().recentlyDeleted).toEqual([]);
    expect(reconcileItems(items())).toEqual([]);
  });

  it('原始词条完整读出，原数值对象只读，上传的图像不发送', () => {
    expect(load('变量更新规则:\n' + buildInventory().rules)).toMatchObject({ 变量更新规则: {
      物品: { type: 'object', check: expect.arrayContaining([expect.stringContaining('/物品/-')]) },
    } });
    const before = snapshot();
    expect(before.背包[pill.id]).toMatchObject({ 名称: pill.name, 数量: 3, 效果: pill.effect, 备注: '备用',
      获得途径: '初始', 标签: ['止血'], 品级: '绿色', _有图片: true, _数值: pill.numeric });
    expect(JSON.stringify(before)).not.toContain('never-send');
    const copy = structuredClone(before);
    (copy.背包[pill.id]._数值 as Row).grade = 1;
    expect(() => planInventory(before, copy)).toThrow();
    expect(items()[0]).toEqual(pill);
  });

  it('同批扣药、修改已有条目的多个词条并新增完整宝石', () => {
    const before = snapshot();
    const next = parseMvuReply(reply([
      { op: 'delta', path: '/背包/I_B1_001/数量', value: -1 },
      { op: 'replace', path: '/背包/I_B1_001/效果', value: '恢复生命' },
      { op: 'insert', path: '/背包/I_B1_001/标签/-', value: '恢复' },
      { op: 'replace', path: '/背包/I_B1_001/主动效果', value: '包扎' },
      { op: 'replace', path: '/背包/I_B1_001/持续时长', value: '2回合' },
      { op: 'insert', path: '/新增物品/-', value: gem },
    ]), before);
    const apply = planInventory(before, next);
    expect(items()).toEqual([pill]);
    runStateTransaction('背包', apply);
    expect(items()[0]).toEqual({ ...pill, quantity: 2, effect: '恢复生命', tags: ['止血', '恢复'],
      activeEffect: '包扎', activeDuration: '2回合' });
    expect(Object.values(snapshot().背包)[1]).toMatchObject(gem);
    expect(reconcileItems(items())).toEqual([]);
    expect(() => apply()).toThrow();
  });

  it('增加数量到耗尽，支持回收与事务回退，物品核心保持一致', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].数量 = 6;
    runStateTransaction('增量', planInventory(before, next));
    expect(reconcileItems(items())).toEqual([]);
    const last = structuredClone(next);
    last.背包[pill.id].数量 = 0;
    const apply = planInventory(next, last);
    expect(() => runStateTransaction('回退', () => { apply(); throw Error('中途失败'); })).toThrow();
    expect(snapshot()).toEqual(next);
    expect(reconcileItems(items())).toEqual([]);
    runStateTransaction('用尽', apply);
    expect(items()).toEqual([]);
    expect(useItems.getState().recentlyDeleted).toMatchObject([{ id: pill.id, quantity: 6, notes: pill.notes }]);
    expect(reconcileItems(items())).toEqual([]);
  });

  it('大存档不切掉未点名的物品或中文旧编号', () => {
    useItems.setState({ items: Array.from({ length: 116 }, (_, i) => ({ ...pill, id: '物品' + i, name: '药' + i })) });
    const before = snapshot('药114');
    expect(Object.keys(before.背包)).toHaveLength(116);
    const after = structuredClone(before);
    after.背包.物品115.产地 = '北方';
    planInventory(before, after)();
    expect(items()[115].origin).toBe('北方');
  });

  it('按编号更新名称与分类，同步账本，不能跨背包与装备', () => {
    const before = snapshot(), next = structuredClone(before);
    Object.assign(next.背包[pill.id], { 名称: '红晶', 类型: '材料' });
    const invalid = structuredClone(next);
    invalid.背包[pill.id].类型 = '武器';
    expect(() => planInventory(before, invalid)).toThrow();
    planInventory(before, next, '将止血药转化为红晶。')();
    expect(items()[0]).toMatchObject({ name: '红晶', category: '材料', quantity: 3 });
    expect(reconcileItems(items())).toEqual([]);
  });

  it('结算前中途加锁阻止写回', () => {
    const before = snapshot(), next = structuredClone(before);
    next.背包[pill.id].效果 = '新效果';
    const apply = planInventory(before, next);
    useLocks.getState().lock(lkItemField(pill.id, 'effect'));
    expect(() => apply()).toThrow('锁定');
  });

  it('新增与修改原生数值词条，只合并白名单字段，不覆盖扩展数据', () => {
    useItems.getState().updateItem(pill.id, { numeric: { grade: 2, rarityTier: 'green', statLines: ['止血+1'], extra: { mode: 7 } } });
    const before = snapshot();
    expect(before.背包[pill.id].数值).toEqual({ grade: 2, rarityTier: 'green', statLines: ['止血+1'] });
    const next = parseMvuReply(reply([
      { op: 'insert', path: '/背包/I_B1_001/数值/statLines/-', value: '镇痛5分钟' },
      { op: 'insert', path: '/新增物品/-', value: { ...gem, 数值: { grade: 3, statLines: ['力量+2'] } } },
    ]), before);
    planInventory(before, next)();
    expect(items()[0].numeric).toEqual({ grade: 2, rarityTier: 'green', statLines: ['止血+1', '镇痛5分钟'], extra: { mode: 7 } });
    expect(items()[1].numeric).toEqual({ grade: 3, statLines: ['力量+2'] });
    const changed = snapshot(), updated = structuredClone(changed);
    Object.assign(updated.背包[pill.id].数值 as Row, { grade: 9 });
    planInventory(changed, updated)();
    expect(items()[0].numeric).toEqual({ grade: 9, rarityTier: 'green', statLines: ['止血+1', '镇痛5分钟'], extra: { mode: 7 } });
    for (const invalid of [{ grade: '白色' }, { statLines: [{}] }, { extra: 7 }, { combat: {} }]) {
      const prev = snapshot(), after = structuredClone(prev);
      Object.assign(after.背包[pill.id].数值 as Row, invalid);
      expect(() => planInventory(prev, after)).toThrow();
    }
  });

  it('数量取整和归零后回收站、品级与账本保持一致', () => {
    const before = snapshot(), next = structuredClone(before), notes: string[] = [];
    Object.assign(next.背包[pill.id], { 数量: 1.5, 品级: '白色' });
    withMvuBounds(notes, () => planInventory(before, next)());
    expect(items()).toEqual([{ ...pill, quantity: 2, gradeDesc: '白色' }]);
    expect(reconcileItems(items())).toEqual([]);
    const current = snapshot(), exhausted = structuredClone(current);
    exhausted.背包[pill.id].数量 = -1;
    withMvuBounds(notes, () => planInventory(current, exhausted)());
    expect(notes).toEqual(['物品数量 1.5 → 2（取整）', '物品数量 -1 → 0（下限）']);
    expect(items()).toEqual([]);
    expect(useItems.getState().recentlyDeleted).toMatchObject([{ id: pill.id, quantity: 2, gradeDesc: '白色' }]);
    expect(reconcileItems(items())).toEqual([]);
  });

  it.each([{ 数量: '三' }, { 数量: '1瓶' }, { 已锁定: true }, { 品级: '无效' }, { _强化等级: 8 },
    { _嵌入宝石: ['假'] }, { 宝石属性: '力量' }, { 标签: [7] }, { 攻防: '伪造' }, { 条件加成: 1 },
    { 备注: '<upstore>' }])('无效变更拒绝整批 %#', row => {
    const before = snapshot(), after = structuredClone(before);
    after.新增物品.push(gem);
    Object.assign(after.背包[pill.id], row);
    expect(() => planInventory(before, after)).toThrow();
    expect(items()).toEqual([pill]);
  });
});
