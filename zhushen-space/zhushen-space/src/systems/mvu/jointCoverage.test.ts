import { afterEach, expect, it, vi } from 'vitest';
import { useGame } from '../../store/gameStore';
import { useCharacters } from '../../store/characterStore';
import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import * as api from '../apiChat';
import { createDraft, resolveCreation } from '../characterCreation';
import { prepareCreation } from '../creationSession';
import { finalizeNarrative, parseNarrativeReply } from '../narrativeOutput';
import { runStateTransaction } from '../stateTransaction';
import { clearTurnChanges } from '../turnChanges';
import { TurnSettlement } from '../turnSettlement';
import { mvuGuardOptions } from './guardMode';
import { detailSamples } from './loadoutDetails';
import { insertMvuPrompt, prepareMvuSettlement } from './narrative';
import { stripMvuUpdates } from './protocol';
import { requestMvuUpdate, splitMvuRequest } from './request';

function reset() {
  vi.restoreAllMocks();
  clearTurnChanges();
  usePlayer.setState(usePlayer.getInitialState(), true);
  useCharacters.setState(useCharacters.getInitialState(), true);
  useGame.setState(useGame.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  useSettings.setState(useSettings.getInitialState(), true);
}
afterEach(reset);

const replace = (path: string, value: string) => ({ op: 'replace', path, value });
const place = '轮回乐园·接引大厅';
const opening = '沈舟第一次进入轮回乐园，在接引大厅成为契约者。印记显示编号 00812，轮回历 00:05。' +
  '镜面映出他穿灰色外套的人形轮廓。印记登记了初始天赋「听潮」。屏幕上的自由适应期还剩 175 分钟，期间不派发任务。';
const choices = ['主角 | 察觉 | DC 13 | 普通 | 辨认大厅尽头的脚步声', '主角 | 对话 | 无 | 普通 | 询问去交易区的路线'];
const first = [
  replace('/主角档案/身份', '契约者'), replace('/主角档案/契约者编号', '00812'),
  replace('/主角档案/体型', '人形'), replace('/主角/外观', '灰色外套'),
  ...Object.entries({
    职业: '未转职', 头衔: '无', 竞技场排名: '未上榜', 种族详情: '普通人类，无法在水下呼吸。',
    外貌基底: '短发，脸颊有雀斑', 性格: '谨慎', 性格详情: '遇事先观察四周，再做判断。',
    生图提示词: 'short hair, freckles', 背景: '原先在港口当木匠，晚上常替船主看守船坞。',
  }).map(([key, value]) => replace('/主角档案/' + key, value)),
  { op: 'insert', path: '/天赋/-', value: detailSamples.天赋 },
  replace('/世界/地点', place), replace('/世界/时间', '00:05'), replace('/杂项/轮回历', '00:05'),
  { op: 'insert', path: '/限时状态/-', value: {
    名称: '自由适应期', 时长: '175分钟', 类型: '系统', 效果: '期间不派发任务', 来源: '轮回乐园', 倾向: 'neutral',
  } },
  { op: 'insert', path: '/经历/-', value: { 时间: '00:05', 地点: place, 描述: '首次进入轮回乐园，成为契约者' } },
];

function snapshot() {
  const { identity, contractorId, bodyType, appearance, preParadiseJob, location, status, statusEffects, deedLog } = usePlayer.getState().profile;
  const { worldTime, paradiseTime, weather } = useMisc.getState();
  const talents = useCharacters.getState().characters.B1?.traits.map(({ name, rarity, level, category, effect, desc, source, attrBonus, note }) =>
    ({ name, rarity, level, category, effect, desc, source, attrBonus, note }));
  return {
    talents,
    identity, contractorId, bodyType, appearance, preParadiseJob, location, status, worldTime, paradiseTime, weather,
    effects: statusEffects?.map(({ name, durationDesc, startGameMin, expireAtMin }) => ({ name, durationDesc, startGameMin, expireAtMin })),
    deeds: deedLog?.map(({ time, location, description }) => ({ time, location, description })),
  };
}

// 两种模式都从同一份创角数据开始。独立更新只替换网络响应，正文解析、快照投影与结算走正式路径。
async function play(separate: boolean) {
  reset();
  const creation = prepareCreation(resolveCreation({ ...createDraft(), name: '沈舟', prevProfession: '木匠',
    attrs: { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5 } }));
  creation.initialize(() => {});
  useSettings.setState({ mvuSeparate: separate });
  const ep = { ...useSettings.getState().api, baseUrl: 'https://example.invalid', apiKey: 'mock', modelId: 'test' };
  const call = vi.spyOn(api, 'apiChatFallback');
  async function turn(input: string, story: string, changes: object[], rows: string[] = []) {
    const n = useMisc.getState().turnCount + 1;
    useMisc.getState().setTurnCount(n);
    const messages = insertMvuPrompt([{ role: 'system', content: '剧情' }, { role: 'user', content: input }], input, separate);
    const request = splitMvuRequest(messages, input, separate ? [ep] : undefined);
    const code = '<UpdateVariable><Analysis>' + (changes.length ? story : 'No changes.') +
      '</Analysis><JSONPatch>' + JSON.stringify(changes) + '</JSONPatch></UpdateVariable>';
    const reply = [story, ...(rows.length ? ['<dnd-check>', ...rows, '</dnd-check>'] : []), ...(separate ? [] : [code])].join('\n');
    if (n === 1) {
      const prompt = request.story.map(row => row.content).join('\n');
      if (separate) expect(prompt).not.toContain('变量输出格式:');
      else {
        expect(prompt).toContain('【首轮强制建档】');
        expect(prompt).toContain('主角缺初始天赋');
        expect(prompt).toContain('"/NPC/林川"');
        expect(prompt).not.toContain('"/NPC/原编号/在场"');
      }
    }
    const parsed = parseNarrativeReply(reply, request.mvuOriginal, !separate);
    if (request.mvuUpdate) {
      call.mockResolvedValueOnce({ api: ep, content: code, finish: 'stop' });
      parsed.mvu = await requestMvuUpdate(request.mvuUpdate, parsed.text, new AbortController().signal);
      if (n === 1) expect(call.mock.calls[0][1].map(row => row.content).join()).toContain('【首轮强制建档】');
    }
    expect(call).toHaveBeenCalledTimes(separate ? n : 0);
    const mvu = prepareMvuSettlement(parsed.text, parsed.mvu!, input, [], mvuGuardOptions());
    expect(mvu.plan.pending).toBeUndefined();
    expect(mvu.issues).toBeUndefined();
    const result = runStateTransaction('正文结算', () => finalizeNarrative(parsed, text => text, text => {
      new TurnSettlement(n).apply(stripMvuUpdates(text), 'narrative', { mvu, storyAction: true, playerAction: input });
      return '';
    }));
    expect(result.content).toBe(story);
    expect(result.dndChoices ?? []).toEqual(rows);
    return snapshot();
  }
  const started = await turn(creation.opening, opening, first, choices);
  const moved = await turn('走到大厅外查看天气', '00:20，沈舟走到大厅外的广场，雨水打湿了外套。', [
    replace('/世界/时间', '00:20'), replace('/杂项/轮回历', '00:20'), replace('/世界/地点', '轮回乐园·广场'),
    replace('/世界/天气', '小雨'), replace('/主角/状态', '外套湿透'),
  ]);
  const unchanged = await turn('再看一眼', '雨还在下。', []);
  return { started, moved, unchanged };
}

it('随正文与独立更新都写全开局档案、经历和自由适应期，后续更新不重置倒计时，空数组不改变量', async () => {
  const joint = await play(false);
  expect(joint).toEqual(await play(true));
  expect(joint.started).toMatchObject({
    identity: '契约者', contractorId: '00812', bodyType: '人形', appearance: '灰色外套', preParadiseJob: '木匠',
    location: place, worldTime: '00:05', paradiseTime: '00:05',
    talents: [{ name: '听潮', category: '技巧类', level: '觉醒·Lv.1', rarity: 'C', effect: detailSamples.天赋.效果,
      desc: detailSamples.天赋.描述, source: '守夜时觉醒', attrBonus: '智力+1', note: '暴雨会干扰判断' }],
    effects: [{ name: '自由适应期', durationDesc: '175分钟', startGameMin: 5, expireAtMin: 180 }],
    deeds: [{ time: '00:05', location: place, description: '首次进入轮回乐园，成为契约者' }],
  });
  expect(joint.moved).toEqual({ ...joint.started, location: '轮回乐园·广场', weather: '小雨',
    worldTime: '00:20', paradiseTime: '00:20', status: '外套湿透' });
  expect(joint.unchanged).toEqual(joint.moved);
});
