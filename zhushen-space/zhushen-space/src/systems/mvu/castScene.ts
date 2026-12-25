import type { NpcRecord } from '../../store/npcStore';
import { check, keyOf, type Data } from './castFields';

// 同一套标记用于新档、原卡路径和已有角色。显式在场结果不再经过正文关键词复判。
export const sceneKeys = ['在场', '是否已离场', '离场'] as const;
export function scenePresence(key: string, value: unknown): boolean {
  const flag = typeof value === 'string' ? value.trim().toLowerCase() : value;
  const yes = flag === true || flag === 'true' || flag === '是';
  check(yes || flag === false || flag === 'false' || flag === '否', key + '须为布尔值或是、否');
  return key === '在场' ? yes : !yes;
}

export function splitScene(row: Data) {
  const card = { ...row };
  let present: boolean | undefined;
  for (const key of sceneKeys) {
    if (!Object.hasOwn(card, key)) continue;
    const value = scenePresence(key, card[key]);
    check(present === undefined || present === value, '在场与离场标记冲突');
    present = value;
    delete card[key];
  }
  return { card, left: present === false };
}

export const presenceRule = '按本轮结束时是否仍与主角同处现场判断。结合行动、转场和人物去向，离场用 replace /NPC/C1/在场 写 false，返场写 true，C1 换为原编号。未提及不代表离场，回忆、传闻、预告和远程通信不算返场。不变时省略。';
export const partyRule = '队友可以暂时离场，保留队伍关系。只有明确退队才把退出队伍设为 true，退队与离场分别记录。';

export const castName = (n: NpcRecord) => n.name.split('|')[0].trim();

// 化名只在本地比对，不能将离场人物的额外资料拼入模型上下文。
export function castNames(n: NpcRecord): string[] {
  const names = new Set([castName(n)]);
  for (const key of ['化名', '别名', '昵称']) {
    const value = n.extra?.[key];
    if (typeof value !== 'string') continue;
    for (const alias of value.split(/[,，、;；|/]/)) {
      const name = alias.trim();
      if (name.length >= 2 && name.length <= 24 && keyOf(name) && !/^(未知|暂无|不详|未设定|没有|匿名)$/.test(name)) names.add(name);
    }
  }
  return [...names].filter(Boolean);
}

// 保留所有同名冲突，包括已归档者。不能因某人暂不可操作，就把他的别名分配给其他人。
export function castIdentities(people: NpcRecord[], player: string) {
  const byName = new Map<string, string | null>();
  byName.set(keyOf(player || '主角'), null);
  for (const n of people) for (const name of castNames(n)) {
    const key = keyOf(name);
    if (key) byName.set(key, byName.has(key) && byName.get(key) !== n.id ? null : n.id);
  }
  return byName;
}

