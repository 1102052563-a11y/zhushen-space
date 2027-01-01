import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { type InventoryItem, useItems } from '../../store/itemStore';
import { lkNpcField, lkPlayerField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { captureTurnValues } from '../turnChanges';
import { mvuReceipt } from './receipt';

const blade: InventoryItem = {
  id: 'I_B1_01', name: '蚀刻短刀', category: '武器', gradeDesc: '白色', quantity: 1,
  equipped: true, equipSlot: 'weapon:main', effect: '', durability: '5/5', tags: [], addedAt: 10,
};

beforeEach(() => {
  useMisc.setState({ turnCount: 6 });
  useItems.setState({ items: [{ ...blade }] });
  useNpc.setState({ npcs: {} });
  useLocks.getState().clearLocks();
});
afterEach(() => {
  useCharacters.setState(useCharacters.getInitialState());
  useItems.setState(useItems.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it('叫人办事不当作自报姓名，保留确切介绍', () => {
  const before = captureTurnValues();
  const story = '“不要替我叫人来作证。”她说：“我叫他过来。我叫夏青。”';
  expect(mvuReceipt(before, before, {}, story)?.checks).toEqual(['夏青 可能是新人物，暂未建档']);
});

it('核对明确的适应期剩余时间，缺项只提示，不把推测、已结束或已登记的期限当成漏写', () => {
  const before = captureTurnValues();
  const line = '> 自由适应期截止：17:00｜剩余 175分钟';
  const text = '【时间结算块】\n' + line + '\n你仍在大厅。';
  expect(mvuReceipt(before, before, {}, text)?.checks).toContain('正文标明适应期剩余 175分钟，限时状态中未找到对应记录');
  const timers = [line, line, '新手保护期截止时间：17:00 | 剩余 2小时 55分钟'].join('\n');
  expect(mvuReceipt(before, before, {}, timers)?.checks).toEqual([
    '正文标明适应期剩余 175分钟，限时状态中未找到对应记录', '正文标明保护期剩余 2小时55分钟，限时状态中未找到对应记录',
  ]);
  for (const other of ['如果接受邀请，你将得到三小时适应期。', line.replace('175', '0'), '任务截止：17:00｜剩余 30分钟'])
    expect(mvuReceipt(before, before, {}, other)?.checks ?? []).toEqual([]);
  const effect = { id: 'ST_B1_1', name: '新人适应期', durationDesc: '175分钟', startTurn: 1, addedAt: 0 };
  const after = { ...before, profile: { ...before.profile, statusEffects: [effect] } };
  expect(mvuReceipt(before, after, {}, text)?.checks).toEqual([]);
});

it('以已入账金额和实际扣货为准，正常成交不再提示漏账', () => {
  const before = captureTurnValues();
  const after = { ...before, items: [], currency: { ...before.currency, 乐园币: before.currency.乐园币 + 150 } };
  const receipt = mvuReceipt(before, after, {}, '你卖出蚀刻短刀，收到150乐园币。', ['出售蚀刻短刀']);
  expect(receipt?.changes).toEqual(['出售蚀刻短刀', '乐园币 +150', '蚀刻短刀 -1']);
  expect(receipt?.checks).toEqual([]);
});

it('单独推进时钟也有回执，未生效的时间和天气不从正文中推断', () => {
  useMisc.setState({ worldTime: '第三日 23:55', paradiseTime: '第一日 05:00', weather: '冷雨' });
  const before = captureTurnValues();
  useMisc.setState({ worldTime: '第四日 00:10' });
  const midnight = captureTurnValues();
  expect(mvuReceipt(before, midnight, {}, '雨停了。')?.changes).toEqual(['世界时间 · 第四日 00:10']);
  useMisc.setState({ weather: '海雾', paradiseTime: '第一日 05:15' });
  const after = captureTurnValues();
  expect(mvuReceipt(midnight, after, {}, '时钟退回到昨夜。')?.changes)
    .toEqual(['轮回历 · 第一日 05:15', '天气 · 海雾']);
  expect(mvuReceipt(after, after, {}, '天气转晴。')).toBeUndefined();
});

it('任务进度、分环和归档分别核对，避免复述进度、误报封存或重报旧档', () => {
  useMisc.setState({ tasks: [{
    id: 'T_1', name: '疫区存身', desc: '', reward: '', penalty: '', status: '进行中',
    startTime: '', endTime: '', addedAt: 1, currentRing: 1,
    rings: [{ idx: 1, goal: '领牌', status: 'active' }, { idx: 2, goal: '验牌', status: 'planned' }],
  }] });
  const before = captureTurnValues();
  useMisc.getState().updateTask('T_1', { progress: '尚欠两枚先令，距封账还有25分钟。' });
  const progress = captureTurnValues();
  expect(mvuReceipt(before, progress, {}, '')?.changes).toEqual(['任务 · 疫区存身 · 进度更新']);
  useMisc.getState().advanceRing('T_1', { summary: '出示回执，领牌完毕。' });
  const next = captureTurnValues();
  expect(mvuReceipt(progress, next, {}, '')?.changes).toEqual(['任务 · 疫区存身 · 进入第2环']);
  expect(mvuReceipt(next, { ...next, tasks: [] }, {}, '已完成任务。')).toBeUndefined();
  useMisc.getState().settleTask('T_1', '已完成');
  const ended = captureTurnValues();
  expect(mvuReceipt(next, ended, {}, '')?.changes).toEqual(['任务归档 · 疫区存身 · 已完成']);
  expect(mvuReceipt(ended, ended, {}, '')).toBeUndefined();
});

it('按状态编号报告新增、时长变化和结束，重排或只补计时基准不算变更', () => {
  const before = captureTurnValues();
  const status = { id: 'ST_B1_01', name: '防雾', durationDesc: '30分钟', startTurn: 6, addedAt: 1 };
  const other = { ...status, id: 'ST_B1_02', name: '护盾' };
  const withStatus = (...statusEffects: typeof before.profile.statusEffects) => ({
    ...before, profile: { ...before.profile, statusEffects },
  });
  const active = withStatus(status, other);
  expect(mvuReceipt(withStatus(other), active, {}, '')?.changes).toEqual(['新增限时状态 · 防雾 · 30分钟']);
  expect(mvuReceipt(active, withStatus(other, { ...status, startGameMin: 123 }), {}, '')).toBeUndefined();
  expect(mvuReceipt(active, withStatus({ ...other, durationDesc: '3回合' }), {}, '')?.changes)
    .toEqual(['调整时长 · 护盾 · 3回合', '限时状态结束 · 防雾']);
});

it('只扣货时把库存、正文约定和余额放在一起，不代替玩家补账', () => {
  const before = captureTurnValues();
  const text = '商人收走蚀刻短刀，已经支付了100乐园币，交易完成。';
  const after = { ...before, items: [] };
  const receipt = mvuReceipt(before, after, {}, text);
  expect(receipt?.checks).toEqual(['「蚀刻短刀」减少 1 件，正文货款 100 乐园币，本轮乐园币余额未变。请核对收支，未自动补款']);
  expect(after.currency).toEqual(before.currency);
  expect(after.items).toEqual([]);
  const withIncome = (amount: number) => ({ ...after, currency: { ...before.currency, 乐园币: before.currency.乐园币 + amount } });
  expect(mvuReceipt(before, withIncome(40), {}, text)?.checks.join('')).toContain('余额净变动 +40');
  expect(mvuReceipt(before, withIncome(100), {}, text)?.checks.join('')).not.toContain('未自动补款');
  expect(mvuReceipt(before, after, {}, text, ['出售短刀'])?.checks).toEqual([]);
});

it('物品换编号、只报价格与跨世界货币切换都不报少收款', () => {
  const before = captureTurnValues();
  const copy = { ...before, items: [{ ...blade, id: 'I_B1_02' }] };
  const text = '你卖出蚀刻短刀，收到100乐园币。';
  expect(mvuReceipt(before, copy, {}, text)?.checks.join('')).not.toContain('未自动补款');
  const after = { ...before, items: [] };
  expect(mvuReceipt(before, after, {}, '商人报价100乐园币收购蚀刻短刀，尚未成交。')?.checks).toEqual([]);
  const start = { ...before, worldName: '雾港', localCurrencyName: '银票', localCurrency: 4 };
  const sale = '你卖出蚀刻短刀，收到100银票。';
  expect(mvuReceipt(start, { ...start, items: [] }, {}, sale)?.checks.join('')).toContain('银票余额未变');
  expect(mvuReceipt(start, { ...start, items: [], worldName: '雪原' }, {}, sale)?.checks.join('')).not.toContain('未自动补款');
});

it('面板只抵掉一笔同方向同货款的提示，后续漏记继续显示', () => {
  const before = captureTurnValues();
  const prior = { id: 'shop', source: '系统商店购买', items: [{ id: blade.id, name: blade.name, delta: 1, left: 1 }],
    coins: [{ name: '乐园币', delta: -100, left: 50 }] };
  const text = '你买下蚀刻短刀，支付100乐园币。你卖出蚀刻短刀，得到100乐园币。你再次买下蚀刻短刀，支付100乐园币。';
  const receipt = mvuReceipt(before, before, {}, text, [], [prior]);
  expect(receipt?.checks).toEqual(['正文提到出售「蚀刻短刀」，未发现对应的交易记录', '正文提到购买「蚀刻短刀」，未发现对应的交易记录']);
  expect(mvuReceipt(before, before, {}, '你买下蚀刻短刀，支付120乐园币。', [], [prior])?.checks).toHaveLength(1);
});

it('正文成交却没有更新时只给出提示，报价和意向不会改变库存', () => {
  const before = captureTurnValues();
  const remark = '崔幺娘说：“你要是拧开了，这阀门卖出去，我分你该得的。” 台钳仅出借，不记主角持有。';
  expect(mvuReceipt(before, before, {}, remark)?.checks ?? []).toEqual([]);
  expect(mvuReceipt(before, before, {}, remark+'你卖出蚀刻短刀，收到150乐园币。')?.checks).toHaveLength(1);
  const receipt = mvuReceipt(before, before, {}, '你卖出蚀刻短刀，收到150乐园币。');
  expect(receipt?.checks.join('')).toContain('未发现对应的交易记录');
  expect(receipt?.changes).toEqual([]);
  expect(mvuReceipt(before, before, {}, '你打算出售蚀刻短刀，先问问价。')).toBeUndefined();
  expect(useItems.getState().items).toEqual([blade]);
});

it('最后一卷棉布明确用尽才提示，已扣货、他人消耗、假设和回忆不提示', () => {
  const name = '普通洁净棉布条';
  useItems.setState({ items: [{ ...blade, name, category: '消耗品', equipped: false }] });
  useNpc.getState().upsertNpc('C1', { name: '韩奎', onScene: true });
  const before = captureTurnValues();
  const line = '已取出马甲左胸内暗袋仅剩的一卷普通洁净棉布条将右手背木刺擦伤妥善缠绕系牢，该卷棉布已全部耗用于右手包扎。';
  for (const text of [line, '你用尽随身最后一卷普通洁净棉布条包扎。', '普通洁净棉布条已用完。'])
    expect(mvuReceipt(before, before, {}, text)?.checks).toContain('正文提到使用「' + name + '」，库存数量未变');
  for (const text of ['昨天你用完了普通洁净棉布条。', '韩奎用尽普通洁净棉布条。', '他用完了普通洁净棉布条。',
    '如果伤口裂开，就用尽普通洁净棉布条。', '打算用尽普通洁净棉布条。', line.replace('该卷棉布', '该卷绷带')])
    expect(mvuReceipt(before, before, {}, text)?.checks ?? []).toEqual([]);
  expect(mvuReceipt(before, { ...before, items: [] }, {}, line)?.checks).toEqual([]);
  expect(useItems.getState().items[0].quantity).toBe(1);
});

it('同轮离场不遮掉关系和记忆变动，重复记忆不会再次报告', () => {
  useNpc.getState().upsertNpc('C6', { name: '艾琳', onScene: true, favor: 2, trust: 12, respect: 13 });
  const data = { 在场NPC: { C6: {} } };
  const before = captureTurnValues();
  useNpc.getState().upsertNpc('C6', { onScene: false, favor: 4, trust: 15, respect: 14, motiveNow: '收好物品' });
  const entry = { time: '00:10', location: '当铺', content: '完成委托的细节' };
  useCharacters.getState().appendMemory('C6', entry);
  const after = captureTurnValues();
  expect(mvuReceipt(before, after, data, '')?.changes).toEqual([
    '离场 · 艾琳', '艾琳 · 好感 +2、信任 +3、尊重 +1、当前动机更新、记忆更新',
  ]);
  useCharacters.getState().appendMemory('C6', entry);
  expect(mvuReceipt(after, captureTurnValues(), data, '')).toBeUndefined();
});

it('区分待核对和档案缺项，不提示用户锁定的空字段', () => {
  useNpc.getState().upsertNpc('C1', { name: '叶青', onScene: true, personality: '沉静' });
  useLocks.getState().lock(lkNpcField('C1', 'appearance5'), '');
  const before = captureTurnValues();
  const report = mvuReceipt(before, before, { 在场NPC: { C1: {} } }, '叶青向你道别，离开了酒馆。');
  expect(report?.checks.join('')).toContain('叶青 可能已离开');
  expect(report?.gaps).toEqual(['叶青 · 当前动机']);
  expect(useNpc.getState().npcs.C1.onScene).toBe(true);
});

it('未选行动中的出门与交还不能当作已离场或库存不符', () => {
  useNpc.getState().upsertNpc('C1', { name: '胡管事', onScene: true });
  const before = captureTurnValues();
  const prompt = '胡管事仍在面前看你。\n<small>请选择下一步行动：\n4️⃣ 趁胡管事出门查看台阶，靠近门边。\n你把蚀刻短刀交还胡管事。</small>';
  const data = { 在场NPC: { C1: { 姓名: '胡管事' } }, 背包: { I_B1_01: { 名称: '蚀刻短刀', 数量: 1 } } };
  expect(mvuReceipt(before, before, data, prompt)?.checks ?? []).toEqual([]);
  const after = '胡管事出门查看台阶。<small>一旁风铃作响。</small>';
  expect(mvuReceipt(before, before, data, after)?.checks).toContain('胡管事 可能已离开，档案仍为在场');
});

it('破损时手动穿戴不会挤掉替代武器，修复后可以换回', () => {
  const { updateItem, equipItem } = useItems.getState();
  const spare = { ...blade, id: 'I_B1_02', name: '备用短刀', equipped: false, equipSlot: undefined };
  useItems.setState({ items: [{ ...blade }, spare] });
  const equipped = () => useItems.getState().items.filter(it => it.equipped).map(it => it.id);
  const before = captureTurnValues();
  updateItem(blade.id, { durability: '0/5' });
  expect(equipped()).toEqual([]);
  const report = mvuReceipt(before, captureTurnValues(), {}, '蚀刻短刀的耐久降至零。');
  expect(report?.changes).toEqual(['蚀刻短刀 · 已破损 0/5', '蚀刻短刀 · 已卸下']);
  equipItem(spare.id, 'weapon:main');
  equipItem(blade.id, 'weapon:main');
  expect(equipped()).toEqual([spare.id]);
  updateItem(blade.id, { durability: '3/5' });
  equipItem(blade.id, 'weapon:main');
  expect(equipped()).toEqual([blade.id]);
});

it('六维以实际写入前后值为准，真实直加单列，档案变化仅列字段名', () => {
  const before = captureTurnValues();
  const secret = '不能出现在回执中的内容'.repeat(50);
  const after = { ...before, profile: {
    ...before.profile, attrs: { str: 7, agi: 4, con: 6, int: 3, cha: 9, luck: 7 }, realAttrs: { luck: 1 },
    identity: secret, preParadiseJob: secret, background: secret, imageTags: secret, appearance: secret,
  } };
  const report = mvuReceipt(before, after, {}, '基础力量 +30，获得一段记忆' + secret);
  const changes = report?.changes.join('') ?? '';
  for (const entry of ['力量 +2（5→7）', '敏捷 -1（5→4）', '体质 +1', '智力 -2', '魅力 +4', '幸运 +2', '真实属性直加 · 幸运 +1',
    '主角档案更新 5 项', '身份', '原职业', '背景', '生图提示词', '外观']) expect(changes).toContain(entry);
  expect(changes).not.toMatch(/不能出现|获得一段记忆|30|生物强度/);
  const unchanged = { ...after, profile: { ...after.profile, attrs: { ...after.profile.attrs }, avatar: secret, bioStrength: 'T4' } };
  expect(mvuReceipt(after, unchanged, {}, '你的力量临时增加。')).toBeUndefined();
});

it('开局回执按真实结算结果和可写范围查缺，锁定、已补、系统计算、条件项均不列缺项', () => {
  const before = captureTurnValues();
  useLocks.getState().lock(lkPlayerField('gender'));
  const data = {
    主角档案: { 身份: '', 种族: '', 外貌基底: '', 性格详情: '', 生图提示词: '', 性别: '', 生物强度: '',
      头衔: '', 竞技场排名: '', 原职业: '', 背景: '【开局设定】来历', _锁定: ['种族'], _主角锁定: ['外观'] },
    主角: { 外观: '', 状态: '一切正常' }, 杂项: { _累计回合: 0 },
  };
  const after = { ...before, profile: { ...before.profile, identity: '契约者', background: data.主角档案.背景 } };
  const missing = mvuReceipt(before, after, data, '')?.gaps.join('') ?? '';
  for (const key of ['原职业', '外貌基底', '性格详情', '生图提示词', '背景（仅创角摘要）']) expect(missing).toContain(key);
  expect(missing).not.toMatch(/身份|种族|性别|外观|状态|生物强度|头衔|排名|来历|契约者/);
  const complete = { ...after, profile: { ...after.profile, background: after.profile.background + '【补充背景】其他经历' } };
  expect(mvuReceipt(before, complete, data, '')?.gaps.join('')).not.toContain('背景');
});

it('后续只提示正文涉及的主角缺项，其他人的职业和补丁文本不触发提醒', () => {
  const before = captureTurnValues();
  const data = { 主角档案: { 身份: '', 职业: '', 原职业: '', 背景: '' } };
  expect(mvuReceipt(before, before, data, '店主介绍了自己的职业。你抬起手。<UpdateVariable>你的身份</UpdateVariable>')).toBeUndefined();
  expect(mvuReceipt(before, before, data, '你在入园前曾从事医疗工作。')?.gaps).toEqual(['主角 · 原职业']);
  expect(mvuReceipt(before, before, data, '你入园前的职业是医师。')?.gaps).toEqual(['主角 · 原职业']);
  expect(mvuReceipt(before, before, data, '你的原职业是医师。你已完成转职。')?.gaps).toEqual(['主角 · 职业、原职业']);
  expect(mvuReceipt(before, before, data, '你已完成转职。')?.gaps).toEqual(['主角 · 职业']);
  expect(mvuReceipt(before, before, data, '我看你还差几份潜能，真到了要转职破门那一刻也不够。')).toBeUndefined();
  expect(mvuReceipt(before, before, data, '你的副职业是炼金术。你尚未完成转职。')).toBeUndefined();
  expect(mvuReceipt(before, before, data, '如果你转职成功，才能得到称号。')).toBeUndefined();
  expect(mvuReceipt(before, before, data, '你正式获得了药师职业。')?.gaps).toEqual(['主角 · 职业']);
  expect(mvuReceipt(before, before, data, '你的主职业是剑士。')?.gaps).toEqual(['主角 · 职业']);
  expect(mvuReceipt(before, before, data, '叫卖声闷成一片背景响动；风吹过你的手腕。')).toBeUndefined();
  expect(mvuReceipt(before, before, data, '「可你肩膀薄，做精巧活计出身的？」你没有回答。')).toBeUndefined();
  expect(mvuReceipt(before, before, data, '你是做精巧活计出身的。')?.gaps).toEqual(['主角 · 背景']);
});

it.each(['1. **直接补录背景设定**：明确写出你希望确立的上次交易。', '2、补录背景事实：说明你希望确立的组队缘由。'])('备选操作不代表主角已补充身世 %s', option => {
  const before = captureTurnValues();
  const after = { ...before, profile: { ...before.profile, background: '【开局设定】过去的事' } };
  const data = { 主角档案: { 背景: after.profile.background } };
  expect(mvuReceipt(before, after, data, option)?.gaps ?? []).toEqual([]);
  const confirmed = '你出身于港口的制图世家。\n' + option;
  expect(mvuReceipt(before, after, data, confirmed)?.gaps).toEqual(['主角 · 背景（仅创角摘要）']);
});
