import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseWorldBook } from '../store/settingsStore';
import { worldSelectionMessages } from './worldSelectionPrompt';
import { readWorldCards } from './worldSelectionReply';
import { selectionScene } from './worldSelectionScene';

const book = {
  ...parseWorldBook(readFileSync('public/presets/worldgen.json', 'utf8')),
  builtinKey: 'wb-worldsel', builtin: true, enabled: true, id: 'task', createdAt: 0,
};
const ctx = { tier: '四', leisure: false, home: '轮回乐园', books: [book], systemPrompt: '' };

describe('选卡的当前现场', () => {
  it('同阶事件排除目录旧篇章和背景里的开场指令，离线也不发换名批注', () => {
    const d = {
      name: '星辰变', plot: '**【世界定位】**\n海底势力相争。卡片锚点：决战。\n**【力量体系】**\n海底修行。',
      cut: '**一阶**\n错误时点\n**四阶**\n我在岛口接到一份密信。',
    };
    const input = worldSelectionMessages(ctx, [d.name], [d])[1].content;
    expect(input).toContain('我在岛口接到一份密信');
    expect(input).toContain('海底势力相争');
    expect(input).toContain('海底修行');
    expect(input).not.toMatch(/错误时点|逆央仙境|罗峰|吞噬星空|九剑仙府|决战/);
    const missing = worldSelectionMessages(ctx, [d.name], [])[1].content;
    expect(missing).toContain('逆央仙境');
    expect(missing).not.toMatch(/九剑仙府|罗峰|澳洲大陆/);
  });

  it('缺资料时不借其他位阶、作品或空模板，重试只反馈本批原因', () => {
    const names = ['西港', '东港'];
    const input = worldSelectionMessages(ctx, names, [
      { name: '西港', plot: '灯塔尚未建成', cut: '**七阶**\n灯塔坍塌' },
      { name: '东港', plot: '渔村', cut: '**四阶**\n切入身份/时点：锚定「」前后。' },
      { name: '东港续篇', plot: '爆发内战', cut: '内战中' },
    ], true, new Map([['西港', '目标四阶，返回七阶'], ['南港', '上一张错误']]))[1].content;
    expect(input).toContain('目标四阶，返回七阶');
    expect(input).toContain('灯塔尚未建成');
    expect(input).toContain('【未提供专用切入参考】' + JSON.stringify(names));
    expect(input).not.toMatch(/灯塔坍塌|锚定「」|内战|南港|上一张错误/);
  });

  it('只更正命中错句的原档，保留自由文本，休闲点名不借用任务版开场', () => {
    const d = { name: '鬼灭之刃', plot: '山中', cut: '**三阶**\n柱合裁判已过，蜘蛛山之战刚开始。' };
    expect(selectionScene(d, '三', false, 2000)?.cut).toContain('那田蜘蛛山救援');
    expect(selectionScene({ ...d, cut: '玩家自定的黄昏小镇' }, '三', false, 2000)?.cut).toBe('玩家自定的黄昏小镇');
    expect(selectionScene(d, '一', true, 2000)?.cut).toBe('');
  });

  it('清理混用题材的占位背景，保留没有生存压力的地点', () => {
    expect(selectionScene({ name: '山城', plot: '主角线与原作主线并行：低阶体验「井底规则」', cut: '初始事件：具名冲突抉择。' }, '二', false, 2000)).toBeUndefined();
    const leisure = selectionScene({ name: '旧镇', plot: '车站仍有电车。必须逃离爆炸现场。', cut: '电车站候车' }, '一', true, 2000);
    expect(leisure?.text).toContain('车站仍有电车');
    expect(leisure?.text).not.toContain('爆炸');
  });

  it.each(['具名冲突抉择', '方案一：登船。方案二：列车站下车。', '死亡倒计时已启动，必须在十分钟内逃生'])(
    '排除占位、并列开场和休闲死亡任务 %s', entryPoint => {
      const raw = JSON.stringify([{ name: '港口', entryPoint }]);
      expect(readWorldCards(raw, ['港口'], { ...ctx, leisure: true })).toEqual([]);
    });
});
