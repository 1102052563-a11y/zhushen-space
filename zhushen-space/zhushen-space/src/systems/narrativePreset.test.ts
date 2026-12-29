import { useNpcEvo } from '../store/npcEvoStore';
import { beforeEach, describe, expect, it } from 'vitest';
import { useMisc, type MiscTask } from '../store/miscStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { DEFAULT_PLAYER_PROFILE, usePlayer } from '../store/playerStore';
import { usePromptOverride } from '../store/promptOverrideStore';
import { useSettings, type TextGenPreset } from '../store/settingsStore';
import { useVariables } from '../store/variableStore';
import { buildNarrativePreset } from './narrativePreset';
import { settlementRating, settlementTasks } from './presetSettlement';
import { calculateSettlementPlan } from './settlementPlan';
import { classifyScene, NarrativeBudget } from './promptBudget';
import { clearSettlementWhitelist, getSettlementWhitelist, setSettlementWhitelist } from './settlementSelection';

const input = { userInput: '问路', worldInfo: '', seedContent: '战斗结束', questKillTierRule: '限阶' };
const task: MiscTask = {
  id: 'T1', name: '寻人', desc: '', reward: '', penalty: '', status: '进行中', addedAt: 1, startTime: '', endTime: '',
  kind: '主线', rings: [{ idx: 1, goal: '回报', status: 'done', rating: 'A' }],
};

