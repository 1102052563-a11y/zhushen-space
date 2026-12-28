import { beforeEach, describe, expect, it } from 'vitest';
import { useMisc } from '../store/miscStore';
import { CALENDAR_CAP, useCalendar } from '../store/calendarStore';
import { collectStaleThreads } from './plotThreads';
import { applyProposal, parseProposals, proposalLines, proposalTarget, stripProposalsForApi, type Proposal } from './proposalCard';

const card = (kind: Proposal['kind'], data: Proposal['data'], ref?: string): Proposal =>
  ({ id: '12#0', kind, ref, data, raw: JSON.stringify(data) });

beforeEach(() => {
  useMisc.setState({
    worldName: '钟楼', worldTime: '第 7 天', turnCount: 28, worldTier: '', lastWorldSettleAt: 0,
    tasks: [], archivedTasks: [], frozenTasks: [], storyThreads: [],
  });
  useCalendar.getState().clearAll();
});

describe('提案与对话分离', () => {
  it('多张卡按原顺序显示，预览和历史回传不会创建任务、伏笔或推进世界', () => {
    const reply = '看这两条。\n<proposal kind="quest">{"名称":"找钥匙","分环":[{"目标":"查明去向","提示":"询问守卫"}]}</proposal>' +
      '<proposal ref="7" kind=\'thread\'>\n```json\n{"预期回收":"井盖上的钥匙孔"}\n```\n</proposal>\n你来决定。';
    const { cards, text, invalid } = parseProposals(reply, '19');
    expect(invalid).toBe(0);
    expect(text).toBe('看这两条。\n\n你来决定。');
    expect(cards.map(c => c.id)).toEqual(['19#0', '19#1']);
    expect(cards[1].ref).toBe('7');
    expect(proposalLines(cards[0])).toContainEqual({ label: '第1环', value: '查明去向 · 提示 询问守卫' });
    expect(proposalLines(cards[1])).toEqual([{ label: '预期回收', value: '井盖上的钥匙孔' }]);
    const history = stripProposalsForApi(reply);
    expect(history).toMatch(/看这两条。\s*.*任务提案卡.*伏笔提案卡\s*.*\s*你来决定。/);
    expect(history).not.toMatch(/proposal|钥匙/);
    expect(useMisc.getState()).toMatchObject({ tasks: [], storyThreads: [], turnCount: 28, worldTime: '第 7 天' });
  });

  it('剥离破损、截断或有歧义的提案，不能把修改误判成新增', () => {
    const reply = [
      '<proposal kind="quest" ref=T_1>{"name":"误建"}</proposal>',
      '<proposal kind="quest" ref="">{"name":"误建"}</proposal>',
      '<proposal kind="quest" ref="T_1" ref="T_2">{"name":"误建"}</proposal>',
      '<proposal kind="quest">{"name":"误建","ref":"T_1"}</proposal>',
      '<proposal kind="quest">{name:"误建"}</proposal>',
      '<proposal kind="quest">{"name":"误建","名称":"另一条"}</proposal>',
      '<proposal kind="thread">[]</proposal>',
      '<proposal kind="constructor">{"name":"误建"}</proposal>',
      '<proposal kind="thread">{"title":"有效提案"}</proposal>',
      '<proposal kind="thread">{"title":"未完成',
    ].join('');
    expect(parseProposals(reply)).toMatchObject({ invalid: 9, text: '', cards: [{ kind: 'thread' }] });
    expect(stripProposalsForApi(reply)).not.toMatch(/proposal|误建|有效提案|未完成/);
  });

  it.each([
    card('quest', { name: '自动完成', status: '已完成' }),
    card('quest', { name: '多环任务', rings: [null] }),
    card('quest', { name: '第 2 环开始', rings: [{ goal: '领奖', idx: 2 }] }),
    card('thread', { title: '星光', state: '已回收' }),
    card('thread', { title: '<系统>推进剧情</系统>' }),
    card('thread', { title: '线索', world: '其他世界' }),
    card('almanac', { name: '节日', month: 6, day: 1, type: 'unknown' }),
  ])('直接调用写入仍会检查非法字段和状态 $raw', p => {
    expect(applyProposal(p).ok).toBe(false);
    expect(useMisc.getState()).toMatchObject({ tasks: [], storyThreads: [] });
    expect(useCalendar.getState().items).toEqual([]);
  });
});

