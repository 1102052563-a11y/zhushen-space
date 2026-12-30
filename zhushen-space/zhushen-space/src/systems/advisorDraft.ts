import * as z from 'zod/mini';
import { playerRefusal, temporaryDetour } from './advisorIntent';

export const DEFAULT_TEMPLATE = '按局势变化分成 3～5 幕。每幕写明触发条件、目标、玩家可观察的线索、幕后动机及成败分支。最后留一个值得追查的悬念。';

const field = (length: number) => z.string().check(z.trim(), z.maxLength(length));
const required = (length: number) => field(length).check(z.minLength(1));
const scene = {
  title: required(80), condition: field(400), goal: required(400),
  branch: field(400), clue: field(400), secret: field(400),
};
const beat = z.object({ ...scene, status: z.enum(['pending', 'done', 'skipped']) });
export type Beat = z.infer<typeof beat>;
const plan = z.object({
  title: required(80), hook: field(400),
  beats: z.array(beat).check(z.minLength(1), z.maxLength(32)),
});
export type Plan = z.infer<typeof plan>;
const studio = z.object({
  direction: field(800), guiding: z.boolean(), pace: z.enum(['slow', 'natural', 'fast']),
  template: field(1600), plan: z.nullable(plan), active: z.boolean(), dynamic: z.boolean(),
  history: z.array(field(600)).check(z.maxLength(30)),
  simulation: z.array(z.object({ question: required(2000), answer: required(8000) })).check(z.maxLength(12)),
  error: field(300), previous: z.optional(plan), checkedTurn: z.optional(z.int()),
});
export type Studio = z.infer<typeof studio>;
export type Pace = Studio['pace'];
export const emptyStudio: Studio = {
  direction: '', guiding: false, pace: 'natural', template: DEFAULT_TEMPLATE,
  plan: null, active: false, dynamic: true, history: [], simulation: [], error: '',
};

export function readStudios(raw: unknown): Record<string, Studio> {
  const entries: Record<string, Studio> = {};
  if (!raw || typeof raw !== 'object') return entries;
  for (const [key, value] of Object.entries(raw)) {
    if (!key.startsWith('world:') && !key.startsWith('record:')) continue;
    const parsed = studio.safeParse(value);
    if (parsed.success) entries[key] = parsed.data;
  }
  return entries;
}

export const pending = (p: Plan | null) => p?.beats.findIndex(b => b.status === 'pending') ?? -1;

export function checkedStudio(value: Studio): Studio {
  const parsed = studio.safeParse(value);
  if (!parsed.success) throw Error('参谋内容不完整或过长，请缩短后重试。');
  const next = parsed.data;
  if (!next.direction) next.guiding = false;
  if (pending(next.plan) < 0) next.active = false;
  return next;
}

// AI 只生成待演内容。状态和已演历史始终由本机持有。
const draft = z.object({
  title: required(80), hook: field(400),
  beats: z.array(z.object(scene)).check(z.minLength(1), z.maxLength(12)),
});
export function readPlan(raw: unknown, previous?: Plan | null): Plan {
  const parsed = draft.safeParse(raw);
  if (!parsed.success) throw Error('大纲格式不完整，请重新生成。原大纲已保留。');
  const { title, hook, beats } = parsed.data;
  const fixed = previous?.beats.filter(b => b.status !== 'pending') ?? [];
  if (fixed.length + beats.length > 32) throw Error('本章已接近 32 幕上限，请减少后续幕数或新开一章。');
  return { title, hook, beats: [...fixed, ...beats.map(b => ({ ...b, status: 'pending' as const }))] };
}

