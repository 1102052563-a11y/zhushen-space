import { extractDndChoices } from './dndChoices';

// 行动栏与 tips 是尚未发生的候选，不能当成事实核对或作为修订证据。
export function storyFacts(text: string) {
  return extractDndChoices(text).text
    .replace(/<(choices|options|branches|选项|候选行动|tips)(?=\s|>)[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<small\b[^>]*>[\s\S]*?(?:<\/small\s*>|$)/gi, block =>
      /请选择|下一步行动|可选行动|tips\s*[:：]|[1-9]\uFE0F?\u20E3/i.test(block) ? '' : block)
    .replace(/(?:^|\n)\s*(?:请选择[^\n]{0,60}(?:行动|选项)|(?:可选行动|行动选项|tips)\s*[:：])[\s\S]*$/i, '')
    .trim();
}