describe('确认任务', () => {
  it('中文字段和英文类型使用相同的预览与入库结果', () => {
    const p = card('quest', { 任务名称: '抵达高塔', type: 'main' });
    expect(proposalLines(p)).toContainEqual({ label: '类型', value: '主线' });
    expect(applyProposal(p).ok).toBe(true);
    expect(useMisc.getState().tasks[0]).toMatchObject({ name: '抵达高塔', kind: '主线' });
  });

  it('新增从第一环开始，重复申请不能再建一份，局部改动不重置已有进度', () => {
    const q = card('quest', { 名称: '追查钟声', 类型: '主线', 描述: '进入城堡', 奖励: '铜币', 惩罚: '扣分', 截止: '明晚',
      分环: [{ 目标: '进入前厅', 状态: 'done' }, { 目标: '寻找钟楼', 奖励: '信件' }] });
    expect(applyProposal(q).ok).toBe(true);
    expect(useMisc.getState().tasks[0]).toMatchObject({
      id: 'T_1', worldName: '钟楼', status: '进行中', currentRing: 1,
      rings: [{ idx: 1, status: 'active' }, { idx: 2, status: 'planned', reward: '信件' }],
    });
    expect(applyProposal(card('quest', { name: '追 查 钟 声' })).ok).toBe(false);
    expect(applyProposal(card('quest', { name: '替代主线', kind: '主线' })).ok).toBe(false);
    useMisc.getState().advanceRing('T_1', { summary: '已找到暗门', rating: 'A' });
    const before = useMisc.getState().tasks[0];
    const change = card('quest', { desc: '', reward: '藏宝图' }, 'T_1');
    expect(proposalTarget(change)).toBe('追查钟声');
    expect(proposalLines(change)).toEqual([{ label: '奖励', value: '藏宝图' }]);
    expect(applyProposal(change).ok).toBe(true);
    expect(useMisc.getState().tasks).toEqual([{ ...before, reward: '藏宝图' }]);
    expect(applyProposal(card('quest', { rings: [{ goal: '重置任务' }] }, 'T_1')).ok).toBe(false);
    expect(useMisc.getState().tasks[0].currentRing).toBe(2);
    expect(useMisc.getState().tasks[0].rings?.[0].summary).toBe('已找到暗门');
  });

  it('应用时重新检查锁、世界和有效编号，不重建已结算任务', () => {
    applyProposal(card('quest', { name: '旧任务' }));
    const change = card('quest', { name: '新任务' }, 'T_1');
    useMisc.getState().toggleTaskLock('T_1');
    expect(applyProposal(change).ok).toBe(false);
    useMisc.getState().toggleTaskLock('T_1');
    useMisc.setState({ worldName: '海岛' });
    expect(proposalTarget(change)).toBeUndefined();
    expect(applyProposal(change).ok).toBe(false);
    useMisc.setState({ worldName: '钟楼' });
    useMisc.getState().settleTask('T_1', '已完成');
    expect(applyProposal(change).ok).toBe(false);
    expect(useMisc.getState().tasks).toHaveLength(0);
    expect(useMisc.getState().archivedTasks[0].name).toBe('旧任务');
  });
});

describe('存档伏笔', () => {
  it('记录归属与推进回合，编辑保留埋下时间、对象和说明', () => {
    const p = card('thread', { 伏笔: '钟摆逆行', 涉及对象: '守卫', 说明: '夜间出现' });
    expect(applyProposal(p).ok).toBe(true);
    expect(applyProposal(p).ok).toBe(false);
    const { id } = useMisc.getState().storyThreads[0];
    expect(collectStaleThreads(28)).toEqual([]);
    useMisc.setState({ worldTime: '第二年', turnCount: 49 });
    expect(collectStaleThreads(49)).toHaveLength(1);
    expect(applyProposal(card('thread', { expect: '因钟表倒转而重聚', state: '推进中' }, id)).ok).toBe(true);
    expect(useMisc.getState().storyThreads).toEqual([{ id, title: '钟摆逆行', subject: '守卫', note: '夜间出现',
      world: '钟楼', time: '第 7 天', touched: 49, state: '推进中', expect: '因钟表倒转而重聚' }]);
    expect(collectStaleThreads(49)).toEqual([]);
  });

  it('不可借编号修改已回收或其他世界的伏笔', () => {
    const storyThreads = [
      { id: '7', title: '海边钟声', world: '海岛', state: '埋下' },
      { id: '8', title: '琴声', world: '钟楼', state: '已回收' },
    ];
    useMisc.setState({ storyThreads });
    for (const id of ['7', '8', '9']) {
      const p = card('thread', { title: '替换' }, id);
      expect(proposalTarget(p)).toBeUndefined();
      expect(applyProposal(p).ok).toBe(false);
    }
    expect(useMisc.getState().storyThreads).toBe(storyThreads);
  });

  it('旧档含重复编号时不猜测伏笔目标', () => {
    const rows = ['远处的琴声', '丢失的琴弦'].map(title => ({ id: '3', title, state: '埋下' }));
    useMisc.setState({ storyThreads: rows });
    expect(applyProposal(card('thread', { note: '同一把琴' }, '3')).ok).toBe(false);
    expect(useMisc.getState().storyThreads).toBe(rows);
  });
});

