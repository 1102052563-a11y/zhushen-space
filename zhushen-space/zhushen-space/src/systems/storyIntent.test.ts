import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectStoryIntents as detect } from './storyIntent';
import { classifyStoryAI } from './storyIntentAI';
import { previewStory } from './storyEngine';
import { TABLE_SKILLS, previewTable, tableSkill } from './tableRules';
import { apiChatFallback } from './apiChat';

const config = vi.hoisted(() => ({
  modelId: 'test', apiKey: 'test', baseUrl: 'https://example.invalid', temperature: 0.2, topP: 1, maxTokens: 800,
}));
vi.mock('./apiChat', () => ({ apiChatFallback: vi.fn() }));
vi.mock('../store/diceStore', () => ({ useDice: { getState: () => ({ diceUseSharedApi: true }) } }));
vi.mock('../store/settingsStore', () => ({
  useSettings: { getState: () => ({ apiRoutes: { dice: ['test'] } }) },
  resolveApiChain: () => [config],
}));
vi.mock('./generationDiagnostics', () => ({ generationScope: () => ({ watch: (value: unknown) => value, fail: vi.fn() }) }));

describe('本地行动与场景', () => {
  it.each(['挥手致意', '我不攻击', '他问我“怎么撬锁？”', '我没有尝试撬锁', '我不会潜行 🎲[敏捷·困难]', '如果我攻击商人呢？', '挥手 🎲[力量·简单]',
    '【战斗结果】我攻击了敌人', '【结束世界】砍价', '开锁已结算并写入面板', '<检定结果>砍价</检定结果>'])('%s 不新掷骰', text => {
    expect(detect(text, '我刚才撬锁了')).toEqual([]);
  });
  it('大厅合金地面不提高调查难度，强行撞开合金门仍然困难', () => {
    expect(detect('我只检查轮槽的擦痕、铜片端子和线束','冷白的光照在空荡的合金板上。')[0])
      .toMatchObject({ skill:'调查', difficulty:'普通' });
    expect(detect('我撞开合金大门')[0]).toMatchObject({skill:'蛮力',difficulty:'困难'});
  });
  it('一个目标只判一次，已知动作优先于标签，自述轻松不改难度', () => {
    const base = detect('我向商人砍价');
    expect(base).toHaveLength(1);
    expect(base[0]).toMatchObject({ attr: 'cha', skill: '谈判', difficulty: '普通' });
    expect(detect('我向商人砍价 🎲[力量·简单]')).toEqual(base);
    expect(detect('我不攻击，而是轻松砍价')[0]).toMatchObject({ attr: 'cha', difficulty: '普通' });
    expect(detect('趁夜翻墙，潜入仓库').map(x => x.skill)).toEqual(['潜行']);
    expect(detect('摇动指针 🎲[敏捷·困难]')[0]).toMatchObject({ attr: 'agi', difficulty: '困难' });
  });
  it('最多两项，每项分别判断局部障碍', () => {
    expect(detect('先撬开精密门锁，再向商人砍价，然后追踪逃犯').map(x => [x.skill, x.difficulty]))
      .toEqual([['开锁', '困难'], ['谈判', '普通']]);
    expect(detect('我撬开门锁，再潜入仓库').map(i=>i.skill)).toEqual(['开锁']);
    expect(detect('我潜入仓库，然后搜查里面的箱子').map(i=>i.skill)).toEqual(['潜行']);
    expect(detect('我先撬左边的锁，再撬右边的锁')).toHaveLength(2);
  });
  it('根据道具、环境和态度评估', () => {
    expect(detect('我撬锁', '锁芯很精密，手边有开锁工具。')[0]).toMatchObject({ attr: 'agi', skill: '开锁', difficulty: '困难', advantage: '开锁工具' });
    expect(detect('趁夜色穿重甲潜行')[0]).toMatchObject({ advantage: '夜色', disadvantage: '重甲' });
    expect(detect('我说服守卫放行', '守卫态度友好')[0].difficulty).toBe('简单');
    expect(detect('我说服守卫放行', '守卫非常警惕')[0].difficulty).toBe('困难');
    expect(detect('我向商人砍价', '你有一张同行的低价单')[0].advantage).toBe('低价单');
  });
  it('对条件的否定不能反过来成为优势或硬阻断', () => {
    expect(detect('撬锁', '你没有专业开锁工具')[0].advantage).toBeUndefined();
    expect(detect('我向商人砍价', '这里不是一口价')[0].kind).toBe('check');
    expect(detect('说服守卫', '守卫态度不友好')[0].difficulty).toBe('困难');
    expect(detect('五阶的我制服守卫')[0].targetTier).toBeUndefined();
    expect(detect('趁夜翻墙，潜入仓库')[0].advantage).toBe('趁夜');
  });
  it.each([
    ['推开门', '', 'pass'], ['推开门', '守卫正在警戒', 'check'],
    ['我出示对应的通行证', '', 'pass'], ['用钥匙开门', '', 'pass'],
    ['我用撬针开锁', '这是魔法封印', 'blocked'], ['我徒手撕裂空间', '', 'blocked'],
    ['砍价', '对方无权改价', 'blocked'], ['砍价', '一口价', 'blocked'], ['砍价', '固定价格', 'blocked'],
    ['我屏息冲过毒雾', '免疫毒素', 'pass'], ['我抵抗毒素', '无法免疫毒素', 'save'],
    ['挥剑攻击敌人', '', 'external'], ['强化武器', '', 'external'],
  ])('%s 遇到「%s」时为 %s', (text, scene, kind) => {
    expect(detect(text, scene)[0]?.kind).toBe(kind);
  });
  it.each([
    ['毒雾涌来，我屏息硬扛', 'con', '抗毒'], ['我躲开落石', 'agi', '闪避'], ['我抵抗精神冲击', 'int', '意志'],
  ])('应对直接危险 %s', (text, attr, skill) => {
    expect(detect(text)).toHaveLength(1);
    expect(detect(text)[0]).toMatchObject({ kind: 'save', attr, skill });
  });
  it('高阶可直接撞开普通木门，阶差不替代说服', () => {
    const actor = { tier: '五阶', features: [], attrs: { str: 20, agi: 20, con: 20, int: 20, cha: 20, luck: 20 } };
    expect(previewStory(detect('撞开普通木门')[0], actor)).toMatchObject({ outcome: '直接成功', dice: [] });
    expect(detect('制服一阶守卫')[0]).toMatchObject({ physical: true, targetTier: '一阶' });
    expect(previewStory(detect('说服一阶守卫')[0], actor).outcome).toBe('pending');
  });
});