type Evidence = 'arrival' | 'departure' | 'death' | 'mention' | 'absent';
const memory = /回忆|记忆[中里]|想起|记起|忆起|记得|梦(?:见|里|中)|幻(?:影|象|觉)|往事|当年|曾经|昨日|昨天|提及|提起|提到|谈到|谈起|据说|听说|听闻|传闻|传言|传说|据报|照片|画像|录像|录音|影像|日记|留言|扮成|假扮/;
const remote = /消息|信中|信上|信件|书信|来信|投影|通讯|通信|通话|手机|电话|远程|连线|视频|频道|屏幕|传音|耳机|对讲机|隔空|发来|语音|聊天框|系统提示|转述|转告/;
const uncertain = /如果|假如|若是|要是|万一|也许|可能|似乎|即将|将会|准备|打算|计划|明天|希望|期待|等待|等候|并未|并不|未曾|不曾|尚未|还未|没有|不会|未能|没能|差点|险些|假装|假死|濒死|濒临死亡|生死未卜|并非|暂未/;
const quit = /退出(?:了)?队伍|退队|离队|离开(?:了)?队伍|脱离(?:了)?队伍/;
const death = /(?:已(?:经)?|确认|当场|彻底)?(?:亡故|死亡|身亡|阵亡|战死|殒命|毙命|丧命|气绝|暴毙)|被(?:当场)?(?:击杀|杀死|击毙)|断了气|咽下了?最后一口气/;
const enter = /推门(?:而入|进来|走进)|走(?:了)?(?:进|来|入|近)|进(?:了)?门|进(?:入|来)|赶(?:来|到)|跑(?:进|来)|抵达|现身|出现|回(?:到|来|归)|踏入|到场|来到|露面|步入|靠近|重返|返场|归来|站在(?:你|我|众人|门口|面前|身旁)|来到眼前|迎面而来|当面|挡在你|拦住你|拍了拍你/;
const exit = /离(?:开|去|场)|走(?:出|远|开|了出去)|退出(?:了)?(?:房间|大厅|现场)|退(?:下|场)|远去|消失在|离席|出门/;
const otherSubject = /的|让|命令|目送|看着|望着|看见|见到|听见|通知|希望|[你我他她它]|另一|有人|对方|未|没|不|拒绝|否认|要求|声称|说|问|想|怕|担心|试图|阻止/;
const farewell = /^(?:(?:向|朝|对|与|跟)(?:你们?|我|众人|大家|同伴))?(?:挥手|点头|微笑)?(?:道别|告别|告辞|辞行|挥手致意|摆了摆手|挥了挥手|点了点头|转身)$/;

// 只接受省略主语的紧邻分句。“甲向你道别，乙离开”不能算作甲离开。
const directionalExit = /^(?:转身|起身|随即|随后)(?:就|便|径直|独自|快步|大步)?(?:往|向|朝)[\p{Script=Han}0-9]{0,12}(?:深处|尽头|远处|出口|门外|外面|远方)(?:走|走去|跑去|奔去|离去|赶去)$/u;
function followsWithExit(tail: string) {
  if (directionalExit.test(tail.trim()) && !otherSubject.test(tail)) return true;
  const next = tail.replace(/^[，,\s]+/, '').replace(/^(?:随即|随后|然后|接着|并|便|就|转身|独自|径直|悄然|大步|快步|缓缓|匆匆|头也不回地){0,4}/, '');
  return next.search(exit) === 0;
}

// 同一主语连续动作后的明确离去，例如「扶着墙，头也不回地往东侧长廊挪去」。
// 只接受紧邻的动作分句。换人、目送他人、停在门边或仅仅朝门口看均不算离开。
function leavesAfterActions(tail: string) {
  const parts = tail.split(/[，,]/, 7);
  for (const [index, part] of parts.entries()) {
    const phrase = part.trim();
    if (index > 0 && followsWithExit(phrase) && !/队伍|离开前|离开时|回来|回到|返回|折返/.test(phrase)) return true;
    if (/^(?:随后|转身|随即|便|又)?头也不回地?(?:(?:往|向|朝)[\p{Script=Han}0-9]{0,20}(?:长廊|走廊|出口|门外|楼梯|远处|外面|通道)(?:挪|走|跑|奔|冲|退|爬)去|走出(?:了)?(?:大厅|房间|大门))$/u.test(phrase)) return true;
    if (!/^(?:推门而入|走进|来到|现身|递来|递给|大口|喘|吐|把|将|收起|拿起|抓起|捡起|拎起|抬手|转身|起身|踉跄|连滚带爬|扶着|扶住|点头|挥手|道别)/.test(phrase) ||
        phrase.length > 32 || /[：:你我他她它]|看着|目送|命令|要求|旁人|另一|对方|示意|阻止|离开/.test(phrase)) break;
  }
  return false;
}

function action(text: string, pattern: RegExp) {
  const at = text.search(pattern);
  return at >= 0 && at <= 16 && !otherSubject.test(text.slice(0, at));
}

