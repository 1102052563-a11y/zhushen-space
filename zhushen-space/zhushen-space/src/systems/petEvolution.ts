// 宠物/召唤物 判定谓词（纯函数·可单测）。
// 宠物/召唤物 与 NPC 共用 NpcRecord 数据模型，仅靠 npcTag 区分——本谓词是"从 NPC 演化里分流出去"的唯一判据。
import type { NpcRecord } from '../store/npcStore';

/** 该记录是否属于「宠物 / 召唤物」——走独立的宠物演化阶段，而非 NPC 演化 / 轨道A 自治。 */
export function isPetLike(n: Pick<NpcRecord, 'npcTag'>): boolean {
  return n.npcTag === '宠物' || n.npcTag === '召唤物';
}

/** 随行伙伴标签（随从/宠物/召唤物）——跟着主角走、离场也随行的一类。
    随行物品清单/编号表注入等处统一走本谓词，别再散写 npcTag==='随从'||'宠物'（历史坑：漏掉召唤物）。 */
export function isCompanionTag(n: Pick<NpcRecord, 'npcTag'>): boolean {
  return n.npcTag === '随从' || isPetLike(n);
}

/** 用于换世界时的队伍判定，兼容旧档的伙伴称谓。普通好友和保留档案不代表随行。 */
export function isTravelCompanion(n: Pick<NpcRecord, 'npcTag' | 'isBond'>): boolean {
  return !!n.isBond || isCompanionTag(n) || /^(伙伴|眷属|召唤)$/.test(n.npcTag || '');
}

/** 随从/宠物/召唤物的主人编号：缺省视作主角 B1（本作的宠物默认由主角豢养；NPC 的宠物须显式登记 ownerId）。 */
export function ownerOf(n: Pick<NpcRecord, 'ownerId'>): string {
  return n.ownerId || 'B1';
}

// 无法从指代、集体命令或召回场景确认目标时仍合批核对，避免猜错是哪一只。
const groupCue = /它们|群宠|所有(?:的)?(?:宠物|召唤|灵兽)|全部召回|另一只|其余(?:的)?(?:宠物|召唤|灵兽)/;
const indirectCue = /宠物|召唤|召回|收回契约|战宠|灵宠|契约兽|契约灵|魔宠|灵兽|兽宠|兽群|坐骑|喂食|喂养|投喂|驯养|兽栏|宠粮|主人.{0,8}(?:命令|投入|灌注)|(?<!其)它(?!们)|这只|那只|爪子|翅膀|尾巴|(?:^|\s)(?:pets?|summons?|familiars?)\b/i;
const countdown = /(?:\d+|[一二三四五六七八九十百两半几]+)\s*(?:个)?(?:回合|轮后|分钟|小时)/;

// 只排除可确认的纯提及，例如“想起了青羽的名字”。同句出现任何后续动作仍交给演化。
function onlyMention(sentence: string, name: string) {
  const at = sentence.indexOf(name);
  return /(?:回忆起?|想起|记起|梦见|提起|提到|提及|谈起)(?:了|过)?(?:宠物|召唤物)?\s*$/.test(sentence.slice(0, at)) &&
    /^(?:的(?:名字|往事|模样|画像|照片))?[”」』"’\s]*$/.test(sentence.slice(at + name.length));
}

/** 只在单轮、有可靠演化信号时调用。姓名、化名和原始指令中的编号都可识别目标。 */
export function selectPetTargets(pets: NpcRecord[], latest: string, raw: string): NpcRecord[] {
  if (!latest.trim() || !pets.length) return pets;
  const commands = Array.from(raw.matchAll(/<(state|upstore|edit)\b[^>]*>([\s\S]*?)<\/\1>/gi), m => m[2])
    .join('\n').replace(/^\s*presence\s*=.*$/gim, '');
  const text = latest + '\n' + commands;
  if (groupCue.test(text)) return pets;
  const names = pets.map(pet => ({
    pet, name: pet.name.split('|', 1)[0].trim(), alias: String(pet.extra?.['化名'] ?? '').trim(),
  }));
  const selected = new Set(pets.filter(r => r.inCombat || countdown.test(r.status)).map(r => r.id));
  for (const sentence of text.split(/[。！？；\n]+/)) {
    if (!sentence.trim()) continue;
    const ids = new Set(sentence.match(/(?<![A-Za-z0-9])[CG]\d+(?![A-Za-z0-9])/g));
    let matched = false;
    for (const { pet, name, alias } of names) {
      const mention = name && sentence.includes(name) ? name : alias && sentence.includes(alias) ? alias : '';
      const direct = ids.has(pet.id);
      if (!direct && !mention) continue;
      matched = true;
      if (direct || !onlyMention(sentence, mention)) selected.add(pet.id);
    }
    if (!matched && indirectCue.test(sentence)) return pets;
  }
  return pets.filter(r => selected.has(r.id));
}
