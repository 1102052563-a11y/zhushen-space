export const storyRefusalReason = '正文模型拒绝了本次请求，没有可结算的剧情。请调整本轮输入后重新生成正文。';

// 仅匹配整条消息，保留引号、角色名和叙事前后文，避免把人物的拒绝当成模型拒答。
const zhIntro = /^(?:(?:非常|很|十分)?(?:抱歉|对不起|不好意思)[，,。！!]?)?(?:作为(?:一个|一名)?(?:AI|人工智能|语言模型|AI助手|AI语言模型)[，,]?)?我(?:目前|暂时)?(?:无法|不能|没法)/i;
const zhRequest = /^(?:帮助?[你您])?(?:回应|响应|处理|满足|完成|支持|协助|协助完成|答复)(?:这次|这个|这项|本次|这种|此类|此|该|你提出的|您提出的|你的|您的)请求(?:或按(?:照)?(?:此|该|这个)设定生成内容)?$/;
const zhContent = /^(?:(?:帮助?|为)[你您])?(?:(?:按(?:照)?|根据)(?:此|该|这个|你的|您的)(?:设定|要求|请求))?(?:生成|提供|创作|撰写|编写|续写|继续生成|继续创作|继续)(?:此类|这类|这种|相关|这样的|这个|这段|该|你要求的|您要求的)?(?:内容|故事|剧情|文本|角色扮演)$/;
const zhSuggestion = /^(?:(?:但(?:是)?|不过)?[，,]?(?:如果[你您]愿意[，,]?)?我可以(?:帮助?[你您])?|请(?:尝试)?)[^。！？!?]{1,90}$/;
const zhTopic = /改写|重写|创作|生成|版本|话题|主题|故事|剧情|情节|内容|角色扮演|设定|输入|提问|提示词|请求/;

const enIntro = /^(?:(?:(?:i(?:'m| am) )?(?:very )?sorry|i apologize)[,.!]?(?: but)? )?(?:as an? (?:ai|ai language model|language model),? )?i(?: can't| cannot| can not| am unable to|'m unable to) /;
const enRequest = /^(?:help|assist|comply|respond|fulfill|accommodate|support)(?: you)?(?: with| to)? (?:that|this|(?:this|that|your|the) request)$/;
const enContent = /^(?:help (?:you )?(?:to )?)?(?:generate|create|write|produce|provide|continue)(?: (?:this|that|the|such|this kind of|that kind of|the requested))? (?:content|story|roleplay|scenario|text)$/;
const enSuggestion = /^(?:but |however,? )?(?:if you(?:'d like| want),? )?i (?:can|could) (?:help|offer|suggest|write|provide|rewrite|discuss|try|create) [^.!?]{1,160}$/;
const enTopic = /\b(?:rewrite|alternative|version|topic|story|scenario|content|prompt|request|roleplay|something else)\b/;

export function isMvuStoryRefusal(text: string): boolean {
  const body = text.trim();
  if (!body || body.length > 360) return false;
  const zh = body.replace(/\s+/g, '');
  if (zhIntro.test(zh)) {
    const match = zh.replace(zhIntro, '').replace(/[。.!！]$/, '').match(/^([^。.!！，,；;]+)(?:[。.!！，,；;](.+))?$/);
    return !!match && (zhRequest.test(match[1]) || zhContent.test(match[1])) &&
      (!match[2] || (zhSuggestion.test(match[2]) && zhTopic.test(match[2])));
  }
  const en = body.toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
  if (!enIntro.test(en)) return false;
  const [first, other, ...rest] = en.replace(enIntro, '').replace(/[.!]$/, '').split(/[.!;] |, (?=but )/);
  return !rest.length && (enRequest.test(first) || enContent.test(first)) &&
    (other === undefined || (enSuggestion.test(other) && enTopic.test(other)));
}
