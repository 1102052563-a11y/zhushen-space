import type { STPromptEntry, TextGenPreset } from '../store/settingsStore';
import type { NarrativeBudget } from './promptBudget';

export type PresetBudget = Pick<NarrativeBudget, 'active' | 'keepPreset' | 'rule' | 'ruleGroup'>;
export type AppendRule = (tag: string, label: string, content: string, custom?: boolean) => void;

interface PresetAssembly {
  preset?: Pick<TextGenPreset, 'id' | 'builtin' | 'entries'>;
  worldInfo: string;
  budget?: PresetBudget;
  expand: (content: string) => string;
  adaptBuiltin?: (content: string) => string;
  rules: (append: AppendRule) => void;
}

interface Segment { label: string; content: string }
type Role = 'system' | 'user' | 'assistant';
type EntryMessage = Segment & { role: Role };
export interface PresetMessages {
  sysPrompt: string;
  sysSegments: Segment[];
  examples: { role: 'user' | 'assistant'; content: string }[];
  prefill: string;
  tail: EntryMessage[];
  depthInjections: (EntryMessage & { depth: number })[];
  worldbook: { role: Role; content: string; post: boolean } | null;
}

const labelOf = (entry: STPromptEntry) => entry.name || entry.identifier || '(无名)';
const system = (entry: STPromptEntry) => entry.role === 'system' || entry.system_prompt;
const roleOf = (entry: STPromptEntry): Role => system(entry) ? 'system' : entry.role as Role;
const message = (entry: STPromptEntry): EntryMessage => ({
  label: labelOf(entry), role: roleOf(entry), content: entry.content,
});

function placeWorldbook(
  relative: STPromptEntry[], history: number, text: string, segments: Segment[],
): PresetMessages['worldbook'] {
  if (!text) return null;
  // 显式世界书位置优先于 charDescription。没有标记时放在历史后，以免每轮破坏固定前缀。
  const marker = relative.find(e => e.marker && (e.identifier === 'worldInfoBefore' || e.identifier === 'worldInfoAfter'))
    || relative.find(e => e.marker && e.identifier === 'charDescription');
  const post = !marker || (history >= 0 && relative.indexOf(marker) > history);
  const role = marker ? roleOf(marker) : 'system';
  const label = marker
    ? '世界书 → ' + marker.identifier + ' marker（' + role + (post ? ' · 后历史' : ' · 前历史') + '）'
    : '前端 · 世界书信息（独立消息 · 楼层后 · 稳定前缀外·利于缓存）';
  segments.push({ label, content: text });
  return { role, content: '<世界书信息>\n' + text + '\n</世界书信息>', post };
}

/** 先按预设顺序筛选，再用同一个展开上下文依次求值，最后按 chatHistory 切分消息。
 *  仅前端追加规则允许按预算分组，预设块、世界书、示例、预填及深度注入各自保留原有顺序。 */
export function assemblePresetMessages({ preset, worldInfo, budget, expand, rules, adaptBuiltin }: PresetAssembly): PresetMessages {
  const stockSource = !!preset?.builtin || !!preset?.id?.startsWith('builtin:');
  const enabled = (preset?.entries ?? [])
    .filter(e => e.enabled && (e.marker || !budget || budget.keepPreset(stockSource, e.identifier, e.content || '')))
    .map(e => ({ ...e, content: expand(stockSource && adaptBuiltin ? adaptBuiltin(e.content || '') : e.content || '') }));
  const relative = enabled.filter(e => e.injection_position !== 1);
  const history = relative.findIndex(e => e.marker && e.identifier === 'chatHistory');
  const before = history >= 0 ? relative.slice(0, history) : relative;
  const after = history >= 0 ? relative.slice(history + 1) : [];

  const sysSegments: Segment[] = before
    .filter(e => !e.marker && system(e) && e.content)
    .map(e => ({ label: '预设块 · ' + labelOf(e), content: e.content }));
  if (!sysSegments.length) sysSegments.push({
    label: '⚠ 预设无启用的 system 块（仅用最简默认）',
    content: '你是一个沉浸式文字RPG的故事叙述者。',
  });
  const sysParts = sysSegments.map(s => s.content);
  // 世界书是独立消息，面板展示其原文，不拼入 system。
  const worldbook = placeWorldbook(relative, history, worldInfo, sysSegments);
  const groups: Record<'fixed' | 'scene' | 'data', Segment[]> = { fixed: [], scene: [], data: [] };
  rules((tag, label, full, custom = false) => {
    const selected = budget ? budget.rule(tag, full, custom) : full;
    const content = adaptBuiltin && !custom ? adaptBuiltin(selected) : selected;
    if (full && !content) return;
    groups[budget?.ruleGroup(tag) ?? 'fixed'].push({ label, content: `<${tag}>\n${content}\n</${tag}>` });
  });
  for (const group of [groups.fixed, groups.scene, groups.data]) {
    for (const segment of group) {
      sysSegments.push(segment);
      sysParts.push(segment.content);
    }
  }

  const examples = before
    .filter(e => !e.marker && !system(e) && e.content && e.identifier !== 'prefill')
    .map(e => ({ role: e.role as 'user' | 'assistant', content: e.content }));
  const tail = after
    .filter(e => !e.marker && e.content && e.identifier !== 'prefill')
    .map(message);
  const depthInjections = enabled
    .filter(e => e.injection_position === 1 && e.content && e.identifier !== 'prefill')
    .map(e => ({ ...message(e), depth: typeof e.injection_depth === 'number' ? e.injection_depth : 4 }));
  const prefill = enabled.find(e => e.identifier === 'prefill' && e.role === 'assistant' && e.content)?.content ?? '';
  return { sysPrompt: sysParts.join('\n\n'), examples, prefill, depthInjections, sysSegments, tail, worldbook };
}
