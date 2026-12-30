import { describe, expect, it } from 'vitest';
import openings from '../data/fixedWorldEntries.json';
import { prepareWorldSelection } from './worldSelectionPrompt';
import { readWorldCards } from './worldSelectionReply';

const base = { tier: '一', leisure: false, home: '轮回乐园', books: [], systemPrompt: '' };
const fixed = openings as Record<string, Record<string, string>>;

describe('选卡的固定切入点', () => {
  it('逐条核对内置切入点、离线请求和最终卡片，忽略另写或漏填的开场', () => {
    const seen = new Set<string>();
    let count = 0, leisureCount = 0;
    for (const [name, tiers] of Object.entries(fixed)) {
      for (const [key, text] of Object.entries(tiers)) {
        const leisure = key === '休闲';
        const ctx = { ...base, tier: leisure ? '' : key, leisure };
        const { messages, fixedEntries } = prepareWorldSelection(ctx, [name], []);
        const input = messages[1].content;
        if (!/^(?:[一二三四五六七八九]|休闲)$/.test(key) || text.length < 28 || text !== text.trim() || seen.has(text)
          || !input.includes(text) || input.includes('未提供专用切入参考') || fixedEntries.get(name) !== text) {
          throw Error('固定切入点无效或重复 ' + name + ' ' + key);
        }
        const raw = JSON.stringify([{ name, desc: '资料', entryPoint: count % 2 ? '另一个时空' : undefined }]);
        const cards = readWorldCards(raw, [name], { ...ctx, fixedEntries });
        if (cards[0]?.entryPoint !== text) throw Error('开场被替换 ' + name + ' ' + key);
        seen.add(text);
        count++;
        if (leisure) leisureCount++;
      }
    }
    expect([Object.keys(fixed).length, count, leisureCount]).toEqual([876, 2374, 332]);
  });

  it('混合批次和补卡按名、模式及阶位取材，仍拒绝跨阶任务', () => {
    const name = '宝可梦XY';
    const names = [name, '风车港'];
    for (const tier of ['一', '四']) {
      const ctx = { ...base, tier };
      const { messages, fixedEntries } = prepareWorldSelection(ctx, names, [
        { name, plot: '异时空', cut: '**九阶**\n不参与的篇章' },
      ], true);
      expect([...fixedEntries]).toEqual([[name, fixed[name][tier]]]);
      expect(messages[1].content).not.toContain('不参与的篇章');
      expect(messages[1].content).toContain('【未提供专用切入参考】["风车港"]');
      const raw = JSON.stringify([{ name, tier: '七阶', desc: '错阶' }, { name: '风车港', entryPoint: '进港日' }]);
      expect(readWorldCards(raw, names, { ...ctx, fixedEntries }).map(c => c.entryPoint)).toEqual(['进港日']);
      expect(readWorldCards(JSON.stringify([{ name }]), names, { ...ctx, fixedEntries })).toEqual([]);
    }
    expect(prepareWorldSelection({ ...base, leisure: true }, [name], []).fixedEntries.size).toBe(0);
    expect(prepareWorldSelection(base, ['虚之少女', name + '后传'], []).fixedEntries.size).toBe(0);
  });

  it('有效的自定义开场优先，旧模板无法挤掉预写现场', () => {
    const name = '虚之少女';
    const ctx = { ...base, leisure: true };
    const data = { name, plot: '城中', cut: '玩家自选的午后茶馆' };
    const own = prepareWorldSelection(ctx, [name], [data]);
    expect(own.fixedEntries.size).toBe(0);
    expect(own.messages[1].content).toContain(data.cut);
    const original = prepareWorldSelection(ctx, [name], [{ ...data, cut: '## ABORT' }]);
    expect(original.fixedEntries.get(name)).toBe(fixed[name].休闲);
    expect(original.messages[1].content).not.toContain('ABORT');
  });
});
