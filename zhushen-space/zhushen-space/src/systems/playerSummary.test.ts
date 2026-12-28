import { afterEach, expect, it, vi } from 'vitest';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import * as api from './apiChat';
import { completeEvolutionCommands as parse } from './evolutionRequest';
import { settlePlayerReply } from './evolutionSettlement';
import { generationLog, generationScope, receivedGeneration } from './generationDiagnostics';
import { requestEvolutionCommands } from './requestEvolutionCommands';
import { clearTurnChanges } from './turnChanges';
import { TurnSettlement } from './turnSettlement';

const place = '四方世界·西部边境领·边境林道（灰石村东北向针叶林车辙道，老霍克遇袭现场）';
const report = `<state>
时间结算：+170分钟（适应期剩余135分钟＋投放后35分钟）｜任务世界时间：四方世界·第一日 16:05
任务期限（绝对时刻）：四方世界·第十日 15:30｜剩余 8天23小时25分钟
当前位置：${place}
身份伪装：自由佣兵（着粗羊毛斗篷覆盖现代衣物，规避守卫盘查）
语言载入：大陆西部通用语（临时，离开本世界后自动清除）
体力状态：轻度消耗（独立抬升侧翻木板车后已平复），无伤
精神能量：充盈（尸骸解析已主动否决，未扣除42%，未承受痛觉反噬）
天赋·复制：唯一槽位空置（0/1），冷却未触发，未写入能力
异常状态：无｜隐患：日落临近（约1.5小时），无医疗补给，区域外不可擅离
主线任务·第一环：查明灰石村北侧山林哥布林异动根源并清剿巢穴｜进行中
世界之源：0%（本回合+0%）
</state>

<upstore>
【获得】
- 深褐色粗羊毛连帽斗篷（已穿戴，下摆及小腿）
- 硬牛皮护腕（已装备，左小臂）
- 制式铁短剑·连鞘（约60cm，土著普通铁器，两处旧崩口，无乐园品级光效，不可带回）
- 火绒燧石盒（防潮，挂腰带内侧）
- 花岗岩碎石（外套口袋，临时钝器）
【转移】
- 羊皮水囊（半袋清水）→ 已抛予马洛
【情报】
- 哥布林群已白昼设伏，头目持厚背铁砍刀，触毒短箭（粪污＋尸油）；巢穴位于村北废弃矮人旧锡矿洞
- 灰石村委托金15银币被劫，老霍克（车夫/民兵）已死亡
【人物】
- 马洛｜Lv.2｜一阶｜灰石村巡路民兵：左小腿划伤已感染（灰紫肿胀、黄黑脓血），低烧虚弱；态度由敌对转为戒备性求助
</upstore>`;
const settings = useSettings.getState(), player = usePlayer.getState(), misc = useMisc.getState();
const apiMock = { ...settings.api, modelId: 'test', apiKey: 'test', baseUrl: 'https://example.invalid' };
afterEach(() => {
  useSettings.setState(settings, true);
  usePlayer.setState(player, true);
  useMisc.setState(misc, true);
  clearTurnChanges();
  generationLog.clear();
  vi.restoreAllMocks();
});

it.each([true, false])('主角跨阶段状态栏只提取明确位置、记录未执行项，自动纠错=%s，均只发一次', async auto => {
  useSettings.setState({ variableAutoRepair: auto });
  useMisc.setState({ worldName: '四方世界', worldTime: '第一日 15:30' });
  usePlayer.getState().setProfile({ identity: '契约者', location: '村口', status: '手背烙印', worldSource: 2 });
  const items = useItems.getState().items, npcs = useNpc.getState().npcs;
  const traceId = receivedGeneration({ label: '主角演化', reply: report, status: 200 });
  const request = vi.spyOn(api, 'apiChatFallback').mockResolvedValueOnce({ api: apiMock, content: report, traceId });
  const result = await requestEvolutionCommands('主角', [apiMock], '档案', '前往林道', { current: () => true }, generationScope());
  expect(request).toHaveBeenCalledTimes(1);
  expect(result?.partial).toMatch(/未执行.*时间结算.*体力状态.*世界之源.*获得.*转移.*人物/);
  expect(result?.cleanReply).toBe('<state>\ncharacter.B1.location = "' + place + '"\n</state>');
  expect(generationLog.snapshot()[0]).toMatchObject({ reply: report, repairs: expect.arrayContaining([result?.partial]) });
  expect(usePlayer.getState().profile.location).toBe('村口');
  settlePlayerReply(new TurnSettlement(1), result!.cleanReply, '前往林道', '前往林道');
  expect(usePlayer.getState().profile).toMatchObject({ identity: '契约者', location: place, status: '手背烙印', worldSource: 2 });
  expect(useMisc.getState().worldTime).toBe('第一日 15:30');
  expect(useItems.getState().items).toEqual(items);
  expect(useNpc.getState().npcs).toEqual(npcs);
});

it('兼容复制时的标签和项目符号转义，原有格式不受影响', () => {
  const text = report.replace('身份伪装：', '当前外观：灰布斗篷\n身份伪装：')
    .replace(/^(?=<|-)/gm, '\\').split('\n').join('\\\r\n');
  const clean = parse(text, '主角');
  expect(clean).toContain('character.B1.appearance = "灰布斗篷"');
  expect(parse(clean, '主角')).toBe(clean);
});

it('完整物品与人物清单即使没有世界时刻，仍保留主角位置', () => {
  const clean = parse(report.replace(/^时间结算：.*$/m, ''), '主角');
  expect(clean).toBe('<state>\ncharacter.B1.location = "' + place + '"\n</state>');
});

it.each([
  report.replace('</upstore>', ''),
  report.replace('世界之源：', 'character.B1.level = 3\n世界之源：'),
  report.replace('【人物】', '【人物】\n- add("C1", {"4":"死亡"})'),
  report.replace('当前位置：', '当前位置：石桥\n当前位置：'),
  report.replace('当前位置：', '示例\n当前位置：'),
  report.replace(place, '未定'),
  report.replace('体力状态：', '体力状态：轻度消耗\nhp.B1 -= 1\n体力状态：'),
  report.replace('【情报】', '【情报】\n- 交易数额 = 10'),
  report.replace('当前位置：' + place, ''),
])('缺失、含糊、冲突或跨权限混排时继续原校验 %#', raw => {
  expect(() => parse(raw, '主角')).toThrow();
});
