/** 每个接口独立选择消息格式。原生协议转换和工具参数由各自的适配器负责。 */
export type PromptPostProcessing = 'auto' | 'none' | 'merge' | 'semi' | 'strict' | 'single';

export function readPromptPostProcessing(value: unknown): PromptPostProcessing {
  return value === 'none' || value === 'merge' || value === 'semi' || value === 'strict' || value === 'single'
    ? value : 'auto';
}

type Message = { role: string; content: unknown };

// 文本尽量保留字符串。图文按原顺序展开，不能把图片移到合并后的消息末尾。
function joinContent(a: unknown, b: unknown): unknown {
  if (a === '') return b;
  if (b === '') return a;
  if (typeof a === 'string' && typeof b === 'string') return a + '\n\n' + b;
  const parts = (value: unknown) => Array.isArray(value) ? value : [{ type: 'text', text: value }];
  const left = parts(a);
  const right = parts(b);
  const end = left.at(-1);
  const start = right[0];
  if (end?.type !== 'text' || start?.type !== 'text') return [...left, ...right];
  // 避免生成仅含换行的独立部件，部分接口会把它视为空消息。
  return [...left.slice(0, -1), { ...end, text: end.text + '\n\n' + start.text }, ...right.slice(1)];
}

/** 只处理发送副本，保留重试、切换接口和暂停恢复所需的原始角色与分段。 */
export function postProcessPrompt(messages: Message[], setting?: PromptPostProcessing): Message[] {
  const mode = readPromptPostProcessing(setting);
  // 自动沿用模型适配和协议层的默认规则。原始格式同样不增加可选转换。
  if (mode === 'auto' || mode === 'none' || !messages.length) return messages;
  // 带调用 ID、函数结果等协议字段的对话不能压平或拆散。请求级 tools 不受影响。
  if (messages.some(m => !['system', 'user', 'assistant'].includes(m.role)
    || Object.keys(m).some(key => key !== 'role' && key !== 'content')
    || (typeof m.content !== 'string' && !Array.isArray(m.content)))) return messages;

  const out: Message[] = [];
  const alternating = mode === 'semi' || mode === 'strict';
  let inHistory = false;
  for (const message of messages) {
    if (message.role !== 'system') inHistory = true;
    const role = mode === 'single' || (alternating && inHistory && message.role === 'system')
      ? 'user' : message.role;
    const last = out.at(-1);
    if (last?.role === role) last.content = joinContent(last.content, message.content);
    else out.push({ role, content: message.content });
  }
  if (mode === 'strict') {
    const first = out[0].role === 'system' ? 1 : 0;
    if (out[first]?.role !== 'user') out.splice(first, 0, { role: 'user', content: '（继续）' });
  }
  return out;
}