describe('本地 D20 技能、危险与交涉', () => {
  const actor = { tier: '一阶', features: [], attrs: { str: 10, agi: 10, con: 10, int: 10, cha: 10, luck: 10 } };
  it('全部标准技能都可按名称声明，六种豁免不会被场景词覆盖', () => {
    for (const [skill, ability] of Object.entries(TABLE_SKILLS)) {
      const list = detect('我进行' + skill + '检定');
      expect(list).toHaveLength(1);
      expect(tableSkill(list[0])).toEqual({ skill, ability });
    }
    for (const name of ['力量', '敏捷', '体质', '智力', '感知', '魅力']) {
      const action = detect('进行' + name + '豁免以抵御幻觉')[0];
      expect(action.kind).toBe('save');
      expect(tableSkill(action).skill).toBe(name + '豁免');
    }
  });
  it.each([
    ['我攀爬峭壁', '运动'], ['我在钢索上保持平衡', '特技'], ['我用撬针开锁', '巧手'], ['我潜入塔楼', '隐匿'],
    ['我尝试解读奥术符文', '奥秘'], ['我考证石碑的年代', '历史'], ['我搜索藏匿的账本', '调查'],
    ['我辨认野生蘑菇', '自然'], ['我辨认教派的圣徽', '宗教'], ['我安抚受惊的马', '驯兽'],
    ['我判断掌柜是否在说谎', '洞悉'], ['我替伤员止血', '医药'], ['我侧耳倾听门后脚步', '察觉'], ['我寻找水源', '求生'],
    ['我冒充商队成员', '欺瞒'], ['我恐吓强盗', '威吓'], ['我上台表演', '表演'], ['我游说守卫', '游说'],
  ])('%s 对应 %s', (text, skill) => {
    const list = detect(text);
    expect(list).toHaveLength(1);
    expect(tableSkill(list[0]).skill).toBe(skill);
  });
  it.each([
    ['我抵御狂风', '力量'], ['我躲开落石', '敏捷'], ['我抵抗毒雾', '体质'], ['我抵抗幻术', '智力'],
    ['我对抗魅惑', '感知'], ['我抗拒放逐术', '魅力'],
  ])('%s 根据危险选择 %s 豁免', (text, name) => {
    expect(tableSkill(detect(text)[0]).skill).toBe(name + '豁免');
  });
  it.each(['察觉', '调查', '洞悉'])('被动%s 不进行主动掷骰', skill => {
    const action = detect('依靠被动' + skill + '发现异常')[0];
    expect(previewTable(action, actor)).toMatchObject({ passive: true, skill, dice: [], total: 10 });
  });
  it.each(['与领主进行关键交涉', '向商会提出结盟', '审讯俘虏', '进行重要谈判'])('%s 会开启长交涉', text => {
    expect(previewTable(detect(text)[0], actor).social?.kind).toBe('long');
  });
  it.each(['与领主交涉，承诺保护领民', '以保护领民为筹码，与领主交涉', '我游说领主：“保护领民，不惜攻击强敌。”'])(
    '保留交涉的实际论点，不重复检定引文中的动作 %s', text => {
      const rows = detect(text);
      expect(rows).toHaveLength(1);
      expect(previewTable(rows[0], actor).social?.hitMotive).toBe(true);
    });
  it('交涉后半句踩中底线仍算同一论点', () => {
    const rows = detect('我说服领主，威胁领地的安全');
    expect(rows).toHaveLength(1);
    expect(previewTable(rows[0], actor).social?.hitTaboo).toBe(true);
  });
  it.each(['按原价购买开锁工具', '我付钱买下潜行药剂', '我老实支付 10 金币过路费', '我直接妥协',
    '请问感知豁免如何检定', '我随手翻阅历史书', '我不打算审讯俘虏', '我不再进行力量豁免', '我自然地挥手告别'])(
    '%s 不产生额外检定', text => expect(detect(text)).toEqual([]));
  it('伪装付款或交易后另有行动时仍判断真实风险', () => {
    expect(tableSkill(detect('我假装付钱')[0]).skill).toBe('欺瞒');
    expect(detect('我按原价付款，然后潜入仓库').map(x => x.skill)).toEqual(['潜行']);
  });
});