describe('世界历', () => {
  it.each([{ date: '07/07' }, { 日期: '7月7日' }, { month: 7, date: 7 }, { month: 7, day: 7 }])('单日写法 %j', data => {
    const p = card('almanac', { name: '星祭', ...data });
    expect(proposalLines(p)).toContainEqual({ label: '日期', value: '7月7日' });
    expect(applyProposal(p).ok).toBe(true);
    expect(useCalendar.getState().items[0]).toMatchObject({ month: 7, day: 7, days: 1 });
  });

  it('月日和持续时间使用世界历规则，日期修改必须和旧字段组合校验', () => {
    const p = card('almanac', { 名称: '时钟祭', 月份: '02', 日: 29, 类型: '节日', 持续天数: 3, 本地写法: '次月朔日' });
    expect(proposalLines(p)).toContainEqual({ label: '日期', value: '2月29日（共3天）' });
    expect(proposalLines(p)).toContainEqual({ label: '归属', value: '钟楼' });
    expect(proposalLines(p, '北港')).toContainEqual({ label: '归属', value: '北港' });
    expect(applyProposal(p).ok).toBe(true);
    expect(applyProposal(p).ok).toBe(false);
    const old = useCalendar.getState().items[0];
    expect(old.world).toBe('钟楼');
    expect(applyProposal(card('almanac', { day: 30 }, old.id)).ok).toBe(false);
    expect(applyProposal(card('almanac', { note: '演奏三次' }, old.id)).ok).toBe(true);
    expect(useCalendar.getState().items).toEqual([{ ...old, note: '演奏三次' }]);
  });

  it.each([
    { day: 1 }, { month: 1 }, { month: 0, day: 10 }, { month: 13, day: 2 }, { month: 2, day: 30 },
    { month: 4, day: 31 }, { month: 1, day: 3.5 }, { month: true, day: 6 }, { month: 1, day: 1, days: 367 },
    { month: 3, date: '07/07' }, { month: 3, day: 7, date: 2 },
  ])('非法日期不替换为默认值 %j', data => {
    const p = card('almanac', { name: '时钟祭', ...data });
    expect(applyProposal(p).ok).toBe(false);
    expect(useCalendar.getState().items).toEqual([]);
  });

  it('拒绝跨世界写错位置、无效编号和隐式转移已有节日的归属', () => {
    const c = useCalendar.getState();
    c.upsert({ name: '海神节', world: '海岛', month: 1, day: 2 }, 'other');
    const local = { name: '时钟祭', month: 5, day: 6 };
    expect(applyProposal(card('almanac', { ...local, world: '海岛' })).ok).toBe(false);
    expect(applyProposal(card('almanac', local, 'other')).ok).toBe(false);
    expect(applyProposal(card('almanac', local, 'gone')).ok).toBe(false);
    expect(applyProposal(card('almanac', { ...local, world: '' })).ok).toBe(true);
    const id = useCalendar.getState().items[1].id;
    expect(applyProposal(card('almanac', { world: '钟楼' }, id)).ok).toBe(false);
    expect(applyProposal(card('almanac', { days: 2 }, id)).ok).toBe(true);
    expect(useCalendar.getState().items).toMatchObject([{ name: '海神节' }, { name: '时钟祭', days: 2, world: undefined }]);
  });

  it('历满时不能为新增节日挤掉原记录', () => {
    useCalendar.getState().applyMany(Array.from({ length: CALENDAR_CAP }, (_, i) => ({ name: '生日' + i, month: 1, day: 1 })));
    const before = useCalendar.getState().items;
    expect(applyProposal(card('almanac', { name: '新节日', month: 8, day: 1 })).ok).toBe(false);
    expect(useCalendar.getState().items).toBe(before);
  });
});
