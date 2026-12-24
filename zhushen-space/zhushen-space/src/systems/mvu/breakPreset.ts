import type { STPromptEntry, TextGenPreset, useSettings } from '../../store/settingsStore';
import type { PromptMessage } from '../narrativeDiagnostics';
import { resolveActivePreset } from '../presetStartup';
import { formatMvuVariable, formatMvuMacro } from './protocol';

type Settings = Pick<ReturnType<typeof useSettings.getState>,
  'textPresets' | 'activeTextPresetId' | 'activeTextPresetName' | 'mvuBreak'>;
type Context = {
  input: string;
  story: string;
  data: Record<string, unknown>;
  world: string;
  prompt: string;
};

const placeholders = new Set([
  'worldInfoBefore', 'worldInfoAfter', 'personaDescription', 'charDescription',
  'charPersonality', 'scenario', 'dialogueExamples', 'chatHistory',
]);

function isText(e: STPromptEntry) {
  return !!e && e.enabled !== false && !e.marker && (e.injection_position === 1 || !placeholders.has(e.identifier)) &&
    ['system', 'user', 'assistant'].includes(e.role) && typeof e.content === 'string' && !!e.content.trim();
}

function checkPreset(preset: TextGenPreset) {
  if (!Array.isArray(preset.entries) || !preset.entries.some(isText)) {
    throw Error('MVU 预设「' + preset.name + '」没有启用的有效提示词，请检查预设条目。');
  }
}

/** 独立更新只读已有预设。选择其他预设时不能回落到正文预设或更改正文的激活项。 */
export function resolveMvuBreakPreset(settings: Settings): TextGenPreset | undefined {
  const { strategy, presetId } = settings.mvuBreak;
  if (strategy !== 'current' && strategy !== 'other') return;
  let preset: TextGenPreset | undefined;
  if (strategy === 'current') {
    preset = resolveActivePreset(settings);
    if (!preset) throw Error('当前没有可用的正文预设，请先选择正文预设。');
  } else {
    if (!presetId?.trim()) throw Error('请先在「演化调度 → MVU 破限方案」中选择变量更新预设。');
    const matches = settings.textPresets.filter(p => p?.id === presetId);
    preset = matches.find(p => !p.builtin) ?? matches[0];
    if (!preset) throw Error('找不到指定的 MVU 预设，请在「演化调度 → MVU 破限方案」中重新选择。');
  }
  checkPreset(preset);
  return preset;
}

// 严格按本轮快照一次性替换。变量值和行动中的宏不再解释，不运行预设脚本或正则。
export function mvuExpander({ data, input }: Pick<Context, 'data' | 'input'>, worldBook = false) {
  const name = formatMvuVariable(data, 'stat_data.主角.姓名') || '主角';
  const macro = /\{\{\s*(user|char|lastUserMessage|format_message_variable\s*::\s*(stat_data(?:\.[^{}\n]+)?))\s*\}\}/gi;
  return (text: string) => text.replace(macro, (_, key: string, path?: string) => {
    if (path) {
      const key = path.trim().replace(/^stat_data/i, 'stat_data');
      return worldBook && key === 'stat_data' ? '（见本轮变量表）' : formatMvuMacro(data, key);
    }
    return key.toLowerCase() === 'lastusermessage' ? input : name;
  });
}

// 前端只有一名主角。酒馆的人设、角色与场景占位符使用行动前的同一份资料。
const fields = new Map([
  ['personaDescription', ['主角档案.身份', '主角档案.背景']],
  ['charDescription', ['主角.姓名', '主角.外观', '主角档案.职业']],
  ['charPersonality', ['主角档案.性格', '主角档案.性格详情']],
  ['scenario', ['世界.名称', '世界.时间', '世界.地点', '世界.天气']],
]);

/** 额外模型只接收当轮事实。按酒馆的顺序与深度定位条目，最终任务由本机 MVU 协议提供。 */
export function mvuPresetMessages(preset: TextGenPreset, context: Context): PromptMessage[] {
  checkPreset(preset);
  const expand = mvuExpander(context);
  const ordered: PromptMessage[] = [];
  const injections: { message: PromptMessage; depth: number; order: number }[] = [];
  let historyIndex: number | undefined;
  const world = context.world; // 已在回合检查点写入前展开，避免二次解释快照中的宏。
  let worldPlaced = false;
  let hasText = false;
  for (const entry of preset.entries) {
    if (!entry || entry.enabled === false) continue;
    const id = entry.identifier;
    if (entry.injection_position !== 1 && placeholders.has(id)) {
      if (id === 'chatHistory') historyIndex ??= ordered.length;
      if ((id === 'worldInfoBefore' || id === 'worldInfoAfter') && !worldPlaced && world.trim()) {
        ordered.push({ role: 'system', content: world });
        worldPlaced = true;
      }
      const content = fields.get(id)?.map(path => formatMvuVariable(context.data, 'stat_data.' + path)).filter(Boolean).join('，');
      if (content) ordered.push({ role: 'system', content });
      continue;
    }
    if (!isText(entry)) continue;
    const content = expand(entry.content);
    if (!content.trim() || content === context.prompt) continue;
    hasText = true;
    const message = { role: entry.system_prompt ? 'system' : entry.role, content };
    if (entry.injection_position === 1) {
      const depth = entry.injection_depth;
      const order = entry.injection_order;
      injections.push({ message, depth: typeof depth === 'number' && Number.isFinite(depth) ? Math.max(0, Math.trunc(depth)) : 4,
        order: typeof order === 'number' && Number.isFinite(order) ? order : 100 });
    } else ordered.push(message);
  }
  if (!hasText) throw Error('MVU 预设展开后没有有效提示词，请检查宏和启用的条目。');

  // 深度从末尾回数：0 是任务，1 是观察结束，2 及以上位于当轮事实之前。同深度保留排序和原始次序。
  injections.sort((a, b) => b.depth - a.depth || a.order - b.order);
  const at = (depth: number) => injections.filter(m => Math.min(m.depth, 2) === depth).map(m => m.message);
  const history = historyIndex ?? ordered.length;
  // 用一条消息保留观察边界，原生协议抽走 system 时也不会拆开事实与标签。
  const observed = JSON.stringify({ 玩家行动: context.input, 本轮正文: context.story });
  return [
    ...ordered.slice(0, history),
    ...(!worldPlaced && world.trim() ? [{ role: 'system', content: world }] : []),
    ...at(2), { role: 'user', content: '<past_observe>\n' + observed + '\n</past_observe>' }, ...at(1),
    ...ordered.slice(history), ...at(0), { role: 'system', content: context.prompt },
    { role: 'user', content: '只输出一个完整的 <UpdateVariable> 更新块。不要续写剧情、解释或添加代码围栏。' },
  ];
}
