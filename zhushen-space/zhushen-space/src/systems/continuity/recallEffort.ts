import { protocolOf } from '../apiUrl';
import type { NarrativeMessage } from '../narrativeRequest';

// Some relays acknowledge thousands of text tokens but deliver only a service
// placeholder. Never infer this from completion_tokens (can include reasoning).
export function missingRecallBody(text:string, output?:number) {
  return output !== undefined && output >= 1024 && text.length < 96 &&
    new TextEncoder().encode(text).length * 8 < output;
}

// Only an explicit look back, never an action that happens to reference the past.
export function recallOnly(action: string): boolean {
  if (!action || action.length > 500) return false;
  const s=action.replace(/\s+/gu,'');
  if (!/(?:只|仅|单纯)(?:是|想)?(?:回忆|回顾|回想|复盘)|(?:心里|心中|脑海中)(?:复盘|回顾|回忆)[\s\S]*?不(?:联络|行动|联系|走动|推进)/u.test(s)) return false;
  const positive=s.replace(/(?:不要|不再|不)(?:结算|推演后续|联络|联系|走动|行动|推进|发生新交易|替我指图)/gu,'');
  return !/然后|接下来|接着去|随后|之后再|以后再|再(?:去|找|联系|联络|进攻|出发|购买|执行|接取|交付)|一边|同时|立刻|马上|当场|付钱|扣费|结算|交易物品|开箱|发动|出手|拔刀|挥刀|反击|攻击|作战|交战|战斗中|推演|分析|谋划|制定|深度思考|详细推理|规划|<|>/.test(positive);
}

type Endpoint = {modelId:string;protocol?:string;reasoningEffort?:string;omitParams?:string[]};
export function setRecallEffort(body:Record<string,unknown>, api:Endpoint, messages:readonly NarrativeMessage[]) {
  // Limit to the verified OpenAI-compatible Hydrogen route. Never change another
  // model's default, a manually selected value, or the prompt and response limits.
  if (api.reasoningEffort!==undefined || api.omitParams?.includes('reasoning_effort') ||
      body.reasoning_effort!==undefined || protocolOf(api)!=='openai' ||
      !/(?:^|[\]/:])gemini-4-hydrogen(?:-c)?$/i.test(api.modelId)) return;
  const last=messages.at(-1);
  if (last?.role!=='user' || typeof last.content!=='string') return;
  for (let i=messages.length-2;i>=0 && messages[i].role==='system';i--) {
    const s=messages[i].content;
    if (typeof s==='string' && s.startsWith('<本轮记忆核对>\n回忆时直接采用下列已存经历') &&
        s.endsWith('\n</本轮记忆核对>') && s.length<=720) {
      body.reasoning_effort='low';
      return;
    }
  }
}
