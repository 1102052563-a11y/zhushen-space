import { resolveApiChain, useSettings } from '../store/settingsStore';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { stripLeakedThinking } from './stateApply';
import { parseAllCharCommands, parseAllItemCommands } from './stateParser';
import { hasEvolutionOutput } from './evolutionSafety';
import { evolutionObject, repairEvolutionText, type RepairReporter } from './standardRepair';
import { sameWorld } from './worldScope';

export interface EvolutionGuard {
  turn: number;
  signal?: AbortSignal;
  current(): boolean;
  latest(): boolean;
}

export interface EvolutionContext {
  currentTurn(): number;
  evolutionTurn(turn?: number, phase?:
    | 'item' | 'player' | 'misc' | 'npc' | 'pet' | 'faction'
    | 'territory' | 'team' | 'subprof' | 'cosmos'): EvolutionGuard;
}

/** 切换世界或离开后重新进入同名世界，都不能把上一份正文的回复写回来。 */
export function bindEvolutionWorld(guard: EvolutionGuard): EvolutionGuard {
  const { worldName, lastWorldSettleAt } = useMisc.getState();
  return { ...guard, current: () => {
    const live = useMisc.getState();
    return guard.current() && live.lastWorldSettleAt === lastWorldSettleAt &&
      (live.worldName === worldName || sameWorld(live.worldName, worldName));
  } };
}

/** 正文决定是否延后发放物品时，与实际执行选用同一条路由。 */
export function evolutionRoute(target: 'item' | 'player') {
  const settings = useSettings.getState();
  const shared = settings.textUseSharedApi ? settings.api : settings.textApi;
  if (target === 'item') {
    const state = useItems.getState();
    return resolveApiChain(target, state.itemUseSharedApi ? shared : state.itemApi);
  }
  const state = usePlayer.getState();
  return resolveApiChain(target, state.playerUseSharedApi ? shared : state.playerApi);
}

/** 沿用正文预设中明确指定的采样参数，其余由接口自行决定。 */
export function evolutionSampling() {
  const settings = useSettings.getState();
  const preset = settings.textPresets.find(p => p.id === settings.activeTextPresetId) ?? settings.textPresets[0];
  const extra: Record<string, unknown> = {};
  if (preset?.temperature != null) extra.temperature = preset.temperature;
  if (preset?.max_tokens != null) extra.max_tokens = preset.max_tokens;
  if (preset?.top_p != null && preset.top_p > 0 && preset.top_p <= 1) extra.top_p = preset.top_p;
  return extra;
}

