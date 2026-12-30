import { useNpc, type NpcRecord } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { relationshipName, unawareOfPrivateEvent } from '../npcRelationship';
import { differences, type Data } from './castFields';
import { castNames, sceneFacts } from './castScene';
import { object } from './contextRows';

const thoughts = new Set(['当前心事', '私密心声', '当前生理反应']);
const confidential = /耳语|悄声|私下|私密|单独|只对|只告诉|仅向|仅对|密谈|保密|瞒着|背着|暗号|口令|密码|秘密|密令|密信|窃听|偷听|低声|私聊|私信|密语|暗语/;
const indirect = /不知情|不知晓|一无所知|不知道|[未没]听[见到]|毫无察觉|没有告诉|并未告知|未转告/;
const reported = /得知|知道|知晓|听见|听到|听说|获悉|告知|转告|通知|透露|泄露|听懂|明白了|原来|消息|情报|真相/;
const quotes = /“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g;
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}]/gu, '');

// 先去掉明确表示瞄准或效果范围的“只对”。真正的私下交流仍由原知情判断处理。
// 未知情时关系和数值没有可独立核对的内容，不能借同场动作更新。
export function privateEventGuard(n: NpcRecord, narrative: string, before: Data, after: Data) {
  const prose = narrative.replace(/[^。！？；\n]+/g, s =>
    /说|谈|告|传|话|讯|信|听|讲|私|密|暗|耳|语|知会|悄|叮嘱|喊|嘱咐|口令/.test(s) ? s :
      s.replace(/(?:只对|仅对)(?=准|[^，。！？；\n]{1,16}(?:生效|有效|起效|造成伤害))/g, ''));
  if (!unawareOfPrivateEvent(n, prose)) return () => true;
  if (!n.onScene || after.在场 !== true) return () => false;

  // 不用补丁里自报的状态、动机或其他角色记忆作证。私话、多句引语与不知情的叙述都不能作公开依据。
  const hidden: string[] = [], visible: string[] = [];
  const unquoted = prose.replace(quotes, quote => { hidden.push(quote); return '。'; });
  for (const sentence of unquoted.split(/[。！？；;\n]/)) {
    if (confidential.test(sentence) || indirect.test(sentence)) {
      hidden.push(sentence);
      visible.push('');
    } else visible.push(sentence.trim());
  }
  const scene = visible.join('。');
  const name = relationshipName(n, scene);
  if (!name) return () => false;
  // 只承接紧邻的具名主语，不跨私话、换人、回忆或连续多句代词。
  const pronoun = n.gender === '女' ? '她' : n.gender === '男' ? '他' : '';
  const others = Object.values(useNpc.getState().npcs).filter(p => p.id !== n.id).flatMap(castNames);
  others.push(usePlayer.getState().profile.name);
  const personal = visible.filter((s, index) => {
    if (s.includes(name)) return sceneFacts([name], s, n.gender).local;
    if (!pronoun || !s.startsWith(pronoun) || /^[她他][们的]/.test(s)) return false;
    const prev = visible[index - 1];
    return prev?.startsWith(name) && !/[你我他她它]|另一|有人/.test(prev.slice(name.length)) &&
      !others.some(who => who && prev.includes(who)) && sceneFacts([name], prev, n.gender).local &&
      sceneFacts([name], name + s.slice(1), n.gender).local;
  }).map(s => normalize(s.replaceAll(name, ' '))).filter(s => s.length >= 4);
  if (!personal.length) return () => false;
  const evidence = normalize(scene.replaceAll(name, ' ')), withheld = hidden.map(normalize);
  // 变化内容里有私话特有的词、代号或转述就保留旧值。每个新句子还需两个不重叠的现场词组。
  const forbidden = new Set<string>();
  // 只有独立引语或明确声明的单字口令才按单字核对，避免把普通叙述中的所有单字都列为秘密。
  const single = new Set<string>();
  for (const m of unquoted.matchAll(/(?:口令|暗号|代号|密码|密令|密语|暗语)\s*(?:为|是|[:：])\s*(\p{Script=Han})(?=\s*(?:[，。！？；,;]|$))/gu))
    if (!evidence.includes(m[1])) single.add(m[1]);
  for (const text of withheld) {
    if (/^\p{Script=Han}$/u.test(text) && !evidence.includes(text)) single.add(text);
    for (const word of text.match(/[a-z0-9]+/g) ?? []) if (!evidence.includes(word)) forbidden.add(word);
    for (let i = 0; i + 1 < text.length; i++) {
      const pair = text.slice(i, i + 2);
      if (!evidence.includes(pair)) forbidden.add(pair);
    }
  }
  function safe(raw: unknown, metadata = false) {
    if (typeof raw !== 'string') return false;
    const normalized = normalize(raw);
    if (confidential.test(normalized) || indirect.test(normalized) || reported.test(normalized)) return false;
    const text = normalize(raw.replaceAll(name, ' '));
    if ([...single].some(token => text.includes(token))) return false;
    if ((text.match(/[a-z0-9]+/g) ?? []).some(t => forbidden.has(t))) return false;
    for (let i = 0; i + 1 < text.length; i++) if (forbidden.has(text.slice(i, i + 2))) return false;
    if (metadata) return true;
    const sentences = raw.split(/[。！？；;\n]/).map(s => normalize(s.replaceAll(name, ' '))).filter(Boolean);
    return !!sentences.length && sentences.every(s => {
      const matches = new Set<string>();
      let actor = false;
      for (let i = 0; i + 1 < s.length; i++) {
        const pair = s.slice(i, i + 2);
        if (!evidence.includes(pair)) continue;
        actor ||= personal.some(line => line.includes(pair));
        matches.add(pair);
        if (actor && matches.size >= 2) return true;
        i++;
      }
      return false;
    });
  }
  return (key: string) => {
    if (key === '私密档案') {
      const changed = differences(object(before[key]), object(after[key]));
      return Object.entries(changed).every(([field, value]) => thoughts.has(field) && safe(value));
    }
    if (key !== '新增记忆' && key !== '新增经历') return false;
    const rows = after[key], field = key === '新增记忆' ? '内容' : '描述';
    return Array.isArray(rows) && rows.every(value => {
      const row = object(value);
      return safe(row[field]) && ['时间', '地点'].every(k => !Object.hasOwn(row, k) || safe(row[k], true));
    });
  };
}