describe('正文预设接入本轮状态', () => {
  beforeEach(() => {
    useSettings.setState({ narrativePov: 'off', smartEvolution: true });
    useVariables.setState({ variables: [] });
    usePromptOverride.setState({ overrides: {} });
    usePlayer.setState({ profile: { ...DEFAULT_PLAYER_PROFILE, name: '阿木' } });
    useNpc.setState({ npcs: {} });
    useMisc.setState(useMisc.getInitialState());
    clearSettlementWhitelist();
  });

  it('MVU 在完整与精简提示中替换内置输出协议，切回常规保留预设原文', () => {
    useNpc.setState({ npcs: { C1: { ...defaultNpcRecord('C1'), name: '引路人', onScene: true } } });
    const preset: TextGenPreset = {
      id: 'builtin:travel', name: '内置', builtin: true, regexScripts: [],
      entries: [{ identifier: 'io_law', name: '', content: '末尾追加 <state>。', role: 'system', system_prompt: true, marker: false, enabled: true }],
    };
    for (const budget of [undefined, new NarrativeBudget(classifyScene('fast', input.userInput))]) {
      const { sysPrompt } = buildNarrativePreset({ ...input, mvu: true, budget, preset });
      expect(sysPrompt).toContain('末尾追加 <UpdateVariable>。');
      expect(sysPrompt).not.toMatch(/<(state|upstore|edit|状态结算|演化检查|主角状态输出)>/);
      expect(sysPrompt).toContain('引路人');
    }
    expect(buildNarrativePreset({ ...input, preset }).sysPrompt).toContain('末尾追加 <state>。');
    const previous = useSettings.getState().mvuSeparate;
    try {
      useSettings.setState({ mvuSeparate: true });
      const story = buildNarrativePreset({ ...input, preset, mvu: true }).sysPrompt;
      expect(story).not.toMatch(/<(state|upstore|edit|UpdateVariable)>/i);
      expect(story).toContain('独立请求处理');
      expect(buildNarrativePreset({ ...input, preset }).sysPrompt).toContain('末尾追加 <state>。');
    } finally { useSettings.setState({ mvuSeparate: previous }); }
    preset.entries[0].content = '主角 {{format_message_variable::stat_data.主角.姓名}}';
    expect(buildNarrativePreset({ ...input, preset, mvu: true }).sysSegments[0].content).toBe('主角 阿木');
  });

  it('联合生成消除内置的纯正文限制，自定义内容和预设原件不受影响', () => {
    const content = '你的全部输出都是这部小说的正文。\n你的全部输出都是这部小说的正文本身，绝不在正文之外解释、道歉或请示。';
    const preset: TextGenPreset = {
      id: 'builtin:claude', name: '内置', regexScripts: [],
      entries: [{ identifier: 'core_persona', name: '', content, role: 'system', system_prompt: true, marker: false, enabled: true }],
    };
    const joint = buildNarrativePreset({ ...input, mvu: true, preset }).sysPrompt;
    expect(joint).not.toContain('你的全部输出都是');
    expect(joint).toContain('MVU 更新块');
    expect(buildNarrativePreset({ ...input, preset }).sysPrompt).toContain(content);
    expect(buildNarrativePreset({ ...input, mvu: true, preset: { ...preset, id: 'custom' } }).sysPrompt).toContain(content);
  });

  it('精简 MVU 的正文编号表保留在场伙伴，未召唤宠物只读变量表中的简档', () => {
    useNpc.setState({ npcs: {
      G1: { ...defaultNpcRecord('G1'), name: '月犬', npcTag: '宠物', ownerId: 'B1', onScene: false },
      G2: { ...defaultNpcRecord('G2'), name: '山狼', npcTag: '召唤物', ownerId: 'B1', onScene: true },
      C1: { ...defaultNpcRecord('C1'), name: '石匠', npcTag: '随从', ownerId: 'B1', onScene: true },
    } });
    const prompt = buildNarrativePreset({ ...input, mvu: true }).sysPrompt;
    expect(prompt).toContain('G2=山狼');
    expect(prompt).toContain('C1=石匠');
    expect(prompt).not.toContain('G1=月犬');
    expect(buildNarrativePreset(input).sysPrompt).toContain('G1=月犬');
  });

  it('登场名单只随按剧情演化的 NPC 重点策略启用，自定义同名变量优先', () => {
    const { settings } = useNpcEvo.getState();
    const prompt = () => buildNarrativePreset({ ...input, budget: new NarrativeBudget(classifyScene('balanced', '问路')) }).sysPrompt;
    try {
      useNpcEvo.setState({ settings: { ...settings, enabled: true, strategy: 'A' } });
      expect(prompt()).not.toContain('presence =');
      useNpcEvo.setState({ settings: { ...settings, enabled: true, strategy: 'B' } });
      expect(prompt()).toContain('presence = C1:enter');
      useSettings.setState({ smartEvolution: false });
      expect(prompt()).not.toContain('presence =');
      useSettings.setState({ smartEvolution: true });
      useVariables.getState().upsertDefinition({ key: 'presence', label: '能见度', type: 'number', value: 1, showInStatusBar: false });
      expect(prompt()).not.toContain('presence =');
    } finally { useNpcEvo.setState({ settings }); }
  });

  it('按预设顺序共享宏变量和上轮正文，同一预设再次运行不会沿用上轮变量', () => {
    const preset: TextGenPreset = {
      id: 'custom', name: '自定义', regexScripts: [],
      entries: ['{{setvar::路线::山路}}', '<if seed="战斗">{{user}}/{{char}}/{{lastUserMessage}}/{{getvar::路线}}</if>']
        .map((content, i) => ({ identifier: String(i), name: '', content, role: 'system', system_prompt: false, marker: false, enabled: true })),
    };
    expect(buildNarrativePreset({ ...input, preset }).sysSegments[0].content).toBe('阿木/阿木/问路/山路');
    preset.entries[0].enabled = false;
    expect(buildNarrativePreset({ ...input, preset }).sysSegments[0].content).toBe('阿木/阿木/问路/');
  });

  it('保留自定义覆盖，动态资料靠后，忽略死亡角色，随行宠物沿用原编号', () => {
    usePromptOverride.getState().setOverride('PROSE_BLACKLIST_RULE', '只用短句');
    useMisc.setState({ worldName: '雪山', contractors: { count: 7, note: '守卫' }, worldTier: '三阶' });
    useNpc.setState({ npcs: {
      C1: { ...defaultNpcRecord('C1'), name: '月白|队友', hp: 2, maxHp: 7, maxMp: 8 },
      C2: { ...defaultNpcRecord('C2'), name: '已死', isDead: true },
      G1: { ...defaultNpcRecord('G1'), name: '月犬', npcTag: '宠物', ownerId: 'C1', onScene: false },
    } });

    const budget = new NarrativeBudget(classifyScene('fast', input.userInput));
    const { sysPrompt, sysSegments } = buildNarrativePreset({ ...input, budget });
    expect(sysPrompt).toContain('<演化检查>');
    expect(sysPrompt).toContain('<文风黑名单>\n只用短句\n</文风黑名单>');
    expect(sysPrompt).not.toContain('<剧情大总结>');
    expect(sysPrompt).toContain('月白 当前HP：2/7 当前EP：8/8');
    expect(sysPrompt).toContain('G1=月犬(宠物·主人C1·随行离场)');
    expect(sysPrompt).not.toContain('C2=已死');
    expect(sysSegments.slice(-3).map(s => s.content.split('\n')[0])).toEqual([
      '<在场NPC当前HPEP>', '<在场角色编号表>', '<其他契约者人口>',
    ]);
    useVariables.getState().upsertDefinition({ key: 'evolve', label: '自定义', type: 'number', value: 1, showInStatusBar: false });
    expect(buildNarrativePreset({ ...input, budget }).sysPrompt).not.toContain('<演化检查>');
  });

  it('仅明确结算时注入任务及选定队友，读取名单不消耗勾选结果', () => {
    useMisc.setState({ worldName: '雪山', worldTier: '三阶', tasks: [task] });
    useNpc.setState({ npcs: {
      C1: { ...defaultNpcRecord('C1'), name: '白松', onScene: false, npcTag: '随从' },
      C2: { ...defaultNpcRecord('C2'), name: '蓝雪', npcTag: '随从' },
    } });
    setSettlementWhitelist(['C1']);
    const ordinary = buildNarrativePreset(input);
    expect(ordinary.sysPrompt).not.toContain('<任务世界结算>');
    expect(ordinary.sysPrompt).not.toContain('<本世界结算快照>');
    expect(ordinary.sysPrompt).not.toContain('<本世界结算统计>');
    expect(ordinary.sysPrompt).not.toContain('<演化检查>');
    const { sysSegments } = buildNarrativePreset({ ...input, userInput: '【结算任务】' });
    const tags = sysSegments.map(s => s.content.split('\n')[0]);
    const start = tags.indexOf('<任务世界结算>');
    expect(tags.slice(start, start + 8)).toEqual([
      '<任务世界结算>', '<世界结算思维链>', '<本世界锁定难度>', '<随从队友结算名单>',
      '<本世界结算统计>', '<本世界综合评级建议>', '<本世界结算快照>', '<装备生成总纲>',
    ]);
    expect(sysSegments[start + 3].content).toContain('- 白松');
    expect(sysSegments[start + 3].content).not.toContain('- 蓝雪');
    expect(getSettlementWhitelist()).toEqual(['C1']);
  });

  it('结算前的世界之源为零时保留 0% 和已经完成的主线', () => {
    useMisc.setState({ worldName:'白雾峡湾', worldTier:'一阶', tasks:[{ ...task, rings:[], status:'已完成' }] });
    usePlayer.getState().setProfile({ worldSource:0 });
    const userInput = '【结算任务】';
    const { sysPrompt } = buildNarrativePreset({ ...input, userInput, budget:new NarrativeBudget(classifyScene('fast', userInput)) });
    expect(sysPrompt).toContain('完成主线：1 条');
    expect(sysPrompt).toContain('衍生世界「白雾峡湾」，锁定难度「一阶」，回归前已入账世界之源 0%');
    expect(sysPrompt).toContain('不能仅凭世界之源或评级认定失败');
  });

  it.each([[125,'SS'], [150,'SSS']] as const)('结算提示采用 %i%% 对应的最终档 %s 和单份净额', (worldSource, grade) => {
    const tasks: MiscTask[] = [
      { ...task, status:'已完成', rings:Array.from({length:4}, (_,i)=>({idx:i+1,goal:'目标'+i,status:'done' as const})) },
      { ...task, id:'T2', name:'旧档案', kind:'支线', hiddenQuest:true, status:'已完成', rings:[] },
    ];
    const world = { worldName:'白雾峡湾', worldTier:'一阶', tasks };
    useMisc.setState(world);
    usePlayer.getState().setProfile({ worldSource, tier:'一阶' });
    const plan = calculateSettlementPlan({ ...world, worldSource, playerTier:'一阶' });
    const { sysPrompt } = buildNarrativePreset({ ...input, userInput:'【结算任务】', mvu:true });
    expect(sysPrompt).toContain('只发最终档的奖励');
    expect(sysPrompt).toContain('综合评价 ' + grade + '，不再调整档位');
    expect(sysPrompt).toContain('【本次实际指令净额】乐园币 +' + plan.amount);
    expect(sysPrompt).toContain('通关勋章 ×1');
    expect(sysPrompt.includes('另发世界级宝箱 ×1')).toBe(grade==='SSS');
  });

  it('强制回归保留所属乐园、当前必选环失败条款和豁免，首次请求只出现未验收提示', () => {
    useMisc.setState({ worldName:'白沙港', tasks:[{ ...task, status:'进行中', penalty:'旧约',
      rings:[{ idx:1, goal:'找到铜矿', status:'active', penalty:'强制采矿两日，持通行证豁免' }] }] });
    usePlayer.getState().setProfile({ homeParadise:'天启乐园', worldSource:75 });
    const initial = buildNarrativePreset({ ...input, userInput:'【结算任务】' }).sysPrompt;
    expect(initial).toContain('本次所属乐园「天启乐园」');
    expect(initial).toContain('原失败条款「强制采矿两日，持通行证豁免」');
    expect(initial).toContain('先提示确认回归，暂不发奖');
    expect(initial).not.toContain('全属性-50%');
    const forced = buildNarrativePreset({ ...input, userInput:'确认回归' }).sysPrompt;
    expect(forced).toContain('已确认强行回归，按 E 级零收益处理');
    expect(forced).toContain('强制采矿两日，持通行证豁免');
  });

  it('没有已完成任务且结算模板被替换时仍固定小数累计值', () => {
    usePromptOverride.getState().setOverride('WORLD_SETTLEMENT_RULE', '沿用自定义结算模板');
    useMisc.setState({ worldName:'雨港', worldTier:'二阶', tasks:[], archivedTasks:[] });
    usePlayer.getState().setProfile({ worldSource:17.5 });
    const { sysPrompt } = buildNarrativePreset({ ...input, userInput:'确认回归' });
    usePlayer.getState().setProfile({ worldSource:0 });
    expect(sysPrompt).toContain('沿用自定义结算模板');
    expect(sysPrompt).not.toContain('<本世界结算统计>');
    expect(sysPrompt).toContain('回归前已入账世界之源 17.5%');
  });

  it('沉浸档只省去明确否定的装备操作，保留交战、正向操作、原始档和自定义总纲', () => {
    const social = '我不买装备，先向老板问路。';
    const assemble = (userInput: string, previous = '', original = false) => {
      const budget = new NarrativeBudget(classifyScene(original ? 'original' : 'immersive', userInput, previous));
      return buildNarrativePreset({ ...input, userInput, mvu: true, budget }).sysPrompt;
    };
    expect(assemble(social)).not.toContain('<装备生成总纲>');
    for (const action of ['我不买装备，改为修理装备。', '我不买装备，先开箱。', '【结算任务】', '查看装备', '我不买装备，先问问价格。'])
      expect(assemble(action)).toContain('<装备生成总纲>');
    expect(assemble(social, '敌人正在围攻。')).toContain('<装备生成总纲>');
    expect(assemble(social, '', true)).toContain('<装备生成总纲>');
    usePromptOverride.getState().setOverride('EQUIP_CODEX', '手写装备规则');
    expect(assemble(social)).toContain('手写装备规则');
  });

  it('乐园与高阶角色不附加任务世界和低阶限制', () => {
    useMisc.setState({ worldName: '轮回乐园' });
    usePlayer.getState().setProfile({ tier: '五阶', level: 42 });
    const { sysPrompt } = buildNarrativePreset(input);
    expect(sysPrompt).not.toMatch(/<(四阶前禁真实属性|五阶前禁深渊|土著不知契约者|当地货币报酬)>/);
  });
});

