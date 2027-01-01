import { useCombat, type BattleState } from '../../store/combatStore';
import { useNpc } from '../../store/npcStore';
import { combatScene } from '../mvu/castLoadoutView';
import type { Evidence, Scene } from './types';

// 只在当前战斗中重建，不跨楼缓存。退场、撤销一手、读档后不需要同步另一套状态。
const stop = /(?:战斗|交战|战事|战局|冲突|切磋|战役|决斗|厮杀)(?:已经|已|刚刚|终于|彻底)?(?:结束|停止|落幕|告一段落|之后|后)|(?:脱离|结束|退出|离开|撤出)了?(?:战斗|战场|交战)|战后|停战|休战|收兵|全体撤离|回归乐园|清点战利品|战斗结算|胜负已分|敌(?:人|军|方)(?:已经|已)?(?:全灭|全部倒下|全数撤退)|回到营地|BATTLE_RECORD|战报|次日|翌日|数小时后|切换场景|进入新世界/;
const start = /新一场|另一场|下一场|新一轮遭遇|进入战斗|战斗开始|开战|拉开战幕|遭遇(?:了)?(?:新|另一|一队|一群|敌)|新(?:的)?敌人|敌袭|遭到伏击|突然遇袭/;
const hindsight = /回顾|回忆|复盘|谈论|听说|假如|假设|模拟上次|上次|上一场|昨天|曾经|梦见/;
const rest = /休息|休整|睡觉|歇息|闲聊|整理背包|查看(?:全部|所有|我的)?(?:物品|装备|背包|库存)/;
const continuation = /继续|下一(?:招|回合|击)|趁机|侧身|追击|躲开|防守|闪开|瞄准|寻找破绽|趁势|绕到|压上|乘胜|拉开距离|接招|掩护/;
const combatTrace = /敌方|敌人|敌手|对手|战场|交锋|战斗中|攻势|刀光|剑光|包抄|交火|破绽|交战|格挡|防守|迎击/;
const notObserved = /或许|可能|似乎|疑似|猜测|推测|大概|应该|据说|假使|如果|一旦|倘若|尚未|从未|未能|并未|没能|不曾|尚不|未知|未见|未曾|看不见|未暴露|未发现|未显露|未施展|未发动|没有|不知道|不清楚|隐藏|私密|幕后|内心|心声|暗想|心想|秘而不宣|盘算|计划|打算|准备|试图|将要|预计|预判|预告|下一回合|可使用|能使用|声称|说道|低语|告诉|喊道|[“”"？?]/;
const unsafe = /[<>{}\x00-\x08\x0b-\x1f]|[\x60]{3}|(?:系统|开发者|指令|提示词|旁白|设定|面板|档案|上下文|背包|储藏箱|封箱|封存|检定结果|候选行动|战斗记录|技能列表|读取|忽略以上)|(?:^|\W)(?:MVU|JSONPatch|UpdateVariable|I_[A-Z]\d+_\d+|C\d+|system|assistant|developer)(?!\w)/i;
const fold = (v: string) => v.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}*]+/gu, '');
const live = (b: BattleState) => b.active && !b.retreat && !b.endReason && !b.victor &&
  (b.stage === 'resolving' || b.stage === 'awaiting_player' || b.stage === 'awaiting_npc');

export function isFighting(input: string, recent: string): boolean {
  if (stop.test(input) || hindsight.test(input)) return false;
  if (live(useCombat.getState().battle)) return true;
  if (rest.test(input) || !input.trim()) return false;
  const tail = recent.slice(-480);
  if (combatScene(input, '', '')) return true;
  if (stop.test(tail) || hindsight.test(tail)) return false;
  if (combatScene(input, '', tail)) return true;
  if (!continuation.test(input)) return false;
  if (combatTrace.test(tail)) return true;
  // NPC 标记可残留，需同时有当前接战动作和最近一楼点名。
  return Object.values(useNpc.getState().npcs).some(n => n.inCombat && n.onScene && !n.archived &&
    n.frozenAt == null && !n.isDead && n.name && tail.includes(n.name));
}

