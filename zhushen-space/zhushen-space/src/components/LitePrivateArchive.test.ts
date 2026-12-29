import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it } from 'vitest';
import { defaultNpcRecord, useNpc, type NpcRecord } from '../store/npcStore';
import { useComposer } from '../store/composerStore';
import { lkNpcField, useLocks } from '../store/lockStore';
import { PRIVATE_ARCHIVE_FIELDS, PRIVATE_ARCHIVE_GROUPS, privateDrafts, readPrivateArchive } from '../systems/privateArchive';
import LitePrivateArchive, { appendPrivateDraft, archiveMatches, saveArchiveField } from './LitePrivateArchive';

const id = 'C23';
const person = (): NpcRecord => ({ ...defaultNpcRecord(id), name: '陈墨', gender: '女', age: '29' });
const render = (npc: NpcRecord) => renderToStaticMarkup(createElement(LitePrivateArchive, { npc }));
beforeEach(() => {
  useLocks.getState().clearLocks();
  useNpc.setState({ npcs: { [id]: person() } });
  useComposer.getState().clear();
});

it('统一面板能逐组查看全部字段，缺失值不推算、不写档', () => {
  const npc = person();
  const html = render(npc);
  expect(html).toContain('已记录 0 / 96');
  expect(html).not.toContain('<progress');
  expect(npc.privateArchive).toBeUndefined();
  const fields = PRIVATE_ARCHIVE_GROUPS.flatMap(([title, fields]) => {
    const group = render({ ...npc, privateArchive: { [fields[0]]: '已有值' } });
    expect(group).toContain('<h4>' + title);
    return Array.from(group.matchAll(/<dt>([^<]+)/g), m => m[1]);
  });
  expect(fields).toHaveLength(96);
  expect(new Set(fields).size).toBe(fields.length);
  expect(fields.sort()).toEqual([...PRIVATE_ARCHIVE_FIELDS].sort());
});

it('旧表和新增档案合并只展示一份，待补录及未知均不计入已记录', () => {
  const npc = { ...person(), privateArchive: { 亲密次数: 0, 初体验: '未知', 私密记录: '待补录' },
    extra: { 性爱次数: '0', '8': '旧记录', 喜好: '茶点' } };
  const html = render(npc);
  expect(html).toContain('已记录 3 / 96');
  expect(html.match(/<dt>亲密次数/g)).toHaveLength(1);
  expect(html).not.toContain('待补录');
  const data = readPrivateArchive(npc);
  const rows = (query: string, filter: '全部' | '未知' | '已记录') =>
    archiveMatches(data, query, filter).flatMap(g => g.matches);
  expect(rows('性爱次数', '全部')).toEqual(['亲密次数']);
  expect(rows('茶点', '已记录')).toEqual(['喜好']);
  expect(rows('性经验', '全部')).toEqual(['性经验']);
  expect(rows('', '未知')).toHaveLength(93);
  expect(rows('私密记录', '已记录')).toEqual([]);
  expect(archiveMatches(data, '已变化的原文', '未知', '喜好').flatMap(g => g.matches)).toEqual(['喜好']);
});

it('把 0 和未记录区分开，次数不作百分数，记录按行展示并转义文本', () => {
  const html = render({ ...person(), privateArchive: { 胸部开发: 0, 开发度: 78, 唇舌开发: 'Lv.2' } });
  expect(html).toContain('已记录 3 / 96');
  expect(html.match(/<progress/g)).toHaveLength(3);
  expect(html).toContain('>0%</span>');
  expect(html).toContain('>44%</span>');
  const history = render({ ...person(), privateArchive: { 亲密次数: 102, 私密记录: '第一条\n- 第二条<script>' } });
  expect(history).not.toContain('<progress');
  expect(history).toContain('>102</div>');
  expect(history).toContain('<li>第一条</li><li>第二条&lt;script&gt;</li>');
});

it('不合适的人物不显示或写入私密档案，也不会填入草稿；女性不限制年龄', () => {
  for (const patch of [{ gender: '男' as const }, { npcTag: '宠物' as const }, { bodyType: '兽形' as const }, { bodyType: '非人形' as const }]) {
    const npc = { ...person(), ...patch };
    useNpc.setState({ npcs: { [id]: npc } });
    expect(render(npc)).toBe('');
    expect(appendPrivateDraft(id, 0)).toBe(false);
    expect(() => saveArchiveField(id, { field: '身高', original: '', text: '170' })).toThrow();
  }
  for (const age of ['', '17']) expect(render({ ...person(), age })).not.toBe('');
  expect(useComposer.getState().value).toBe('');
});

it('手工增量写入沿用锁，并发更新保留其他字段，拒绝同字段过期提交', () => {
  const edit = { field: '身高', original: '', text: '170 cm' } as const;
  const key = lkNpcField(id, 'privateArchive');
  useLocks.getState().lock(key);
  expect(render(person())).not.toContain('编辑关系定位');
  expect(() => saveArchiveField(id, edit)).toThrow(/解锁/);
  useLocks.getState().unlock(key);
  useNpc.getState().upsertNpc(id, { privateArchive: { 关系定位: '同伴' } });
  const original = readPrivateArchive(useNpc.getState().npcs[id]).身高;
  saveArchiveField(id, { ...edit, original: String(original ?? '') });
  expect(useNpc.getState().npcs[id].privateArchive).toMatchObject({ 身高: '170 cm', 关系定位: '同伴' });
  expect(() => saveArchiveField(id, edit)).toThrow(/已更新/);
});

it('手工编辑可更正已有记录，其他字段不受影响', () => {
  useNpc.getState().upsertNpc(id, { privateArchive: { 初吻: '旧记录', 关系定位: '同伴' } });
  saveArchiveField(id, { field: '初吻', original: '旧记录', text: '更正记录' });
  expect(readPrivateArchive(useNpc.getState().npcs[id])).toMatchObject({ 初吻: '更正记录', 关系定位: '同伴' });
});

it('原卡四个动作仅追加到本地主输入框，不覆盖已有文本，不重复插入', () => {
  const drafts = privateDrafts(person().name);
  expect(drafts).toHaveLength(4);
  useComposer.getState().setValue('保留这一段');
  drafts.forEach((text, i) => {
    expect(text).toContain(person().name);
    expect(appendPrivateDraft(id, i)).toBe(true);
    expect(appendPrivateDraft(id, i)).toBe(true);
  });
  expect(useComposer.getState().value).toEqual(['保留这一段', ...drafts].join('\n'));
});
