import type { NpcRecord } from '../store/npcStore';

export type PresenceKind = 'enter' | 'exit' | 'stay' | 'mention' | 'remote';
export type Presence = ReadonlyMap<string, PresenceKind>;

const uncertain = /初次登场|新登场|新面孔|陌生人|陌生的|不速之客|来者|有人(?:走|来|进|喊|叫|问|答|说)|身份不明|不认识的|【(?:新角色|登场|离场|人物信息卡)|<battle\b|<世界结算>/i;
const passive = /回忆|想起|想到了|记起|记得|梦见|忆起|提(?:起|到|及)|据说|听(?:说|闻)|谈(?:起|到|及)|传闻|关于|照片|画像|名字|日记|留下的|遗物|留言|传说|叙述|故事|过去的|去世|梦里|幻象|录音|录像/;
const remote = /电话|通话|听筒|通讯|通信|传音|远程|频道|来电|视频|连线|对讲机|消息|短信|发来|发给|隔空|屏幕(?:里|中|上|那头)|耳机(?:里|中)/;
const enter = /走(?:了)?(?:进|来|入|近)|推门|进(?:了)?门|进(?:入|来)|赶(?:来|到)|跑(?:进|来)|抵达|现身|出现|回(?:到|来)|踏入|到场|来到|露面|步入|靠近/;
const exit = /离(?:开|去|场)|走(?:出|了|远|开)|退(?:出|下|场)|远去|消失|告辞|出门|转身离/;
const conditional = /若是|如果|假如|要是|打算|准备|即将|可能|也许|并未|并没有|没有|不会|并不|不曾|尚未|似乎|差点|还未|万一/;

/** 严格核对正文与模型给出的简短名单。宁可交回原NPC 演化，也不凭编号或名字猜测进退场。 */
export function resolveNpcPresence(signal: string | undefined, narrative: string, roster: Record<string, NpcRecord>): Presence | undefined {
  const raw = signal?.trim();
  if (!raw || raw.length > 512 || raw === '待判' || !narrative.trim() || uncertain.test(narrative)) return;
  const records = Object.values(roster);
  const named = records.filter(r => {
    const name = r.name?.split('|')[0].trim();
    return name && name !== r.id && narrative.includes(name);
  });
  if (raw === '无') {
    // 无名对话、代称、战斗或新到访者不按独处处理。
    if (named.length || /[“「『"]|[他她它]|众人|队友|同伴|旁人|两人|一名|一个人|人影|身影|守卫|少年|少女|男子|女子|老板|敌人|袭击|说道|问道|应声|脚步|登场|离场|走进|出现|[CG]\d+/i.test(narrative)) return;
    return new Map();
  }
  const result = new Map<string, PresenceKind>();
  for (const part of raw.split(/[,，、]/)) {
    const match = /^([CG]\d+)\s*[:：]\s*(enter|exit|stay|mention|remote)$/.exec(part.trim());
    if (!match || result.has(match[1])) return;
    const id = match[1], kind = match[2] as PresenceKind;
    const r = roster[id];
    const name = r?.name?.split('|')[0].trim();
    if (!name || name.length < 2 || name === id || r.archived || r.frozenAt != null || r.isDead ||
        !narrative.includes(name) || named.some(n => n.id !== id && n.name.split('|')[0].trim() === name)) return;
    // 按人核验。多段冲突、预测和否定保留原判断路径。
    const lines = narrative.split(/[。！？；\n]/).filter(line => line.includes(name));
    for (const line of lines) {
      const at = line.indexOf(name);
      const around = line.slice(Math.max(0, at - 18), at + name.length + 18);
      if (kind === 'remote') {
        if (!remote.test(around) || enter.test(around) || exit.test(around)) return;
      } else if (kind === 'mention') {
        if (!passive.test(around) || remote.test(around)) return;
      } else {
        if (passive.test(around) || remote.test(around) || conditional.test(around)) return;
        if (kind === 'stay' && (!r.onScene || enter.test(around) || exit.test(around))) return;
        if (kind === 'enter' && (!enter.test(around) || exit.test(around))) return;
        if (kind === 'exit' && (r.partyMember || !exit.test(around) || enter.test(around))) return;
      }
    }
    result.set(id, kind);
  }
  if (named.some(r => !result.has(r.id))) return;
  return result;
}
