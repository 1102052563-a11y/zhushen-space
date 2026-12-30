import { afterEach, expect, it } from 'vitest';
import { useCosmos } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { applyMiscCommands } from './miscParser';
import { filterQuestReceipts } from './mvu/questReceipts';
import type { CosmosEvent } from './cosmosEvents';
import { cosmosQuestDraft, cosmosQuestEvidence, cosmosQuestInstruction } from './cosmosQuest';

const path = { title: '护送首航', goal: '护送地精商会的首航船队抵达北境港', outcome: '北线复航，商会重开商路。' };
const alt = { title: '封存坐标', goal: '将北境航道坐标交给守望乐园的监察员', outcome: '商船改道。' };
const event: CosmosEvent = {
  id: 'voyage', name: '北境航线争夺', summary: '北方的商船被迫停航。', origin: '风暴',
  factions: ['地精商会', '守望乐园'], worlds: ['霜钟港'], stage: '升级', danger: '高',
  progress: 40, createdTurn: 15, lastTurn: 21, timeline: [], paths: [path, alt], lead: 1,
  selected: 0, taskState: '进行中', acceptedTurn: 18,
};
const proof = '【虚空委托·护送首航】已完成，护送地精商会的首航船队抵达北境港。';
const story = '你已护送地精商会的首航船队安全抵达北境港。';
const initial = useCosmos.getState(), misc = useMisc.getState(), player = usePlayer.getState();
afterEach(() => {
  useCosmos.setState(initial, true);
  useMisc.setState(misc, true);
  usePlayer.setState(player, true);
});

it('仅供给所选目标，不泄露另一条路线、不自动发送或发放奖励', () => {
  const prompt = cosmosQuestInstruction(event);
  expect(prompt).toContain(path.title);
  expect(prompt).toContain(path.goal);
  expect(prompt).not.toContain(alt.title);
  expect(prompt).not.toContain(path.outcome);
  expect(prompt).toContain('禁止另建普通任务');
  expect(prompt).toContain('发放货币物品');
  expect(cosmosQuestDraft(event)).toContain(path.goal);
  expect(cosmosQuestEvidence(event, cosmosQuestDraft(event))).toBeUndefined();
});

it.each([proof, story, '我已成功护送地精商会首航船队抵达北境港。', '你护送了地精商会的首航船队，顺利抵达北境港。'])(
  '验收本轮明确达成完整目标的公告或行动，并保留原句 %s', sentence => {
    expect(cosmosQuestEvidence(event, '寒潮退去。\n' + sentence + '\n船队鸣笛。')).toBe(sentence);
  });

it('允许实名叙事与把字句，但必须是指定路线和正确的收件人', () => {
  player.setProfile({ name: '林远' });
  const selected = { ...event, selected: 1 };
  const sentence = '林远把北境航道坐标交给了守望乐园的监察员。';
  expect(cosmosQuestEvidence(selected, sentence)).toBe(sentence);
  expect(cosmosQuestEvidence(event, sentence)).toBeUndefined();
  expect(cosmosQuestEvidence(selected, sentence.replace('守望', '死亡'))).toBeUndefined();
  expect(cosmosQuestEvidence(selected, proof)).toBeUndefined();
});

it.each([
  '你没有护送地精商会的首航船队抵达北境港。', '你未能护送地精商会的首航船队抵达北境港。',
  '你正护送地精商会的首航船队抵达北境港。', '你已经开始护送地精商会的首航船队抵达北境港。',
  '你计划护送地精商会的首航船队抵达北境港。', '你已接取「护送首航」。', '你已护送地精商会的首航船队。',
  '你已护送地精商会的首航船队抵达北境港？', '你已护送地精商会的首航船队抵达北境港。如果消息属实。',
  '你已护送地精商会的首航船队抵达北境港。但这条消息是误报。',
  '商会护卫已护送地精商会的首航船队抵达北境港。', '我听说' + story, '传闻：' + story, '若' + story,
  '你回忆起上次' + story, '你已护送地精商会的首航船队抵达南境港。', '【虚空委托·护送首航】已完成。',
  proof.replace('护送首航', '封存坐标'), proof.replace('已完成', '尚未完成'), '样例：' + proof,
  '<think>\n' + proof + '\n</think>', '<UpdateVariable>\n' + proof + '\n</UpdateVariable>',
  '“' + story + '”', '> ' + story, '航海士说：“\n' + proof + '\n”', '【任务目标】' + story,
  '【传闻】\n' + proof, '船长宣称：\n\n' + proof, '据说：\n' + story,
  '‘' + story + '’', '水手喊道：「' + story + '」', '水手说：\n' + story,
  proof + '\n然而这只是误报。', story + '\n更正：以上消息并不属实。',
  '<通讯>\n' + proof + '\n</通讯>', '<思考>\n' + story + '\n</思考>',
])('拒绝不可信、未完成或非本人的证据 %#', sentence => {
  expect(cosmosQuestEvidence(event, sentence)).toBeUndefined();
});

