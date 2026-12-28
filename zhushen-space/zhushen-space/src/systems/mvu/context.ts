import { useSettings } from '../../store/settingsStore';
import type { MvuContextStats } from '../../store/mvuContextStats';
import { buildMvuSnapshot } from './snapshot';
import { buildMvuPrompt } from './protocol';
import { contextBudget, readMvuContext, type MvuContextOptions } from './contextOptions';
import { indexCast, selectCast, type CastIndex } from './contextCast';
import { selectLoadout } from './contextLoadout';
import { selectWorld } from './contextWorld';
import { object, type Row } from './contextRows';

type Base = { data: Row; rules: string };
type Phase = MvuContextStats['phase'];
export interface MvuContext {
  options: MvuContextOptions;
  turn: number;
  budget: number;
  recent: string;
  index: CastIndex;
  /** 分组重算时，仅这些操作使用看过本轮正文的视图。 */
  storyIndices?: readonly number[];
}

// 此处只读取行动前的索引。独立更新的二次筛选不能借用结算后的背包或事后状态。
export function captureContext(data: Row, recent = '', preview = false, replayOptions?: MvuContextOptions): MvuContext {
  const options = readMvuContext(replayOptions ?? useSettings.getState().mvuContext);
  const turn = Number(object(data.杂项)._累计回合 ?? 0) + Number(preview);
  const budget = turn > options.fullTurns ? contextBudget(options) : 0;
  return { options, turn, budget, recent: budget ? recent.slice(-5000) : '', index: budget ? indexCast(data) : {} };
}

const end = '</status_current_variable>';
const notice = '本表按行动精简。省略不表示消失或数值归零，不据此重建、整组覆盖或删除。仅操作可见编号和字段。离场索引只读，提及不等于返场。面板收支已入账，不重复结算。';
const portion = (prompt: string, phase: Phase) => phase === '正文参考'
  ? prompt.slice(0, prompt.lastIndexOf(end) + end.length) : prompt;

// 从最终 YAML 的顶层边界计量，避免为估算分项再次序列化整个档案。
function breakdown(text: string) {
  const body = text.slice(text.indexOf('<status_current_variable>\n') + '<status_current_variable>\n'.length, text.lastIndexOf(end));
  const sections: Record<string, number> = {};
  let start = 0, key = '';
  for (const match of body.matchAll(/^([^\s:]+):/gmu)) {
    if (key) sections[key] = match.index! - start;
    start = match.index!;
    key = match[1];
  }
  if (key) sections[key] = body.length - start;
  sections['规则与协议'] = text.length - Object.values(sections).reduce((a, b) => a + b, 0);
  return sections;
}

export function projectMvuContext(base: Base, input: string, story: string, phase: Phase,
  policy = captureContext(base.data), originalBody = buildMvuPrompt(base.data, base.rules)) {
  const { budget, turn } = policy;
  const original = portion(originalBody, phase).length;
  let data = base.data, prompt = originalBody, sleeping = 0, awakened = 0;
  let retained: Record<string, number> | undefined;
  if (budget) {
    // 以整条记录降级。不得截断 YAML、协议、已结算凭据或正在使用的核心资料。
    for (const scale of [1, 0.35, 0]) {
      const selection = { ...policy, input, story, scale };
      const cast = selectCast(base.data, selection, policy.index);
      const world = selectWorld(base.data, base.rules, selection);
      const counts: Record<string, number> = {};
      const view = { ...base.data, ...cast.view, ...selectLoadout(base.data, selection, counts), ...world.view, _精简说明: notice };
      const candidate = buildMvuPrompt(view, world.rules);
      const size = portion(candidate, phase).length;
      if (scale === 1 || size < portion(prompt, phase).length) {
        data = view;
        prompt = candidate;
        sleeping = cast.sleeping;
        retained = counts;
        awakened = cast.awakened;
      }
      if (size <= budget) break;
    }
  }
  const sent = portion(prompt, phase);
  const stats: MvuContextStats = {
    turn, phase, full: !budget, budget, original, sent: sent.length, sleeping, awakened, sections: breakdown(sent),
    ...(retained ? { retained } : {}),
  };
  return { prompt, data, stats };
}

/** 仅自定义预设实际使用变量宏时才生成。防止宏把刚省略的旧档重新展开。 */
export function contextForMacros(base: Base, input: string) {
  const policy = captureContext(base.data);
  return policy.budget ? projectMvuContext(base, input, '', '随正文', policy).data : base.data;
}

/** 设置页试算，不触发 API、修改回合计数或覆盖实际请求统计。 */
export function previewMvuContext(input = '') {
  const base = buildMvuSnapshot(input);
  const policy = captureContext(base.data, '', true);
  return projectMvuContext(base, input, '', useSettings.getState().mvuSeparate ? '独立更新' : '随正文', policy);
}
