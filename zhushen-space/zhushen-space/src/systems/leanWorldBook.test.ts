import { beforeAll, describe, expect, it } from 'vitest';
import { parseWorldBook, type WorldBook, type WorldBookEntry } from '../store/settingsStore';
import { scanWorldBooks } from './worldBookScan';
import { leanWorldEntries, selectWorldEntries } from './leanWorldBook';
import { classifyScene, estimatePromptTokens, NarrativeBudget, type LeanScene } from './promptBudget';

const daily: LeanScene = {
  mode: 'balanced', combat: false, equipment: false, loot: false, quest: false,
  settlement: false, social: true, trade: false, uncertain: false,
};
let books: WorldBook[];
let novel: WorldBook;
const size = (hits: WorldBookEntry[]) => hits.reduce((sum, e) => sum + e.content.length, 0);
const scan = (input: string) => scanWorldBooks(books, input, { homeBare: '轮回' });

beforeAll(async () => {
  const fs = await import('node:' + 'fs/promises') as { readFile(path: string, encoding: string): Promise<string> };
  const names = ['novel', 'modular-output', 'pose', 'bdsm', 'power-codex', 'misc-codex'];
  books = await Promise.all(names.map(async name => ({
    ...parseWorldBook(await fs.readFile('public/presets/' + name + '.json', 'utf8')),
    id: name, enabled: true, createdAt: 0, builtin: true, builtinKey: 'twb-' + name.split('-')[0],
  })));
  novel = books[0];
});

function tokens(rows: WorldBookEntry[]) {
  const body = (e: WorldBookEntry) => '[' + e.comment + ']\n' + e.content;
  const normal = rows.filter(e => e.position !== 4).map(body).join('\n\n');
  return estimatePromptTokens('<世界书信息>\n' + normal + '\n</世界书信息>') +
    rows.filter(e => e.position === 4).reduce((s, e) => s + estimatePromptTokens(body(e)), 0);
}

describe('普通正文世界书独立预算', () => {
  it.each(['继续', '我向旅店老板问路。', '接取主线任务', '我拔刀迎战敌人。', '我攻击敌人，击杀后搜刮宝箱'])(
    '六本出厂书的常驻、深注入和命中资料共同计量：%s', input => {
      const hits = scan(input);
      const before = tokens(hits);
      const budget = new NarrativeBudget(classifyScene('balanced', input));
      const selected = selectWorldEntries(books, hits, budget.scene, input, budget.bookLimit, '轮回');
      expect(tokens(selected)).toBeLessThanOrEqual(budget.bookLimit);
      expect(tokens(selected)).toBeLessThan(before * 0.7);
      expect(tokens(scan(input))).toBe(before);
      for (const e of hits.filter(e => books[1].entries.includes(e))) expect(selected).toContain(e);
      expect(selected.find(e => e.uid === 157)).toMatchObject({ position: 4, order: 888 });
      expect(selected.find(e => e.uid === 176)?.content).toContain('【结算任务】');
      if (budget.scene.quest) expect(selected.find(e => e.uid === 25)?.content).toContain('主线');
      if (budget.scene.combat) expect(selected.find(e => e.uid === 178)?.content).toMatch(/createItem.*consumeItem/);
    },
  );

  it('保护强制所属乐园、登场与输出协议、点名人物、任务和宏，必要时可超过软预算', () => {
    const input = '我向苏晓打听任务，观察四周。⟦TRIG:ENTER_EXIT⟧';
    const hits = scanWorldBooks(books, input.toLowerCase(), { homeBare: '天启' });
    const selected = selectWorldEntries(books, hits, classifyScene('fast', input), input, 1, '天启');
    for (const uid of [30, 97, 121]) expect(selected).toContain(novel.entries.find(e => e.uid === uid));
    expect(selected.find(e => e.uid === 25)?.content).toContain('主线');
    for (const row of hits.filter(e => books[1].entries.includes(e))) expect(selected).toContain(row);
  });

  it('玩家副本仅压缩仍与出厂签名相同的原项，保护自定义常驻、深度、条件、协议及点名条目', () => {
    const stock = novel.entries.find(e => e.uid === 300)!;
    const changed = [
      { userEdited: true }, { userAdded: true }, { baseSig: '修改前' }, { order: 1 },
      { content: stock.content + '新版规定' }, { activeWhen: 'var:HP > 10' },
    ].map(patch => ({ ...stock, ...patch }));
    const fork = { ...novel, builtin: false, entries: [stock, ...changed] };
    const other = [
      { constant: true }, { position: 4 }, { activeWhen: 'var:HP > 10' }, { key: ['Quest'] },
      { content: '{{setvar::x::1}}' }, { content: '<state>...</state>' }, { content: '<if var="a">保留</if>' },
    ].map(patch => ({ ...stock, key: ['从前'], constant: false, ...patch }));
    const user = { ...novel, builtin: false, builtinKey: undefined, entries: other };
    const hits = [...fork.entries, ...other];
    const result = selectWorldEntries([fork, user], hits, daily, 'QUEST', 0, '');
    expect(result[0].content.length).toBeLessThan(stock.content.length);
    expect(result).toHaveLength(hits.length);
    for (let i = 1; i < hits.length; i++) expect(result[i]).toBe(hits[i]);
  });

  it('本轮关键词优先，历史命中按权重选整条，跳过放不下的长条，并按原序返回', () => {
    const hits = [0, 1, 2, 3].map(i => ({
      ...novel.entries[0], uid: i, constant: false, position: 0, order: i,
      comment: '资料', key: [i === 0 ? '本轮' : '过去'], content: '字'.repeat(i === 3 ? 300 : 100),
    }));
    const result = selectWorldEntries([{ ...novel, entries: hits }], hits, daily, '本轮', 250, '');
    expect(result).toEqual([hits[0], hits[2]]);
    expect(result[0]).toBe(hits[0]);
    expect(result[1]).toBe(hits[2]);
  });

  it('原始档和结算不替换或移除任何条目', () => {
    const hits = scan('【结算任务】');
    for (const scene of [classifyScene('original', '继续'), classifyScene('fast', '【结算任务】')]) {
      const result = selectWorldEntries(books, hits, scene, '继续', 1, '轮回');
      expect(result).toHaveLength(hits.length);
      expect(result.every((row, i) => row === hits[i])).toBe(true);
    }
  });
});