const features = [
  ['弱点', 98, /弱点|弱处|命门|死穴|破绽|罩门|要害|弱火|惧火|(?:畏|怕)(?:惧|火|水|光|寒|雷|冰)|克制|抗性|免疫|破防|破甲|护甲(?:开裂|破损|碎裂)/],
  ['伤势', 94, /受伤|重伤|负伤|轻伤|伤口|伤势|失血|流血|出血|渗血|骨折|骨裂|断裂|脱臼|跛行|中毒|灼伤|濒死|倒地|眩晕|麻痹|止血|痊愈|愈合|治愈|恢复(?:了)?(?:伤|生命|行动)/],
  ['已见能力', 92, /施展|施放|放出|释放|使出|发动|打出|召唤|引爆|展开(?:了)?(?:领域|结界|护盾)|瞬移|分身|反弹|隐身|喷吐|吐出火|射出|斩出/],
  ['地形', 89, /浓雾|烟雾|毒雾|暴雨|骤雨|火势|火墙|水位|积水|视野|视线|能见度|地面|桥面|桥梁|掩体|通道|出口|坍塌|塌陷|结冰|起火|断桥|封路|风向|退路/],
  ['战术', 86, /绕后|绕到|迂回|包围|包抄|夹击|合围|侧翼|佯攻|诱敌|牵制|掩护|压制|格挡|防守|反击|换位|伏击|集火|蓄力|列阵|拉开距离|切断|封锁/],
] as const;
const label = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= 28 &&
  !unsafe.test(s) && !/[\n\r。；！：]/.test(s);

type Row = Pick<Evidence, 'text' | 'turn' | 'score' | 'source'>;
type Add = (key: string, item: Row) => void;

// 实体战斗只取面板已公开的当下状态。技能池、动机、预告、未触发阶段和试算均不构成证据。
function fromBattle(b: BattleState, add: Add) {
  const source = '战斗面板·第' + b.round + '轮';
  const active = new Map<string, string>();
  for (const [id, actor] of Object.entries(b.participants)) {
    if (actor.left || !(actor.curHp > 0)) continue;
    const base = b.initialState[id];
    if (!label(base?.name)) continue;
    active.set(id, base.name);
    const state: string[] = [];
    if (actor.exposed) state.push('露出破绽');
    if (actor.curHp < base.maxHp) state.push('生命 ' + actor.curHp + '/' + base.maxHp);
    if (actor.curShield > 0) state.push('护盾 ' + actor.curShield);
    if (actor.defending) state.push('正在防御');
    if (actor.stance) state.push(({ parry: '招架', dodge: '闪避', counter: '反击' })[actor.stance]);
    for (const mark of (actor.status ?? []).filter(s => s.tone === 'debuff' && label(s.name)).slice(0, 2))
      state.push(mark.name);
    if (state.length) add('现态:' + id, { source, score: actor.exposed ? 100 : 94,
      text: (actor.side === 'enemy' ? '敌方' : '我方') + base.name + '：' + state.join('、') });
  }
  for (const field of b.activeArrays ?? []) {
    const owner = active.get(field.ownerId);
    if (owner && field.roundsLeft > 0 && label(field.name)) add('领域:' + field.id,
      { source, score: 95, text: owner + '已展开「' + field.name + '」，还剩' + field.roundsLeft + '轮' });
  }
  const terrain = (b.battlefieldAffixes ?? []).map(v => v.name).filter(label).slice(0, 3);
  if (terrain.length) add('战场', { source, score: 90, text: '战场：' + terrain.join('、') });
  for (const row of (b.log ?? []).slice(-48).reverse()) {
    const id = row.actorId;
    if (row.type !== 'action' || !id || b.participants[id]?.side !== 'enemy' ||
        row.round > b.round || row.round < 1 || !active.has(id)) continue;
    const actor = active.get(id)!;
    for (const line of row.text.split(/[。！\n]/).reverse()) {
      const text = line.trim();
      if (!text.startsWith(actor) || unsafe.test(text) || notObserved.test(text)) continue;
      // 只保留日志中已经做出的动作名称，不拼接伤害公式、目标、台词或整段日志。
      const move = /^(?:施放了?|施展了?|使出|发动了?|开始蓄力|蓄力完成，|以)?「([^」]{1,28})」(?:·蓄力)?(?:轰然释放|命中|·暴击|对|，威能积蓄|$)/.exec(
        text.slice(actor.length).replace(/\s/g, ''));
      if (move && label(move[1])) add('招式:' + id + ':' + move[1], { source: '战斗记录·第' + row.round + '轮',
        score: 91, text: actor + (text.includes('开始蓄力') ? '曾蓄力' : '已用过') + '「' + move[1] + '」' });
    }
  }
}