describe('可选 AI 只分析动作', () => {
  const api = vi.mocked(apiChatFallback);
  const row = { action: '挪动烛台引开哨兵', kind: 'check', attr: 'agi', difficulty: '普通', skill: '潜行',
    good: '避开哨兵', bad: '被发现', cost: '避开哨兵，但烛台的位置暴露有人来过', reason: '哨兵正在巡逻', advantage: '夜色' };
  function answer(value: unknown) {
    api.mockResolvedValueOnce({ api: config, content: JSON.stringify(value) });
    return classifyStoryAI(row.action, '夜色下哨兵巡逻', '有人协助');
  }
  afterEach(() => {
    api.mockReset();
    config.apiKey = 'test';
    vi.useRealTimers();
  });
  it('没有命中本地关键词也能识别，保留明确代价并限制调用参数', async () => {
    expect(detect(row.action)).toEqual([]);
    expect(await answer({ intents: [row] })).toMatchObject([row]);
    expect(api.mock.calls[0][2]).toMatchObject({ timeoutMs: 8000, extra: { temperature: 0.1 }, requireContent: true });
  });
  it('未配置、已生成战报均不发请求', async () => {
    expect(await classifyStoryAI('按原价购买开锁工具', '', '')).toEqual([]);
    expect(await classifyStoryAI('我使用被动察觉', '', '')).toBeNull();
    expect(await classifyStoryAI('感知豁免', '', '')).toBeNull();
    config.apiKey = '';
    vi.useFakeTimers();
    const schedule = vi.spyOn(globalThis, 'setTimeout');
    expect(await classifyStoryAI('撬锁', '', '')).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
    schedule.mockRestore();
    expect(await classifyStoryAI('【战斗结果】攻击', '', '')).toEqual([]);
    expect(api).not.toHaveBeenCalled();
  });
  it('冲突、伪造动作、非法枚举或缺少字段回退本地，空列表才表示明确无需检定', async () => {
    for (const change of [{ roll: 20 }, { success: true }, { modifier: 99 }, { attr: '心灵' }, { skill: '刀术' },
      { difficulty: '随便' }, { action: '偷潜行者的宝石' }, { kind: 'pass' }, { bad: '' }])
      expect(await answer({ intents: [{ ...row, ...change }] })).toBeNull();
    expect(await answer({})).toBeNull();
    expect(await answer({ intents: [] })).toEqual([]);
  });
  it('重复意图去重，缺乏原文支持的优劣势不进入判定', async () => {
    const result = await answer({ intents: [{ ...row, advantage: '隐身术' }, row] });
    expect(result).toHaveLength(1);
    expect(result?.[0].advantage).toBeUndefined();
  });
  it('请求失败、回复损坏或超时都回退本地', async () => {
    api.mockRejectedValueOnce(new Error('断线'));
    expect(await classifyStoryAI('撬锁', '', '')).toBeNull();
    api.mockResolvedValueOnce({ api: config, content: '无法分类' });
    expect(await classifyStoryAI('撬锁', '', '')).toBeNull();
    vi.useFakeTimers();
    api.mockImplementationOnce((_a, _b, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('超时')));
    }));
    const request = classifyStoryAI('撬锁', '', '');
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await request).toBeNull();
  });
});

