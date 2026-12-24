/** 与服务无关的正文提词。把剧情和名单作为资料传一次，不把资料本身继续当模板展开。 */
export const TAG_STORY_TEMPLATE = `从正文按时间选出 \${image_count} 个不同的瞬间，分别写成一张独立插图的英文 Danbooru 标签。
按画面依次写人数、性别、外貌、衣着、动作表情、环境、光影、构图。遵循角色 DNA 的形态、固定外貌与画像标签，服装以当前穿搭为准。只写镜头中出现的角色，不凭外貌猜性别，非人形保留原形。省略重复标签、画师串、负面词、分格和说明。
按实际画面标注等级。锚点逐字摘录正文中连续的 8～30 字，不可改写。`;

export const NATURAL_STORY_TEMPLATE = `从正文按时间选出 \${image_count} 个不同的瞬间，分别写一段可独立成图的简洁中文描述，统一动漫 CG 插画风格。
交代主体、动作、表情、场景、光照、镜头构图。只写镜头中的角色，沿用角色 DNA 的固定外貌、性别和形态，服装以当前穿搭为准。多人时分清每个人的动作和位置。避免重复描述、标签权重、拼图和字幕。
画面保持安全，等级填写 sfw。锚点逐字摘录正文中连续的 8～30 字，不可改写。`;

export interface StoryContext {
  story: string;
  charsFull: string;
  count: number;
  time: string;
  location: string;
}
export type StoryPromptMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export function storyMessages(template: string, ctx: StoryContext, tags: boolean): StoryPromptMessage[] {
  const fields: Record<string, string> = {
    story_text: ctx.story, onscreen_characters_full: ctx.charsFull || '（无）',
    current_time: ctx.time || '未设定', current_location: ctx.location || '未设定',
    entry_decision_new_characters: '见正文', image_count: String(ctx.count),
  };
  const used = new Set<string>();
  const fill = (key: string) => {
    if (used.has(key) && (key === 'story_text' || key === 'onscreen_characters_full')) return '（见前文）';
    used.add(key);
    return fields[key];
  };
  const instructions = (template.trim() || (tags ? TAG_STORY_TEMPLATE : NATURAL_STORY_TEMPLATE))
    .replace(/\$\{(story_text|onscreen_characters_full|current_time|current_location|entry_decision_new_characters|image_count)\}/g,
      (_, key: string) => fill(key));
  const context = [
    !used.has('onscreen_characters_full') && '角色 DNA\n' + fields.onscreen_characters_full,
    !used.has('current_time') && ctx.time && '时间 ' + ctx.time,
    !used.has('current_location') && ctx.location && '地点 ' + ctx.location,
    !used.has('story_text') && '正文\n' + ctx.story,
  ].filter(Boolean);
  context.push(`仅返回 ${ctx.count} 个 <image> 块，格式如下\n<image><anchor>原文片段</anchor><nsfw_rating>sfw</nsfw_rating><prompt>${tags ? '英文标签' : '中文画面描述'}</prompt></image>`);
  return [{ role: 'system', content: instructions }, { role: 'user', content: context.join('\n\n') }];
}
