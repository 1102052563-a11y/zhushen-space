import { afterEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { lkNpcField, lkPlayerField, useLocks } from '../../store/lockStore';
import { buildCast, planCast } from './cast';
import { effectiveLength } from './detailLength';
import { insertMvuPrompt, renderMvu } from './narrative';
import { heroReviewGaps, profileReview } from './profileReview';
import { profileFields } from './hero';
import { parseMvuReply } from './protocol';
import { buildMvuSnapshot } from './snapshot';

afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useLocks.getState().clearLocks();
  localStorage.clear();
});

const code = (ops: object[]) => '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';

it('只提示行动前已存在、未锁定、确实为空的档案字段，不回显自由文本或离场人物', () => {
  const data = {
    主角档案: { 身份: '旅人', 职业: ' ', 性格: '', _锁定: ['性格'] },
    在场NPC: {
      C7: { 在场: true, 姓名: '旅店老板', 外观: '站立', 性格: '', 背景: '', _锁定: ['背景'] },
      C8: { 在场: false, 性格: '' }, C9: { 在场: true, 性格: '从容' },
      '无效/编号': { 在场: true, 背景: '' },
    },
  };
  const review = profileReview(data);
  expect(review).toContain('/主角档案 缺职业。');
  expect(review).toContain('/NPC/C7 缺性格。');
  expect(review).toContain('replace /NPC/C7/性格');
  expect(profileReview(data, new Set(['C7']))).not.toContain('/NPC/C7');
  expect(review).not.toMatch(/身份|旅店老板|外观|背景|C8|C9|无效/);
  expect(profileReview({ 主角档案: { 职业: '剑士' }, 在场NPC: {} })).toBe('');
});

it('合并、独立与重 Roll 均按同一行动前快照生成提示，后续改档不影响历史快照', () => {
  usePlayer.getState().setProfile({ name: '旅人', identity: '', background: '' });
  useNpc.getState().upsertNpc('C1', { name: '向导', personality: '', motiveNow: '' });
  useLocks.getState().lock(lkPlayerField('background'));
  useLocks.getState().lock(lkNpcField('C1', 'personality'));
  const input = '询问向导';
  const before = buildMvuSnapshot(input);
  const review = profileReview(before.data);
  const [hero, npc] = review.split('/NPC/C1');
  expect(hero).toContain('身份');
  expect(hero).not.toContain('背景');
  expect(npc).toContain('当前动机');
  expect(npc).not.toContain('性格');
  for (const separate of [false, true]) {
    const prompt = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: input }], input, separate)[1].content;
    const format = load(prompt.split(/^---\n/m)[3]) as { 变量输出格式: { rule: string[] } };
    expect(format.变量输出格式.rule.filter(r => r === review)).toHaveLength(1);
    expect(prompt).toBe(renderMvu(before, separate));
  }
  useNpc.getState().upsertNpc('C1', { motiveNow: '带路' });
  expect(profileReview(buildMvuSnapshot(input).data)).not.toContain('当前动机');
  expect(renderMvu(before, true)).toContain(review);
});

it('大场景限制缺项提示篇幅，保留原始变量表中的全部角色', () => {
  const data = { 在场NPC: Object.fromEntries(Array.from({ length: 100 }, (_, i) =>
    ['C' + i, { 在场: true, 性格: '', 背景: '', 当前动机: '' }])) };
  const hint = profileReview(data);
  expect(hint).toContain('其余在场人物');
  expect(hint.length).toBeLessThan(560);
  expect(renderMvu({ data, rules: '' })).toContain('C99:');
});