describe('医疗用品与实际施救', () => {
  it.each([
    '请他介绍一种可带入下一衍生世界的一阶普通止血绷带',
    '我问老板一卷止血绷带多少钱',
    '我买两卷止血绷带和一个急救包',
    '我向摊主出售解毒药、止血带和缝合针',
    '把一阶止血绷带收进背包',
    '我拿出止血绷带展示给他看',
    '我拿出急救包但不进行急救',
    '我不用止血绷带包扎伤口',
    '我不止血只拿出绷带',
    '我不打算攻击伤员',
    '我问他怎么使用止血绷带',
  ])('纯物品交互或未施救时不判医疗 %s', input => {
    expect(detect(input, '旁边有一个受伤的队友。')).toEqual([]);
  });
  it.each([
    '我替伤员止血',
    '我拿出止血绷带给他止血',
    '我用止血绷带包扎伤口',
    '我使用一卷止血绷带',
    '我给自己服用解毒药剂',
    '我不缝合先替他止血',
    '我不打算缝合但先给他止血',
    '我没有止血绷带就徒手帮他止血',
    '我拒绝抢救他改为给队友解毒',
    '我不买止血绷带，直接按压伤口止血',
  ])('保留真实施救 %s', input => {
    expect(detect(input).map(x => x.skill)).toEqual(['医疗']);
  });
  it('只为实际施救判一次，保留急救包工具优势', () => {
    const result = detect('我拿出急救包，再用急救包替他止血');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ skill: '医疗', action: '再用急救包替他止血', advantage: '急救包' });
  });
  it('买绷带时砍价仍要谈判', () => {
    expect(detect('我向摊主砍价买止血绷带').map(x => x.skill)).toEqual(['谈判']);
  });
});

describe('开门潜行判定', () => {
  it('侧账房上轮的静寂无声不会让按约开门领工钱触发检定', () => {
    const scene = '他往后靠回方木凳上，双脚平踏在冰凉坚硬的青石地板上，左手自然搭在左膝，缠着三层干爽洁白细棉布的右手手背朝上平搁在右腿面。高窗外最后几记封门晚钟的沉闷余音正一点点沉入浓黑翻涌的峡湾寒雾深处，昏暗下来的侧账房里静寂无声，唯有账台正中那叠新画好乌黑细格的粗黄毛边草表，在暮色微光下铺展得平平整整。';
    const input = '我按约待在侧账房，等到申时末。听到有人叫门就先隔门核明来人身份，确认是韩奎才开门请他查验桌上的四张草表和两张记筹窄单。按他交代的章程核对今天工钱，实际拿到手才验钱签收，把收到的工钱和原有零钱合拢收好，顺便问明早开秤的时辰。';
    expect(detect(input, scene)).toEqual([]);
    expect(detect('我用钥匙开门', scene)[0]).toMatchObject({ kind: 'pass' });
  });
  it.each([
    '为了不惊动屋里的人，我用钥匙开门',
    '为了不惊动屋里的人，拿出钥匙，用钥匙开门',
    '我悄悄用钥匙开门',
    '我无声地推开门',
  ])('保留本轮潜行意图 %s', input => {
    expect(detect(input, '门外无人看守。')[0]).toMatchObject({ kind: 'check', skill: '潜行' });
  });
  it('虚掩的门不能免除已声明的潜行检定', () => {
    expect(detect('我潜行开门', '门虚掩着')[0]).toMatchObject({ kind: 'check', skill: '潜行' });
  });
  it.each([
    '屋里静寂无声，我用钥匙开门',
    '屋里静寂无声，我等到约定的时辰，用钥匙开门',
    '为了不惊动屋里的人先放下包裹，我等到大家都起床，用钥匙开门',
  ])('环境与无关的先前动作不影响开门 %s', input => {
    expect(detect(input)[0]).toMatchObject({ kind: 'pass' });
  });
  it('守卫仍在警戒时，即使门未上锁也有暴露风险', () => {
    expect(detect('我推开门', '门未上锁，守卫正在警戒。')[0]).toMatchObject({ kind: 'check', skill: '潜行' });
  });
});
it('区分门外无人看守和有人把守的门',()=>{
  expect(detect('我用钥匙开门','你有一把匹配的钥匙，门外无人看守。')[0]).toMatchObject({kind:'pass'});
  expect(detect('我悄悄用钥匙开门','门外有人把守。')[0]).toMatchObject({kind:'check',skill:'潜行'});
  expect(detect('我用钥匙开门','无人看守，但现在有守卫巡逻。')[0]).toMatchObject({kind:'check',skill:'潜行'});
  expect(detect('我潜行进入','无人看守')[0].reason).not.toContain('警戒严密');
});
it.each(['我烹饪三份炖菜','锻造短剑','炼制药剂','我缝制一套皮甲'])('独立制作不另投剧情骰 %s',text=>{
  expect(detect(text)[0].kind).toBe('external');
});