describe('内置正文世界书的按场景节选', () => {
  it('问路只缩写四个常驻表，保留开箱记账、世界上限、深度位置和输出协议', () => {
    const hits = scan('我向旅店老板问路。');
    const originalSize = size(hits);
    const result = leanWorldEntries(books, hits, daily);
    expect(result.map(e => e.uid)).toEqual(hits.map(e => e.uid));
    expect(result.filter((e, i) => e !== hits[i]).map(e => e.uid)).toEqual([178, 252, 253, 300]);
    expect(originalSize - size(result)).toBeGreaterThan(4900);
    expect(result.find(e => e.uid === 178)?.content).toMatch(/createItem.*consumeItem/);
    expect(result.find(e => e.uid === 300)?.content).toContain('世界巅峰');
    expect(result.filter(e => e.position === 4)).toEqual(hits.filter(e => e.position === 4));
    expect(size(scan('我向旅店老板问路。'))).toBe(originalSize);
  });

  it('上层已排除装备操作时可缩写误命中的装备资料，沉浸模式保留关键词原文', () => {
    const hits = scan('我不买装备，只向旅店老板问路。');
    for (const mode of ['fast', 'balanced'] as const) {
      const result = leanWorldEntries(books, hits, { ...daily, mode });
      expect(result.filter((e, i) => e !== hits[i]).map(e => e.uid)).toEqual([22, 23, 178, 252, 253, 300]);
      expect(size(hits) - size(result)).toBeGreaterThan(6400);
    }
    const rich = leanWorldEntries(books, hits, { ...daily, mode: 'immersive' });
    expect(rich.filter((e, i) => e !== hits[i]).map(e => e.uid)).toEqual([178, 252, 253]);
  });

  it.each(['combat', 'loot', 'quest', 'settlement', 'uncertain', 'trade', 'equipment'])('%s 保留完整资料', flag => {
    const hits = scan('查看装备和宝箱');
    expect(leanWorldEntries(books, hits, { ...daily, [flag]: true })).toEqual(hits);
    expect(leanWorldEntries(books, hits, { ...daily, mode: 'original' })).toEqual(hits);
  });

  it('新版与旧版出厂战力表都可按预算缩写，改动旧档后仍保留原文', () => {
    const current = novel.entries.find(e => e.uid === 300)!;
    const old = { ...current, content: current.content.replace('人物演化定阶位', '登场判断与演化定阶位') };
    expect(old.content).not.toBe(current.content);
    const edited = { ...old, content: old.content + '个人补充' };
    for (const entry of [current, old, edited, { ...old, userEdited: true }]) {
      const owner = { ...novel, entries: [entry] };
      const lean = leanWorldEntries([owner], [entry], daily);
      const budgeted = selectWorldEntries([owner], [entry], daily, '问路', 1, '');
      for (const result of [lean, budgeted]) {
        if (entry === current || entry === old) {
          expect(result[0].content).toContain('世界巅峰');
          expect(result[0]).not.toBe(entry);
        } else expect(result[0]).toBe(entry);
      }
    }
  });

  it('保留同名同编号导入书、已转为玩家副本的书、用户修改和上游更新', () => {
    const row = novel.entries.find(e => e.uid === 300)!;
    const copy = { ...row };
    const user = { ...novel, id: 'user', builtin: false, entries: [copy] };
    const result = leanWorldEntries([...books, user], [copy, row], daily);
    expect(result[0]).toBe(copy);
    expect(result[1]).not.toBe(row);
    expect(leanWorldEntries([user], [copy], daily)[0]).toBe(copy);

    for (const patch of [
      { userEdited: true }, { userAdded: true }, { baseSig: '编辑前' }, { role: 2 }, { order: 0 },
      { activeWhen: 'var:HP > 10' }, { key: ['新关键词'] }, { content: '甲' + row.content.slice(1) },
      { content: '{{setvar::x::1}}' + row.content },
    ]) {
      const changed = { ...row, ...patch };
      expect(leanWorldEntries([{ ...novel, entries: [changed] }], [changed], daily)[0]).toBe(changed);
    }
  });
});
