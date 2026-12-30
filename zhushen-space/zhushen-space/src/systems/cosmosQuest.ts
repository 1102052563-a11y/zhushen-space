import { useCosmos } from '../store/cosmosStore';
import { usePlayer } from '../store/playerStore';
import type { CosmosEvent } from './cosmosEvents';

function activePath(event: CosmosEvent) {
  if (event.stage !== '已结束' && event.taskState === '进行中' && event.selected != null)
    return event.paths[event.selected];
}

export function cosmosQuestDraft(event: CosmosEvent): string {
  const path = activePath(event);
  return path ? `我继续执行虚空委托「${path.title}」，尝试${path.goal.replace(/[。.!！]+$/, '')}。` : '';
}

/** 只交代当前玩家已选目标，不能提前泄露另一条路线或让模型把预期后果写成事实。 */
export function cosmosQuestInstruction(event: CosmosEvent): string {
  const path = activePath(event);
  if (!path) return '';
  return `【跨世界虚空委托】${event.name} · 已接取「${path.title}」，目标为${path.goal.replace(/[。.!！]+$/, '')}。` +
    '只在本轮行动确实相关时推进。必须由主角实际达成全部条件，接取、赶路、传闻、他人代办和部分进度都不算完成。' +
    `只有本轮确已达成时，在正文独立一行写「【虚空委托·${path.title}】已完成，」后紧接完整目标原句，写成一句。其余情况不写此行。` +
    '委托由本地记录，禁止另建普通任务、写入变量表、发放货币物品或预先宣布事件结局。';
}

const compact = (s: string) => s.normalize('NFKC').replace(/[\s*「」『』《》【】“”"‘’'\[\]·,。.:!、；;]/gu, '');
const goalKey = (s: string) => compact(s).replace(/^(?:将|把)/, '')
  .replace(/(?:顺利地?|成功地?|安全地?(?=抵达|到达|护送|撤离|返回)|亲手|亲自|终于|如期|正式|的|了)/g, '');

/** 只核对此楼已提交的正文。不能用输入、模型推演、他人的发言或新建任务本身作为验收。 */
export function cosmosQuestEvidence(event: CosmosEvent, narrative: string): string | undefined {
  const path = activePath(event);
  if (!path || !narrative) return;
  const target = goalKey(path.goal);
  if (target.length < 4) return;
  const title = compact(path.title);
  const actors = [usePlayer.getState().profile.name, '你', '我', '主角'].filter(Boolean).map(compact).filter(Boolean);
  const story = narrative
    .replace(/<((?:\w+_)?(?:think|thinking|reasoning|analysis|cot)|state|upstore|edit|UpdateVariable|JSONPatch|choices|options|选项|思考|通讯)(?=[\s>])[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '\n')
    .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|<!--[^]*?(?:-->|$)/g, '\n')
    .replace(/“[^”]*(?:”|$)|"[^"]*(?:"|$)|‘[^’]*(?:’|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|'[^']*'/g,
      quote => !/[\n。！？!?]/.test(quote) && (target.includes(compact(quote)) || title === compact(quote)) ? quote : '引语');
  const denied = /没有|并未|未能|未完成|尚未|未达成|没能|还没|仍未|不算|不曾|并非|无法|不能|失败|中止|取消|作废|放弃|撤回|部分完成|只完成|仅完成|差点|差一点|还差|待验收|待确认|未通过|未成功|不成立|拒收|未到达|未抵达|谎称|假装|冒充|伪造|虚假|误报|并不属实|并非事实|假的|不实/;
  const notFact = /[?？]|如果|假如|要是|只要|一旦|假设|倘若|也许|或许|可能|据说|据传|据悉|传闻|流言|听说|听闻|声称|预告|回忆|曾经|上次|模拟|演练|举例|示例|样例|幻觉|梦中|想象|打算|准备|计划|尝试|试图|预计|将会|即将|希望|需要|必须|尚需|是否|能否|建议|声言|告诉|表示|宣称|朗读|复述|转述|引语|说道|念道|写道|问道|选项|目标为|验收条件|委托要求|[：:]\s*[「『]/;
  const lines = story.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  for (const [index, line] of lines.entries()) {
    if (/^\s*(?:>|[「『]|\x60|[A-DＡ-Ｄ\d]+[.、)）])/.test(line)) continue;
    // 引语、传闻或更正可能分行书写，不能把正文里的转述当作实际验收行。
    const previous = lines[index - 1];
    if (previous && (/[：:]$/.test(previous) && (denied.test(previous) || notFact.test(previous) ||
      /说|称|道|问|写|念|喊|听|消息|谣言|传言/.test(previous)) || /(?:传闻|传言|据说|谣言|示例|样例|选项|模拟|回忆)[】\]]?$/.test(previous))) continue;
    const sentences = line.match(/[^。！？!?]+[。！？!?]*/g) ?? [];
    for (let i = 0; i < sentences.length; i++) {
      const sentence = sentences[i].trim();
      const context = sentence.replace(path.title, '').replace(path.goal, '');
      if (!sentence || sentence.length > 350 || denied.test(context) || notFact.test(context)) continue;
      const next = sentences[i + 1]?.trim() ?? lines[index + 1];
      if (next && (/^(?:如果|假如|要是|这仅是|这只是|以上是)/.test(next) ||
          (/^(?:但|可惜|然而|事实上|其实|实际|不过|结果|这|更正|以上|刚才|此乃)/.test(next) && (denied.test(next) || notFact.test(next))))) continue;
      const text = compact(sentence);
      // 正式验收必须同时有已选路线及完整目标，拒绝只报标题或报另一条路线。
      const stamp = '虚空委托' + title + '已完成';
      const stamped = text.startsWith(stamp);
      if (!stamped && /虚空委托|委托已完成|任务已完成/.test(text)) continue;
      const fact = stamped ? text.slice(stamp.length) : text;
      if (stamped && goalKey(fact) === target) return sentence;
      // 自然叙事只容忍少量完成体助词和修饰语。保留动作、人物、数量、目的地及并列条件。
      for (const actor of actors) {
        if (!fact.startsWith(actor)) continue;
        const action = fact.slice(actor.length);
        const done = /^(?:终于|顺利|亲手|亲自)?(?:已经?|成功|完成了)/.test(action) ||
          (action.includes('了') && !path.goal.includes('了'));
        if ((stamped || done) && goalKey(action.replace(/^(?:终于|顺利|亲手|亲自)?(?:已经?|完成了)/, '')) === target)
          return sentence;
      }
    }
  }
}

/** 仅拦截本地已选路线的精确副本。未选择的分支、同名不同目标及普通世界任务仍归原系统。 */
export function isCosmosTaskCopy(name: string, description: unknown, mvu = false) {
  const { settings, events } = useCosmos.getState();
  if (!settings.enabled || (mvu && !settings.mvuEnabled)) return false;
  const label = compact(name);
  if (!label) return false;
  return events.some(event => {
    if (event.selected == null) return false;
    const path = event.paths[event.selected];
    if (!path) return false;
    const title = compact(path.title);
    if (label === '虚空委托' + title || label === '虚空委托' + compact(event.name) + title) return true;
    return label === title && typeof description === 'string' && compact(description) === compact(path.goal);
  });
}
