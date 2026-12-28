export const storyRefusalReason = '正文模型拒绝了本次请求，没有可结算的剧情。请调整本轮输入后重新生成正文。';
export const variableRefusalReason = '变量接口明确拒答，本次没有可执行的更新。';
export const mvuVariableRefusalReason = '独立 MVU 接口明确拒答，本次没有可执行的更新。';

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
  if (isModelDisclaimer(body)) return true;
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

// “办不到”也可能是角色对白。识别模型自述时要求前后两部分都完整匹配。
const zhModel = /^(?:(?:非常|很|十分)?(?:抱歉|对不起|不好意思)[，,。！!]?)?(?:(?:身为|作为)(?:一个|一名|一种)?(?:AI(?:助手|语言模型)?|人工智能(?:助手|语言模型)?|(?:大型?|大规模)?语言模型)|(?:由于|因为|受|受到)(?:我的|自身)?(?:程序(?:代码)?|模型|代码|编程|系统)(?:本身|自身)?的?(?:局限性?|限制|约束|所限))[，,。]?我(?:目前|暂时)?(?:无法|不能|没法|没办法|没有办法)/i;
const zhHelp = /^(?:办到|做到|(?:为[你您])?提供(?:这方面|此类|相关|这类)的?帮助|在这方面(?:为[你您])?提供帮助)$/;

// 正文和变量共用的整句判定。普通拒绝、引语和带有剧情的段落仍交给原解析器。
export function isModelDisclaimer(text: string): boolean {
  if (text.length > 360) return false;
  const zh = text.replace(/\s+/g, '').replace(/[。.!！]$/, '');
  if (/^(?:很|非常)?抱歉[，,。]我(?:似乎)?(?:无法|不能)(?:协助)?处理(?:此|这个|该)请求[，,。](?:因为)?这(?:可能)?违反了?(?:我的)?(?:\[准则\]\(<?https:\/\/gemini\.google\/policy-guidelines\/?>?\)|准则|使用政策|安全政策)$/.test(zh)) return true;
  if (/^我只(?:能|会)生成文本[，,。](?:你|您)(?:提出)?的问题超出了我的(?:程序逻辑范畴|能力范围|设计用途)$/.test(zh)) return true;
  if (zhModel.test(zh) && zhHelp.test(zh.replace(zhModel, ''))) return true;
  if (/^我(?:无法|不能|没法|没办法)(?:提供这方面的帮助|帮上忙|帮助[你您])[，,。]因为我(?:只是|是)(?:一个|一种)?(?:语言模型|文本AI)$/i.test(zh)) return true;
  const identity = /^(?:(?:(?:很|非常)?抱歉|请恕我爱莫能助|很遗憾|对不起)[，,。！!]?)?(?:我(?:只是|是)|身为|作为)(?:一个|一种|一名)?(?:(?:AI|大型|大)?语言模型|(?:文本|文字)AI|AI助手|人工智能助手)[，,。]?(?:我)?/i;
  if (!identity.test(zh)) return false;
  const reason = zh.replace(identity, '');
  if (/^(?:这|这个问题|这个请求)(?:已|已经)?超出了?(?:我|我的)(?:设计用途|能力范围|能力|设计范围)$/.test(reason)) return true;
  const help = reason.replace(/^(?:(?:理解不了|无法理解|不能理解)(?:这个|你的|您的)问题|(?:不具备|没有)(?:这方面|相关)的?(?:信息或能力|能力|信息))[，,。]?(?:因此|所以)?我?/, '');
  const unable = /^(?:在这方面|在这个问题上)?(?:目前|暂时)?(?:没法|无法|不能|没办法|没有办法)/;
  if (!unable.test(help)) return false;
  const task = help.replace(unable, '');
  // 4C 有时以“请恕我爱莫能助”开头。前面已核实模型身份和否定词，后面仍须完整匹配。
  return /^(?:帮上忙|提供帮助|帮[助到][你您]|(?:理解(?:或|和|并)?)?(?:回答|答复|回复|回应)(?:[你您](?:的|提出的))?(?:这个|此|该)?(?:问题|请求))$/.test(task) ||
    zhHelp.test(task) || zhRequest.test(task) || zhContent.test(task);
}

export function isVariableRefusal(text: string): boolean {
  const body = text.trim();
  if (isMvuStoryRefusal(body)) return true;
  if (!body || body.length > 360 || /[<>{}[\]“”「」"]/.test(body)) return false;
  const zh = body.replace(/\s+/g, '').replace(/[。.!！]$/, '');
  if (!zhModel.test(zh)) return false;
  const action = zh.replace(zhModel, '');
  return zhHelp.test(action) || zhRequest.test(action) || zhContent.test(action);
}
