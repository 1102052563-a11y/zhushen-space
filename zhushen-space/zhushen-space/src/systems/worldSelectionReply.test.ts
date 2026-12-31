import { describe, expect, it } from 'vitest';
import { generateSelection, readWorldCards, selectionStatus } from './worldSelectionReply';

const mode = { tier: '一', leisure: false, home: '轮回乐园' };
const card = {
  name: '北港', type: '衍生世界', tier: '一阶', desc: '港外航道封冻。', entryPoint: '守卫交班前',
  identity: '灯塔值守员', region: '旧港', dangerLevel: 'LV.5', peakPower: '卫队长 LV.65（七阶）',
  contractorDist: '轮回乐园 2 人', mainMission: '在天黑前点亮灯塔', sideMission: '检查值班簿',
  warning: '绕开七阶卫队长', reward: '世界之源 1%',
};
const read = (patch: Record<string, unknown>, ctx = mode) =>
  readWorldCards(JSON.stringify([{ ...card, ...patch }]), [card.name], ctx);

describe('选择世界时的切入与难度校验', () => {
  it('按名剔除跨阶与占位卡，只重试问题项，连续不合格的卡不能入场', async () => {
    const calls: string[][] = [];
    const rejected = new Map<string, string>();
    const names = ['北港', '南站', '东桥', '西坝'];
    const result = await generateSelection({
      names, live: () => true,
      request: async (batch, repair) => {
        calls.push(batch);
        const rows = [
          { ...card, name: '东桥', dangerLevel: '任务难度：LV.61' },
          { ...card, name: '西坝', entryPoint: '待定' },
          { ...card, name: '南站', tier: repair ? '一阶' : '七阶' },
          ...(repair ? [] : [card]),
        ];
        return readWorldCards(JSON.stringify(rows), batch, mode, (name, reason) => rejected.set(name, reason));
      },
    });
    expect(calls).toEqual([names, names.slice(1)]);
    expect(rejected.get('南站')).toContain('七阶');
    expect(rejected.get('东桥')).toContain('LV.1–10');
    expect(rejected.get('西坝')).toContain('切入点');
    expect(result?.cards.map(c => c.name)).toEqual(['北港', '南站']);
    expect(result?.pending).toEqual(['东桥', '西坝']);
  });

  it('识别数字阶位、旧字段、休闲固定一阶及未指定阶位时卡片自己的难度范围', () => {
    expect(read({ tier: 7 })).toHaveLength(0);
    expect(read({ tier: '绝强' })).toHaveLength(0);
    for (const tier of ['目标阶位：巅峰至强', '任务阶位：至强巅峰', 'Tier: 绝强', '【阶位】巅峰绝强']) {
      expect(read({ tier })).toHaveLength(0);
      expect(read({ tier }, { ...mode, leisure: true })).toHaveLength(0);
    }
    expect(read({ tier: '任务阶位：至强巅峰', dangerLevel: 'LV.150' }, { ...mode, tier: '巅峰至强' })[0].tier).toBe('巅峰至强');
    expect(read({ tier: '目标阶位：巅峰至强', dangerLevel: 'LV.90' }, { ...mode, tier: '' })).toHaveLength(0);
    expect(read({ tier: undefined, 阶位: '第七阶（高危）' })).toHaveLength(0);
    expect(read({ tier: '二阶' }, { ...mode, tier: '二', leisure: true })).toHaveLength(0);
    expect(read({ tier: '二阶', dangerLevel: 'LV.10' }, { ...mode, tier: '' })).toHaveLength(0);
    expect(read({ tier: '二阶', dangerLevel: 'LV.11' }, { ...mode, tier: '' })[0].tier).toBe('二阶');
    expect(read({ tier: undefined, dangerLevel: undefined, 难度: '一阶（LV.18）' })).toHaveLength(0);
    expect(read({ dangerLevel: 'LV.7～LV.14' })).toHaveLength(0);
    expect(read({ dangerLevel: '外围警戒，主线任务难度 LV.19' })).toHaveLength(0);
  });

  it.each(['LV.1–10，规避 LV.61 强敌', '敌方 LV.70，任务 LV.5', '避免直面 LV.65 的卫队长', 'LV.65 的守卫在岸边巡逻', '低危', 'ＬＶ．１０'])(
    '不把巅峰战力及说明中的敌人当成任务难度，保留短切入和原文 %s', dangerLevel => {
      expect(read({ tier: '一阶（顶点七阶）', dangerLevel })[0])
        .toMatchObject({ dangerLevel, tier: '一阶', peakPower: card.peakPower, entryPoint: card.entryPoint });
    },
  );

  it.each([' ', '…', null, '【待补充】', 'N/A', '当地人物、地点、当前事件与介入时机，25至35字',
    '单一时点、具体落点、眼前事件和可介入的机会，约35至60字'])('排除明确空白与模板 %s', entryPoint => {
    expect(read({ entryPoint: undefined, 切入点: entryPoint })).toHaveLength(0);
  });

  it('旧卡缺栏仍按残卡补齐，重复回包只保留正常卡，不误报同名拒绝', () => {
    const old = read({ entryPoint: undefined });
    expect(selectionStatus([card.name], old).incomplete).toEqual([card.name]);
    const reasons: string[] = [];
    const cards = readWorldCards(JSON.stringify([{ ...card, tier: '三阶' }, card, { ...card, entryPoint: '-' }]),
      [card.name], mode, (_, reason) => reasons.push(reason));
    expect(cards).toHaveLength(1);
    expect(cards[0].entryPoint).toBe(card.entryPoint);
    expect(reasons).toEqual([]);
  });
});