/** 先去掉模型推演，避免其中的示例抢占正式指令或 JSON。未闭合的推演不能作为结算依据。 */
function formalReply(reply: string) {
  const text = stripLeakedThinking(reply)
    .replace(/<([a-z]+_cot|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi, '').trim();
  return /<\/?(?:think|thinking|thought|[a-z]+_cot|reasoning|analysis)\b/i.test(text) ? '' : text;
}

export function evolutionReply(reply: string, label: string, requireCommands = true, repair?: RepairReporter) {
  const formal = formalReply(reply);
  const text = requireCommands ? repairEvolutionText(formal, label, repair) : formal;
  if (!text || (requireCommands && !hasEvolutionOutput(text))) {
    const missing = ['state', 'upstore', 'edit'].find(tag =>
      new RegExp('<' + tag + '\\b(?![^>]*\\/\\s*>)[^>]*>', 'i').test(text)
      && !new RegExp('</' + tag + '\\s*>', 'i').test(text));
    const detail = !text ? '未提取到可用的正式内容'
      : missing ? '缺少闭合标签 </' + missing + '>'
      : '未识别到所需的指令块，请核对输出格式';
    throw Error('未收到完整的' + label + '更新指令，' + detail);
  }
  return text;
}

/** 多块回复只有整批闭合才可结算。首块完整、末块截断时同样不能只执行前半批。 */
export function completeEvolutionCommands(reply: string, label: string, allowBare = false, repair?: RepairReporter) {
  if (/<\/?(?:UpdateVariable|JSONPatch)\b/i.test(formalReply(reply))) throw Error(label + '返回了 MVU 指令，常规模式不能混用');
  const text = allowBare ? repairEvolutionText(evolutionReply(reply, label, false), label, repair)
    : evolutionReply(reply, label, true, repair);
  let open = '';
  let hasBlock = false;
  for (const match of text.matchAll(/<(\/?)(state|upstore|edit)\b([^<>]*)/gi)) {
    const [, closing, tag, tail] = match;
    if (text[match.index! + match[0].length] !== '>' || (closing ? open !== tag.toLowerCase() : open)) {
      throw Error(label + '更新指令不完整');
    }
    open = closing || /\/\s*$/.test(tail) ? '' : tag.toLowerCase();
    hasBlock = true;
  }
  if (open) throw Error(label + '更新指令不完整，缺少闭合标签 </' + open + '>');
  if (!allowBare && !hasBlock) throw Error(label + '更新指令不完整，缺少 state、upstore 或 edit 指令块');
  const outside = text.replace(/<(state|upstore|edit)\b(?![^>]*\/\s*>)[^<>]*>[\s\S]*?<\/\1\s*>|<(state|upstore|edit)\s*\/>/gi, '\n')
    .replace(/<(weatherfx|arcJudgment|storySummary)\b[^>]*>[\s\S]*?<\/\1>/gi, '').trim();
  if (outside && hasBlock && /^(?:\s*[-*•]?\s*)(?:[a-zA-Z]+\s*[(（]|[\w.\u4e00-\u9fff]+\s*[+\-＋－]?\s*[=＝])/m.test(outside)) {
    throw Error(label + '更新指令不完整，存在块外指令');
  }
  if (!hasBlock && allowBare && outside && !/^无变化[。.]?$/.test(outside)) throw Error(label + '缺少完整、可识别的更新指令');
  if (/物品|主角/.test(label)) {
    for (const [block, tag, inner] of text.matchAll(/<(state|upstore|edit)\b(?![^>]*\/\s*>)[^<>]*>([\s\S]*?)<\/\1>/gi)) {
      if (!inner.trim()) continue;
      const valid = tag.toLowerCase() === 'state' ? /^\s*[\w.\u4e00-\u9fff:-]+\s*[-+]?=\s*\S/m.test(inner)
        : /物品/.test(label) ? parseAllItemCommands(block).length : parseAllCharCommands(block).length;
      if (!valid) throw Error(label + ' 的 <' + tag + '> 中没有可解析的更新指令');
    }
  }
  if (label === '杂项') {
    const blocks = [...text.matchAll(/<upstore\s*>([\s\S]*?)<\/upstore>/gi)];
    if (blocks.length > 1) {
      repair?.(['按返回顺序合并多段杂项与任务指令']);
      let first = true;
      return text.replace(/<upstore\s*>[\s\S]*?<\/upstore>/gi, () => {
        if (!first) return '';
        first = false;
        return '<upstore>' + blocks.map(b => b[1]).join('\n') + '</upstore>';
      });
    }
  }
  return text;
}

/** 独立 JSON 演化没有指令块，仍只允许一个完整对象，不从截断数组中截取片段。 */
export function parseEvolutionJson(reply: string, repair?: RepairReporter) {
  const raw = formalReply(reply);
  const text = raw.replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1').trim();
  const start = text.search(/[{｛]/);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf('｝'));
  if (start < 0 || end !== text.length - 1 || !/^(?:(?:结果|json|正式结果|以下是结果)\s*[:：]?\s*)?$/i.test(text.slice(0, start))) return null;
  try {
    const data = evolutionObject(text.slice(start, end + 1), repair);
    if (raw !== text || start || end !== text.length - 1) repair?.(['提取唯一的完整 JSON 对象']);
    return data;
  } catch { return null; }
}

/** 兼容带代码围栏和简短前后说明的登场、物资与其他 JSON 回复。保留旧版解析失败时的空值。 */
export function parseEntryJson(reply: string): any {
  const text = formalReply(reply).replace(/^\x60{3}(?:json)?/i, '').replace(/\x60{3}$/i, '').trim();
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  try { return JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text); }
  catch { return null; }
}