it('保留目标内带引号的物品名', () => {
  const goal = '将“航道密钥”交给守望乐园的监察员';
  const selected = { ...event, paths: [{ ...path, goal }, alt] };
  const receipt = proof.replace(path.goal, goal);
  expect(cosmosQuestEvidence(selected, receipt)).toBe(receipt);
  expect(cosmosQuestEvidence(selected, receipt.replace('航道', '假冒'))).toBeUndefined();
});

it.each(['已放弃', '已完成', '已过期', '可接取'] as const)('没有在办资格时不验收、不提供草稿与正文提示 %s', taskState => {
  for (const inactive of [{ ...event, taskState }, { ...event, stage: '已结束' as const }, { ...event, selected: undefined }]) {
    expect(cosmosQuestEvidence(inactive, proof)).toBeUndefined();
    expect(cosmosQuestDraft(inactive)).toBe('');
    expect(cosmosQuestInstruction(inactive)).toBe('');
  }
});

it('MVU 仅剔除新建的重复虚空委托，保留其他任务、同名不同目标和原任务', () => {
  initial.setSettings({ enabled: true, mvuEnabled: true });
  useCosmos.setState({ events: [event] });
  const duplicate = { 名称: path.title, 描述: path.goal };
  const other = { 名称: path.title, 描述: '护送另一艘船出海' };
  const fresh = { 名称: '【虚空委托】护送首航' };
  const next = { 任务: { T_1: duplicate, T_2: duplicate }, 新增任务: [fresh, other, { 名称: alt.title, 描述: alt.goal }] };
  const repairs: string[] = [];
  filterQuestReceipts({ 任务: { T_1: duplicate } }, next, '', story, repairs);
  expect(next).toEqual({ 任务: { T_1: duplicate }, 新增任务: [other, { 名称: alt.title, 描述: alt.goal }] });
  expect(repairs).toHaveLength(2);
});

it('常规任务入库也核对相同目标，已完成的虚空委托不可重复建单或入账', () => {
  initial.setSettings({ enabled: true });
  useCosmos.setState({ events: [{ ...event, taskState: '已完成' }] });
  useMisc.setState({ worldName: '霜钟港', tasks: [], archivedTasks: [], frozenTasks: [] });
  const reply = '<upstore>set(' + JSON.stringify({ 0: 'T_1', 1: path.title, 2: path.goal, 3: '乐园币+100', 5: '进行中' }) + ')</upstore>';
  expect(applyMiscCommands(reply, { domain: 'tasks', narrative: proof })).toBe(0);
  expect(useMisc.getState().tasks).toHaveLength(0);
  expect(applyMiscCommands(reply.replace(path.goal, '护送另一艘船出海'), { domain: 'tasks', narrative: story })).toBe(1);
  expect(useMisc.getState().tasks[0].desc).toBe('护送另一艘船出海');
});

it('关闭时旧委托不拦截普通任务，MVU 独立开关关闭时也不拦截', () => {
  useCosmos.setState({ events: [event] });
  useMisc.setState({ worldName: '霜钟港', tasks: [], archivedTasks: [], frozenTasks: [] });
  const reply = '<upstore>set(' + JSON.stringify({ 0: 'T_1', 1: path.title, 2: path.goal, 5: '进行中' }) + ')</upstore>';
  expect(applyMiscCommands(reply, { domain: 'tasks', narrative: story })).toBe(1);
  initial.setSettings({ enabled: true, mvuEnabled: false });
  const duplicate = { 名称: path.title, 描述: path.goal };
  const next = { 新增任务: [duplicate] };
  filterQuestReceipts({}, next, '', story, []);
  expect(next.新增任务).toEqual([duplicate]);
});