// 只在前一句主语为本人、下一句代词一致、取物后立即转身离场时沿用主语。
// 可跳过夹在动作之间的一小段光影描写，换人、换段、指令与未发生的动作不算依据。
function continuesExit(previous: string, next: string | undefined, pronoun: string) {
  if (!next || previous.length > 76 || !/^(?:没接|收起|拿起|抬起|抬手|付了|买下|取出|接过|抓起|点头|转身)/.test(previous) ||
      /[：:。]|目送|看着|望着|示意|另一|对方|通知|让|要求|阻止|(?:他|她)(?!的)/.test(previous) ||
      memory.test(next) || remote.test(next) || uncertain.test(next)) return false;
  const action = next.trimStart().replace(/^[\p{Script=Han}]{0,8}(?:光芒|光线|亮光|微光|光点)(?:一闪即逝|亮起|闪过|熄灭|消散)[，,]\s*/u, '');
  if (!action.startsWith(pronoun)) return false;
  const tail = action.slice(1);
  return /^(?:收起|拿起|抓起|接过|捡起|拎起|取出|把|将)/.test(tail) &&
    !/回来|回到|返回|折返/.test(tail) && leavesAfterActions(tail);
}

/** 只用于核验模型明确提出的场景操作，不据此主动改动档案。引号内对白不能证明本人在场。 */
export function sceneFacts(names: string[], narrative: string, gender?: unknown) {
  const mentioned = names.filter(name => name && narrative.includes(name));
  let kind: Evidence = mentioned.length ? 'mention' : 'absent';
  let leftParty = false, local = false;
  if (mentioned.length) {
    // 自报姓名可支持首次建档，不能据对白召回旧人。保留外部叙述以排除远程自报。
    const prose = narrative.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g, quote =>
      quote.match(/(?:我叫|我的名字是|在下名叫)([\p{Script=Han}·]{2,12})(?=[，。！？、\s”」』"])/u)?.[1] ?? ' ');
    const sentences = prose.split(/[。！？\n；;]|但是|然而|下一刻|就在这时/);
    const pronoun = gender === '女' ? '她' : gender === '男' ? '他' : '';
    for (const [index, sentence] of sentences.entries()) {
      if (memory.test(sentence) || remote.test(sentence) || uncertain.test(sentence)) continue;
      for (const name of mentioned) {
        const i = sentence.indexOf(name);
        if (i < 0) continue;
        const before = sentence.slice(0, i);
        const tail = sentence.slice(i + name.length).trimStart();
        if (/^的(?:名字|消息|信|画像|声音|照片|影像|故事|遗物|过去)/.test(tail)) continue;
        local = true;
        // 限定同一主体的短动作，避免把“甲目送乙走出大厅”记到甲名下。
        const clause = tail.split(/[，,：:]/, 1)[0].slice(0, 32);
        const resigned = action(clause, quit);
        if (resigned) leftParty = true;
        // “退出队伍”和“离开现场”是两件事，前者本身不能证明后者。
        const follow = resigned ? tail.slice(clause.search(quit)).replace(quit, '').replace(/^[后了]/, '')
          : farewell.test(clause) ? tail.slice(clause.length) : '';
        if (action(clause, death) || /(?:亲手击杀|当场杀死|当场击毙)了?$/.test(before)) kind = 'death';
        else if ((!resigned && action(clause, exit)) || followsWithExit(follow) || leavesAfterActions(tail) ||
          (pronoun && !before.trim() && continuesExit(tail, sentences[index + 1], pronoun))) kind = 'departure';
        else if (action(clause, enter) || /(?:当面见到|迎面遇到|迎面碰到|走进来的(?:人)?(?:正)?是|出现在(?:你|我)面前的(?:人)?(?:正)?是)了?$/.test(before)) kind = 'arrival';
      }
    }
  }
  return { kind, leftParty, local };
}

export function castSceneEvidence(n: NpcRecord, narrative: string): Evidence {
  return sceneFacts(castNames(n), narrative, n.gender).kind;
}
