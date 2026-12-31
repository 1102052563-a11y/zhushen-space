import type { StatusEffect } from '../store/playerStore';
import type { Skill } from '../store/characterStore';
import type { StoryIntent } from './storyTypes';

// 整个行动都能拆成日常短语才静默。不按“乐园”地点一刀切，也不跳过无关键词的陌生动作。
const routinePart = /^(?:我们|我|(?:和|陪)(?:他|她|对方)|先|再|然后|接着|并|就|顺便|一起|慢慢地?|轻轻地?|(?:在|回到?|返回)(?:(?:轮回|天启|圣光|死亡|圣域|曙光|守望)?乐园的?)?(?:自己(?:的)?|我(?:的)?)?(?:专属房间|专属空间|房间|房|家|卧室|床上|沙发上)(?:里面|里|中|内)?|在(?:轮回|天启|圣光|死亡|圣域|曙光|守望)?乐园(?:里|内)?|坐(?:下(?:来)?|一会儿?)|躺下(?:来)?|休息(?:一下|一会儿?|片刻)?|休整(?:一下|一会儿?)?|睡(?:个觉|觉|一会儿?)|小憩(?:片刻)?|洗漱|洗(?:个)?澡|吃(?:点|个)?(?:早餐|早饭|午饭|晚饭|饭)|喝(?:了|口|一口|杯|一杯|点|些|几口)?(?:温水|热水|水|茶|咖啡)|问好|打(?:个)?招呼|道谢|说(?:声)?晚安|聊聊天|聊天|闲聊(?:几句)?|聊(?:聊天|一会儿?)|牵(?:起)?(?:她的|他的|对方的)?手|拥抱(?:一下)?|抱(?:一抱|抱|住)(?:她|他|对方)?|亲吻(?:她|他|对方)(?:的额头|的脸颊)?|依偎(?:在一起)?|一下|一会儿?|片刻|了|吧)/;
export function quietRoutine(raw: string, context = '') {
  if (raw.length > 160 || /袭击|偷袭|伏击|正在战斗|倒计时|炸弹|陷阱|中毒|下毒|毒药|追杀|追兵|警报|胁迫|威胁|戒备|拒绝|反抗|挣扎|昏迷|濒死|强迫|危险逼近/.test(context.slice(-160))) return false;
  let rest = raw.replace(/[\s，。！？、,.!！；;]+/g,'');
  if (!/喝|吃|问好|招呼|休息|休整|睡|晚安|小憩|洗|聊|牵|拥抱|抱|亲吻|依偎|坐下|躺下/.test(rest)) return false;
  while (rest) {
    const token = routinePart.exec(rest)?.[0];
    if (!token) return false;
    rest = rest.slice(token.length);
  }
  return true;
}

type Ward = Pick<StatusEffect, 'name'|'tags'|'tone'>;
function has(status: readonly Ward[], name: string) {
  return status.some(s => s.tone !== 'debuff' && (s.name === name || s.tags?.includes(name)));
}

// 只采信面板上的生效状态，以及招式的明确标签。不能凭背景、动作自述或技能名字推断免疫。
export function attackMechanics(skill: Skill | undefined, status: readonly Ward[], domain = false) {
  const tag = (name: string) => skill?.tags?.includes(name) || skill?.effect?.includes('【' + name + '】');
  return {
    soul: !!(tag('灵魂攻击') || tag('灵魂伤害')),
    causal: !!(tag('因果攻击') || tag('因果伤害')),
    sure: !!(domain || tag('必中') || has(status,'必中') || has(status,'必中领域')),
    anchored: !!tag('锁定本体'),
    penetrate: !!tag('穿透免疫'),
  };
}
export function intercepted(attack: ReturnType<typeof attackMechanics>, status: readonly Ward[]) {
  if (!attack.anchored && has(status,'空间替身')) return '空间替身承接了这次攻击，本体未受影响';
  if (!attack.penetrate && attack.soul && has(status,'灵魂免疫')) return '灵魂免疫阻断了这次灵魂攻击';
  if (!attack.penetrate && attack.causal && has(status,'因果免疫')) return '因果免疫阻断了这次因果攻击';
  return '';
}

export function saveMechanics(intent: StoryIntent, status: readonly Ward[]): StoryIntent {
  if (intent.kind !== 'save') return intent;
  const text = intent.action.replace(/[“「『"][^”」』"]*[”」』"]/g,'');
  if (/不涉及|并非|未遭到|没有遭到|不是|不同于|并无|声称|假如|假设/.test(text)) return intent;
  const soul = /灵魂(?:攻击|冲击|侵蚀|伤害|置换|吸取)|夺舍/.test(text);
  const causal = /因果(?:攻击|冲击|侵蚀|伤害|抹杀|斩断)/.test(text);
  if (!soul && !causal) return intent;
  const reason = intercepted({soul,causal,anchored:false,penetrate:false,sure:false},status);
  return reason ? {...intent,kind:'pass',good:reason,reason} : intent;
}
