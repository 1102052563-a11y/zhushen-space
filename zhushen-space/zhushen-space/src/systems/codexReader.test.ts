import { describe, expect, it } from 'vitest';
import type { CodexEntry } from './worldCodexContextEntries';
import { visibleCodexEntries } from './worldCodexContextEntries';
import { readCodexSection, searchCodex } from './codexReader';

const characters = 'canon_characters_bio';
const read = (key: string, content: string, local: CodexEntry[] = []) =>
  readCodexSection(key, { content, updatedAt: 1 }, local);
const target = { id: '17', panel: 'npc' as const, label: '人物档案' };
const actor = { id: 'lib/1', title: '海岚', key: characters, source: '资料库', body: '旧文',
  tags: ['已接触'], comparison: '人物档案 · 已接触', turn: 9, target };

describe('百科资料拆卡', () => {
  it('人物分栏、别名和归属与本局精确同名对照，保留段后补充说明', () => {
    const rows = read(characters, '- **海岚（小岚、白羽）**｜船长，所属势力：归潮，主角团｜首次登场：东港篇，离开群岛｜操帆｜下落不明\n' +
      '  有关身份有争议。\n沈舟 | 反派、隐藏人物 | 过去不明 | 刀术 | 未确认', [actor]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ title: '海岚', aliases: ['小岚', '白羽'], faction: '归潮', stage: '东港篇',
      category: '人物', target, turn: 9, comparison: '人物档案 · 已接触', sensitive: true });
    expect(rows[0].tags).toEqual(expect.arrayContaining(['主角团', '首领', '已接触']));
    expect(rows[0].body).toContain('下落不明\n有关身份有争议。');
    expect(rows[1].tags).toEqual(['反派', '隐藏']);
    expect(rows[1].comparison).toBeUndefined();
    expect(visibleCodexEntries(rows, 'current')).toEqual([]);
  });

  it('不把别名、模糊片段、同名不同类型或重名的玩家档案当成同一人物', () => {
    const person = { ...actor, key: 'run', comparison: undefined, source: '人物档案', body: '在场' };
    const [row] = read(characters, '海岚｜船长｜在任', [person]);
    expect(row.comparison).toContain('人物档案 · 同名记录 · 在场');
    expect(read(characters, '海岚（白羽）｜船长｜在任', [{ ...person, title: '白羽' }])[0].target).toBeUndefined();
    expect(read(characters, '海岚新传｜船长｜在任', [person])[0].target).toBeUndefined();
    expect(read('unique_assets', '海岚｜道具｜效果未知', [person])[0].target).toBeUndefined();
    expect(read(characters, '海岚｜船长｜在任',
      [person, { ...person, target: { ...target, id: '18' } }])[0].target).toBeUndefined();
  });

  it('物品拆出类型、时期、取得条件；可查代价与限制', () => {
    const [item] = read('unique_assets', '01. 银环（潮汐）｜神器｜使用代价：失明｜可用时期：港口篇，归属未知｜取得条件：找到月石。剧情影响：封门。');
    expect(item).toMatchObject({ title: '银环', category: '神器', stage: '港口篇', condition: '找到月石', aliases: ['潮汐'] });
    expect(item.body).toContain('使用代价：失明');
    expect(item.body).toContain('剧情影响：封门。');
  });

  it('时间线按篇章分卡，阶段序号不表示已经发生，编号事件仍归在本篇', () => {
    const rows = read('key_plot_points',
      '### **港口篇**\r\n前置条件：打开船闸。\r\n- 旅人出发。\r\n- 商人跟随。\r\n\r\n**沙丘篇**\r\n**前置条件**：缺水。\r\n旅人返程。');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ stage: '港口篇', phase: 1, condition: '打开船闸', sensitive: true });
    expect(rows[0].body).toContain('商人跟随');
    expect(rows[1]).toMatchObject({ title: '沙丘篇', phase: 2, condition: '缺水' });
    expect(rows[1].reached).toBeUndefined();
  });

  it('相同栏目调整顺序后保留收藏标识，重名词条不覆盖', () => {
    const [a, b, c] = read('factions', '【1】东城\n成员很多。\n### 东城\n另一处。\n**西城**\n西城起义。');
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
    expect(a.id).toMatch(/^ai:factions:东城/);
    expect(read('factions', '### 西城\n已更新。\n### 东城\n继续。')[0].id).toBe(c.id);
  });

  it('非结构化旧文按段保留，未知格式和散句不会丢失', () => {
    const rows = read('world_summary', '一段旧文。\n补充一句。\n\n后续无标题。\n\n### 地理\n尚待考据。');
    expect(rows.map(x => x.body)).toEqual(['一段旧文。\n补充一句。', '后续无标题。', '尚待考据。']);
    expect(read('world_summary', '  \n')).toEqual([]);
    expect(read('hidden_arc', '身份未明。')[0].tags).toContain('隐藏');
    expect(read('power_system', '### 风术\n- 路线：气流\n- 代价：体力')[0].body).toContain('代价：体力');
  });

  it('按真实作者与接口引文显示来源，不从正文识别网址', () => {
    const base = { content: 'https://fiction.example', updatedAt: 0 };
    const linked = { ...base, sources: ['https://evidence.example'] };
    expect(readCodexSection('world_summary', base, [])[0].source).toBe('AI 整理 · 未联网核实');
    expect(readCodexSection('world_summary', linked, [])[0].source).toBe('AI 整理 · 附检索来源');
    expect(readCodexSection('world_summary', { ...linked, author: 'import' }, [])[0].source).toBe('导入资料');
    expect(readCodexSection('world_summary', { ...linked, author: 'player' }, [])[0].source).toBe('玩家修订');
  });
});

describe('全局百科搜索', () => {
  it('精确标题、精确别名、前缀、包含、元数据、正文依次命中，不修改原列表', () => {
    const rows = ['伙伴', '东港', '小海岚', '海岚传', '白羽（海岚）', '海岚']
      .map((name, i) => read(characters, name + '｜' + ['听说海岚', '阵营：海岚', '好友', '书籍', '船长', '旅人'][i] + '｜下落不明')[0]);
    expect(searchCodex(rows, '海岚').map(e => e.title)).toEqual(['海岚', '白羽', '海岚传', '小海岚', '东港', '伙伴']);
    expect(rows[0].title).toBe('伙伴');
    expect(searchCodex(rows, '  ')).toBe(rows);
    expect(searchCodex(rows, '海岚 船长').map(e => e.title)).toEqual(['白羽']);
    expect(searchCodex(rows, '海岚 沙丘')).toHaveLength(0);
  });

  it('兼容全角、英文大小写、间隔点、头衔标签和本局对照', () => {
    const [hero] = read(characters, '蒙奇·D·路飞｜主角团｜出海');
    expect(searchCodex([hero], '蒙奇ｄ路飞')).toEqual([hero]);
    expect(searchCodex([hero], '路飞 主角团')).toEqual([hero]);
    expect(searchCodex([actor], '已接触')).toEqual([actor]);
  });
});
