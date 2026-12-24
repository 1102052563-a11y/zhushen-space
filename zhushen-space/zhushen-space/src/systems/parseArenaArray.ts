import { lenientJsonParse } from './stateParser';

// 从 AI 输出稳健抽取 JSON 数组（去 ``` 围栏 + 截取 [..]）
export const parseArenaArray = (content: string): any[] => {
  let t = (content || '').replace(/<think[^>]*>[\s\S]*?<\/think>/gi, '').trim()   // 先剥思维链，避免 think 里的方括号被当成数组边界
    .replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  const i = t.indexOf('['); const j = t.lastIndexOf(']');
  if (i >= 0 && j > i) t = t.slice(i, j + 1);
  const v = lenientJsonParse(t);
  return Array.isArray(v) ? v : [];
};