describe('结算资料', () => {
  it('同根地点出现时间漂移时保留任务，排除旧世界和枢纽，未完成的可选环不影响主线计数', () => {
    const archived = { ...task, kind: '支线' as const, status: '已完成', rings: [], settledAt: 1 };
    const result = settlementTasks({
      worldName: '雪山·北门', lastWorldSettleAt: 5,
      tasks: [{ ...task, rings: [...task.rings!, { idx: 2, goal: '贪婪', status: 'planned', optional: true }] }],
      archivedTasks: [
        { ...archived, name: '归档', worldName: '雪山·南门' },
        { ...archived, name: '旧局', worldName: '平原' },
        { ...archived, name: '枢纽', worldName: '专属房间', settledAt: 6 },
        { ...archived, name: '失败', worldName: '雪山', status: '放弃' },
      ],
    });
    expect(result?.done.map(t => t.name)).toEqual(['寻人', '归档', '失败']);
    expect(result?.summary).toContain('1（主线）＋ 1（支线）');
    expect(result?.summary).toContain('失败/放弃（不计入完成数）：1 条');
  });

  it('统计和评分均包含第 41 条之后的任务，跳过的可选环不计分或发奖', () => {
    const tasks = Array.from({ length: 45 }, (_, i) => ({ ...task, id: 'T_' + (i + 1) }));
    const result = settlementTasks({ tasks, archivedTasks: [], worldName: '雪山', lastWorldSettleAt: 0 });
    expect(result?.done.length).toBe(45);
    expect(result?.summary).toContain('45（主线）');
    expect(result?.summary).toContain('T_45｜');
    const plan = calculateSettlementPlan({ worldName:'雪山', worldTier:'一阶', playerTier:'一阶', worldSource:55,
      tasks: [{ ...task, status:'已完成', rings: [
      { idx: 1, goal: '进入', status: 'done', rating: 'A', optional: true },
      { idx: 2, goal: '寻找', status: 'skipped', rating: 'B', optional: true, reward:'乐园币 +400' },
    ] }] });
    const rating = settlementRating(plan);
    expect(rating).toContain('已达成 1 环');
    expect(rating).toContain('贪婪 1 环');
    expect(rating).toContain('综合评价 S-');
    expect(rating).not.toContain('以 B 为基准');
    expect(plan.greedDone).toBe(1);
    expect(plan.promises).toEqual([]);
  });
});
