import type { ApiConfig } from '../../store/settingsStore';
import type { PromptTask } from './index';

const strings = { type: 'array', items: { type: 'string' } };
const indexFields = ['largeSummaries', 'smallSummaries', 'characters', 'items', 'player'];
const indexSchema = {
  type: 'object', required: indexFields,
  properties: Object.fromEntries(indexFields.map(key => [key, strings])),
};
const summarySchema = {
  type: 'object', required: ['title', 'text', 'characters', 'items', 'threads'],
  properties: {
    title: { type: 'string' }, text: { type: 'string' }, characters: strings, items: strings,
    threads: { type: 'array', items: {
      type: 'object', required: ['status'],
      properties: { id: { type: 'string' }, text: { type: 'string' },
        status: { type: 'string', enum: ['open', 'active', 'uncertain', 'done'] } },
    } },
  },
};

// 只处理确定的模型/协议组合。手动选文风不代表更换供应商，也不自动开通其他付费工具。
export function modelRequestParameters(body: Record<string, unknown>, api: ApiConfig, task: PromptTask | undefined) {
  if (!task) return;
  const model = String(body.model || api.modelId);
  // 仅这三种档案请求是纯对象。合并小总结、任务结算、正文、顶层数组均保留原协议。
  const schema = task === 'storyIndex' ? indexSchema
    : task === 'storySmall' || task === 'storyLarge' ? summarySchema : undefined;
  if (/(?:^|[^a-z])gemini-3\.8-flash(?:$|[/:@-])/i.test(model)) {
    for (const key of ['temperature', 'top_p', 'top_k', 'n', 'candidate_count']) delete body[key];
    if (Number(body.max_tokens) > 65536) body.max_tokens = 65536;
    const effort = body.reasoning_effort ?? api.reasoningEffort;
    if (effort) body.reasoning_effort = effort === 'none' ? 'low' : effort === 'max' ? 'high' : effort;
    if (schema && (api.protocol === 'gemini' || api.protocol === 'vertex') && !body.response_format)
      body.response_format = { type: 'json_schema', json_schema: { schema } };
    return;
  }
  if (!/(?:^|[^a-z])deep[-_ ]?seek(?=$|[^a-z])/i.test(model)) return;
  if (Array.isArray(body.tools)) {
    const tools = body.tools.filter(t => !t?.google_search && !t?.googleSearch);
    if (tools.length) body.tools = tools;
    else delete body.tools;
  }
  // 部分 DeepSeek V4 兼容路由不识别 reasoning_effort=none，也可能忽略关闭请求。只转换玩家主动选的关闭档。
  // 关闭适配、空档位、非 V4 中转以及其他协议都沿用原参数。格式设置仍只限直连。
  const direct = /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(api.baseUrl);
  if (api.protocol === 'anthropic') return;
  const effort = body.reasoning_effort ?? api.reasoningEffort;
  const relayV4 = (!api.protocol || api.protocol === 'openai') && /deep[-_ ]?seek[-_ /]?v4(?:$|[.\/:_ -])/i.test(model);
  if (!direct && !(relayV4 && effort === 'none')) return;
  if (effort === 'none') {
    body.thinking ??= { type: 'disabled' };
    delete body.reasoning_effort;
  } else if (effort) {
    body.reasoning_effort = effort;
  }
  if (direct && schema && !body.response_format) body.response_format = { type: 'json_object' };
}