export function editBeat(plan: Plan, index: number, action: 'done' | 'skip' | 'up' | 'down' | Partial<Beat>): Plan {
  const beats = plan.beats.slice();
  const current = beats[index];
  if (current?.status !== 'pending') throw Error('只能调整尚未上演的幕。');
  if (action === 'up' || action === 'down') {
    const step = action === 'up' ? -1 : 1;
    let target = index + step;
    while (beats[target] && beats[target].status !== 'pending') target += step;
    if (!beats[target]) return plan;
    [beats[index], beats[target]] = [beats[target], current];
  } else if (action === 'done' || action === 'skip') {
    if (action === 'done' && index !== pending(plan)) throw Error('请先完成当前幕。');
    beats[index] = { ...current, status: action === 'done' ? 'done' : 'skipped' };
  } else {
    beats[index] = { ...current, ...action, status: 'pending' };
  }
  return { ...plan, beats };
}

// 每回合仅接收改动，不让模型重写整章。改变进度需要本轮已发表正文中的直接证据。
const adjustment = z.object({
  action: z.enum(['keep', 'done', 'skip', 'revise']),
  reason: z.optional(field(600)), hook: z.optional(field(400)),
  evidence: z.optional(z.union([field(240), z.array(required(240)).check(z.maxLength(6))])),
  changes: z.optional(z.array(z.object({
    index: z.number().check(z.int(), z.minimum(1), z.maximum(32)), ...scene,
  })).check(z.maxLength(12))),
});
export function adjustPlan(plan: Plan, raw: unknown, text: string, input = '') {
  const index = pending(plan);
  if (index < 0) return;
  const current = plan.beats[index];
  const refusal = playerRefusal(input, current);
  const parsed = adjustment.safeParse(raw);
  if (!parsed.success) throw Error('动态调整的回复格式有误。');
  const { evidence: quotes, reason, changes = [], hook } = parsed.data;
  const action = refusal ? 'skip' : parsed.data.action;
  if (action === 'keep') return;
  const normalize = (s: string) => s.replace(/\s/g, '');
  // 有些模型按句返回多段引文。逐句验证，不能用一句真实引文掩盖其他虚构证据。
  const citations = Array.isArray(quotes) ? quotes : quotes ? [quotes] : [];
  const whole = normalize(text);
  const grounded = reason && citations.length > 0 &&
    citations.every(q => normalize(q).length >= 4 && whole.includes(normalize(q)));
  const evidence = citations.join('」「');
  if (!grounded && !refusal)
    throw Error('未在本轮正文中找到对应证据。');
  // 暂停不等于放弃。已发生的不可逆变化仍可让原幕失效。
  if (!refusal && temporaryDetour(input) && action === 'skip' &&
      !/已(?:死|毁|过期|失效|关闭|坍塌|倒塌|被毁)|错过|时限已过|窗口已过|已经离开/.test(evidence ?? '')) return;
  if (action === 'revise' && !changes.length && !hook) throw Error('缺少待修订内容。');
  const beats = plan.beats.slice();
  if (action !== 'revise') beats[index] = { ...beats[index], status: action === 'done' ? 'done' : 'skipped' };
  const changed = new Set<number>();
  for (const { index: id, ...fields } of grounded && parsed.data.action !== 'keep' ? changes : []) {
    // 玩家拒绝优先，模型不能再将这幕写回待演；只接收相关的后续改动。
    if (refusal && id === index + 1) continue;
    if (beats[id - 1]?.status !== 'pending' || changed.has(id)) throw Error('修订涉及已演、跳过或重复的幕。');
    changed.add(id);
    beats[id - 1] = { ...fields, status: 'pending' };
  }
  const label = action === 'done' ? '完成' : action === 'skip' ? '跳过' : '修订';
  const detail = action === 'revise' ? '' : '「' + current.title + '」';
  const info = changed.size ? ' · 调整第 ' + [...changed].join('、') + ' 幕' : '';
  // 日志中的状态来自实际提交结果，模型的自然语言说明可能误报已完成/已跳过。
  const proof = refusal ? '玩家明确拒绝（行动「' + refusal.slice(0, 150) + '」）' :
    '依据本轮正文「' + citations[0] + '」';
  return {
    plan: { ...plan, beats, hook: (grounded && parsed.data.action !== 'keep' && hook) || plan.hook },
    summary: label + detail + info + '。' + proof,
  };
}