function fromStory(scene: Scene, present: Set<string>, add: Add) {
  if (start.test(scene.input) || rest.test(scene.input)) return;
  // 只取仍连续的交锋尾段。楼层断档、已结算战报、转场、脱战和下一场遭遇都是边界。
  let newer: number | undefined;
  const pending: [string, Row][] = [];
  for (const row of scene.history.slice(-12).reverse()) {
    if (row.turn > scene.turn || newer === row.turn) continue;
    if (row.turn < (newer ?? scene.turn) - 1 || !row.text || /[<>{}]|[\x60]{3}/.test(row.text)) break;
    const latest = newer == null;
    newer = row.turn;
    let related = false, boundary = false;
    // 问号留在句尾，防止把提问转成已确认的弱点。
    const lines = row.text.slice(-3200).split(/[。!！；;\n]|(?<=[?？])/).reverse();
    for (const part of lines) {
      const text = part.trim();
      if (!text) continue;
      if (stop.test(text)) { boundary = true; break; }
      const first = start.test(text);
      const fact = features.find(([, , test]) => test.test(text));
      if (!hindsight.test(text) && !notObserved.test(text) && !unsafe.test(text)) {
        related ||= first || combatTrace.test(text) || combatScene('', text, '');
        if (fact && text.length >= 4 && text.length <= 85) {
          const [kind, score] = fact;
          const subject = fold(text);
          let owner = /^(?:你|我方|主角)/.test(text) ? '我方' : '现场';
          if (kind !== '地形') for (const name of present) {
            if (subject.startsWith(name)) { owner = name; break; }
          }
          const key = kind + ':' + owner + (kind === '已见能力' ? ':' + text : '');
          pending.push([key, { source: '第' + row.turn + '回合正文', turn: row.turn, score, text: kind + '：' + text }]);
          if (kind === '已见能力' || kind === '战术') related = true;
        }
      }
      if (first) { boundary = true; break; }
    }
    // 普通天气和旧伤本身不能证明已开战。仅允许最新一次变化紧接上楼的交锋。
    if (related) {
      for (const [key, item] of pending) add(key, item);
      pending.length = 0;
    } else if (!latest || !pending.length) break;
    if (boundary) break;
  }
}

export function combatEvidence(scene: Scene): Evidence[] {
  if (!scene.fighting || stop.test(scene.input) || hindsight.test(scene.input)) return [];
  const battle = useCombat.getState().battle;
  const actual = live(battle);
  if (!actual && !isFighting(scene.input, scene.recent)) return [];
  const hidden = new Set<string>();
  const present = new Set<string>();
  for (const npc of Object.values(useNpc.getState().npcs)) {
    if (!npc.name) continue;
    const name = fold(npc.name);
    if (!name) continue;
    if (npc.onScene && !npc.isDead && !npc.archived && npc.frozenAt == null &&
        !(npc.npcTag === '土著' && npc.worldName && npc.worldName !== scene.world)) present.add(name);
    else if (name.length > 1) hidden.add(name);
  }
  for (const name of present) hidden.delete(name);
  for (const item of scene.sealed) {
    const name = fold(item);
    if (name) hidden.add(name);
  }
  const seen = new Set<string>();
  const facts: Evidence[] = [];
  const add: Add = (key, row) => {
    if (seen.has(key) || row.text.length > 100) return;
    const text = fold(row.text);
    for (const name of hidden) if (text.includes(name)) return;
    seen.add(key);
    facts.push({ ...row, scope: 'combat', key: '战斗:' + key });
  };
  if (actual) fromBattle(battle, add);
  else fromStory(scene, present, add);
  return facts.sort((a, b) => b.score - a.score).slice(0, 8);
}