it('新人物示例可直接解析、校验并建档，确无新事实时空补丁不改档', () => {
  const snapshot = buildMvuSnapshot();
  const { cast: data } = snapshot;
  const prompt = renderMvu(snapshot);
  const format = load(prompt.split(/^---\n/m)[3]) as { 变量输出格式: { format: string } };
  const reply = format.变量输出格式.format;
  expect(prompt.match(/"path":"\/NPC\/林川","value":\{"姓名":"林川"/g)).toHaveLength(1);
  const original = useNpc.getState().npcs;
  planCast(data, parseMvuReply(code([]), data))();
  expect(useNpc.getState().npcs).toBe(original);
  expect(() => parseMvuReply(reply, data, ops => {
    if (ops.some(op => op.op === 'insert')) throw Error('禁用新增');
  })).toThrow('禁用新增');
  expect(data.新增NPC).toEqual([]);
  const next = parseMvuReply(reply, data);
  planCast(data, next)();
  const [actor] = next.新增NPC as Array<Record<string, unknown>>;
  const checkLength = (value: unknown, min: number, max: number) => {
    const chars = effectiveLength(String(value));
    expect(chars).toBeGreaterThanOrEqual(min);
    expect(chars).toBeLessThanOrEqual(max);
  };
  checkLength(actor.性格, 30, 60);
  checkLength(actor.背景, 60, 120);
  checkLength(actor.常驻外貌, 40, 80);
  checkLength(actor.当前动机, 20, 50);
  checkLength(actor.短期目标, 20, 50);
  checkLength(actor.外观, 30, 70);
  expect(String(actor.外观).split('|').filter(Boolean)).toHaveLength(5);
  for (const skill of actor.新增技能 as { 效果: string }[]) checkLength(skill.效果, 40, 85);
  for (const field of ['新增物品', '新增天赋'])
    for (const item of actor[field] as { 效果: string }[]) checkLength(item.效果, 30, 65);
  expect(useNpc.getState().npcs.C1).toMatchObject({
    name: '林川', profession: '守卫', motiveNow: actor.当前动机, shortGoal: actor.短期目标,
  });
});

it('独立补档只写空白文本，新人沿用正规编号并跳过数值初始化、印象值与在场结算', () => {
  useNpc.getState().upsertNpc('C1', { name: '向导', hp: 22, mp: 5, favor: 8, lastSeenTurn: 2 });
  useLocks.getState().lock(lkNpcField('C2', 'age'));
  const { data } = buildCast('');
  const after = parseMvuReply(code([
    { op: 'replace', path: '/在场NPC/C1/当前动机', value: '通过山口' },
    { op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻员', 年龄: '三十岁' } },
  ]), data);
  const apply = planCast(data, after, '向导与林川碰面。', true);
  expect(useNpc.getState().npcs.C3).toBeUndefined();
  apply();
  const { C1, C3 } = useNpc.getState().npcs;
  expect(C1).toMatchObject({ motiveNow: '通过山口', hp: 22, mp: 5, favor: 8, lastSeenTurn: 2 });
  expect(C3).toMatchObject({ name: '林川', profession: '巡逻员', age: '三十岁', onScene: true, trust: 10, respect: 10 });
  expect([C3.hp, C3.mp, C3.attrs, C3.lastSeenTurn]).toEqual([undefined, undefined, undefined, undefined]);
});

it('补档拒绝覆盖已有值、锁定、误改数值、增发技能或冒名建档，并发变化不提交', () => {
  useNpc.getState().upsertNpc('C1', { name: '向导', age: '二十岁' });
  useLocks.getState().lock(lkNpcField('C1', 'background'));
  const { data } = buildCast('');
  const change = (field: string, value: unknown) => ({ op: 'replace', path: '/在场NPC/C1/' + field, value });
  const add = (extra: object) => ({ op: 'insert', path: '/新增NPC/-', value: { 姓名: '林川', 身份: '巡逻员', ...extra } });
  const valid = change('当前动机', '通过山口');
  for (const op of [change('年龄', '四十岁'), change('背景', '猎人'), change('好感度', 30), change('在场', false),
    add({ HP: 50 }), add({ 姓名: '向导' }), add({ 职业: '农夫' }), add({ 新增技能: [] })]) {
    expect(() => planCast(data, parseMvuReply(code([valid, op]), data), '', true)).toThrow('MVU');
  }
  const apply = planCast(data, parseMvuReply(code([valid]), data), '', true);
  useNpc.getState().upsertNpc('C1', { age: '二十一岁' });
  expect(apply).toThrow('档案在写入前发生变化');
  expect(useNpc.getState().npcs.C1.motiveNow).toBe('');
});

it('旧档未转职不是缺档，入园前工作仍可单独补录', () => {
  const hero = { 职业: '', 原职业: '' };
  const summary = profileReview({ 主角档案: hero, 杂项: { _累计回合: 65 } });
  expect(summary).toContain('/主角档案 缺原职业。');
  expect(summary).not.toContain('职业仅写当前已获得的职业');
  expect(profileReview({ 主角档案: { ...hero, 原职业: '测绘员' }, 杂项: { _累计回合: 65 } })).toBe('');
});

it('开局核对全部实际可写档案，区分当前职业、入园前工作和背景，排除条件项及自动计算项', () => {
  const row = Object.fromEntries(Object.keys(profileFields).map(label => [label, '']));
  const data = { 主角档案: { ...row, 生物强度: '', _年龄: '' }, 主角: { 外观: ' ', 状态: '一切正常' }, 杂项: { _累计回合: 0 } };
  const gaps = heroReviewGaps(data);
  expect(gaps.missing.sort()).toEqual(Object.keys(profileFields).filter(key => !['头衔', '竞技场排名'].includes(key)).sort());
  expect(gaps.actor).toEqual(['外观']);
  const review = profileReview(data);
  for (const word of ['开局沿用', '职业仅写当前已获得', '原职业只写入园前', '背景写已知出身和经历', '禁止编造', '锁定不改']) expect(review).toContain(word);
  expect(review).not.toMatch(/生物强度|头衔|竞技场排名|年龄|状态/);
});

it('仅有创角摘要时保留原文并提示补经历，补齐或被锁定后不再提示', () => {
  const summary = '【开局设定】主角背景：学徒';
  const review = (背景: string, _锁定: string[] = []) => profileReview({
    主角档案: { 身份: '', 背景, _锁定, _主角锁定: ['外观'] }, 主角: { 外观: '' }, 杂项: { _累计回合: 9 },
  });
  expect(review(summary)).toContain('系统保留创角摘要');
  expect(review(summary)).toContain('后续仅补缺和确有变化');
  expect(review(summary)).not.toMatch(/学徒|外观|开局沿用/);
  expect(review(summary, ['背景'])).not.toMatch(/背景|创角摘要/);
  expect(review(summary + '【补充背景】幼年经历')).not.toMatch(/背景|创角摘要|幼年/);
});
