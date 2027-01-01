/* ════════════════════════════════════════════
   战报压缩（战斗系统重置 Step 4）—— 把整场战斗日志压成**一行 BATTLE_RECORD**，
   交给正文 AI 据 COMBAT_NARRATE_RULE 一次性润色成衔接正文的战斗叙事（数值已落库，AI 不再改任何数值）。
   格式借 SillyTavern 卡 TGv3.2：结果/回合/我方/敌方/关键/处置。
   设计文档：指导/战斗系统-重置-设计.md $7
════════════════════════════════════════════ */
import type { BattleState, Side, CombatLogEntry } from '../store/combatStore';
import { bfRecordText } from './battlefield';

/* 由 HP 占比映射成状态词（沉浸：正文不出数字，只出伤势） */
export function statusOf(curHp: number, maxHp: number, left?: boolean): string {
  if (left) return '撤退';
  if (curHp <= 0) return 'KO';
  const r = curHp / Math.max(1, maxHp);
  if (r < 0.15) return '濒死';
  if (r < 0.4) return '重伤';
  if (r < 1) return '轻伤';
  return '无伤';
}

/* 关键事件关键词：日志里含这些的动作明细才进战报「关键」段（去逐条流水账） */
const KEY_RE = /斩杀|眩晕|中毒|燃烧|易伤|虚弱|碎甲|沉默|嘲讽|护盾|领域|蓄力|轰然释放|反弹|净化|驱散|汲取|穿透|不死|锁血|残血不灭|【阶段】|狂暴|挺身护住|引爆|蒸汽反应|感电反应|爆发态|招架|闪避|反击|破绽|韧性崩溃|脱离|撤退|撤离|暴击|持续效果|献祭|献血|受伤回蓝|受击回蓝|免死|复活|重生|法力盾|压制|禁疗|不死生效|支付 \d+ HP|实际损失 \d+ HP|抵挡 \d+ 点伤害|抵抗|未生效|免疫|流血|减疗|治疗减|少回复|腐败|重伤|攻击[降提]|防御[降提]|叠至|层数|已有更强效果|伤口/;
const SURVIVAL = /免死|复活|重生|不死生效|锁血生效|不死·残血不灭|锁血·伤害被冻结/;
const STATE_CHANGE = /腐败|抵抗|免疫|未生效|减疗|治疗减|少回复|净化|驱散|流血|叠至|层数|已有更强效果/;
const BURST = /腐败[^。！？]*(?:引爆并清空|满层爆发)|引爆并清空[^。！？]*腐败/;
const TURNING_POINT = /【阶段】|点名重击|被打断|韧性崩溃|反击命中|暴击|引爆|感电反应|蒸汽反应|斩杀|撤退|撤离|脱离/;

// 脱离后会从行动队列移除。保留开战阵容和后入场的援兵。
export function battleRoster(state: BattleState, side: Side): string[] {
  const team = side === 'player' ? state.context?.playerTeam : state.context?.enemyTeam;
  return [...new Set([...(team ?? []), ...state.order, ...Object.keys(state.participants)])]
    .filter(id => state.initialState[id]?.side === side);
}

function brief(text: string, max: number) {
  const clean = text.replace(/[\r\n|]+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}

// 保留前因和最后的结果。长动作可能在末段才发生复活、追击或阶段变化。
export function briefExchange(text: string, max: number) {
  const clean = text.replace(/[\r\n|]+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const head = clean.slice(0, Math.floor(max * .46));
  const tail = clean.slice(head.length - max + 1);
  const stop = head.lastIndexOf('。');
  const start = tail.indexOf('。');
  return (stop > 0 ? head.slice(0, stop + 1) : head) + '…' +
    (start >= 0 && start < tail.length - 1 ? tail.slice(start + 1) : tail);
}

// 必留开局和收尾，中段优先保留反击、破韧、阶段变化等转折，最后恢复时间顺序。
export function battleExcerpt(state: BattleState, limit = 6): CombatLogEntry[] {
  const actions = state.log.filter(e => e.type === 'action' || (e.type === 'system' && (/持续效果|【阶段】|点名重击|破韧|领域.*(?:灼烧|滋养)/.test(e.text) || SURVIVAL.test(e.text) || STATE_CHANGE.test(e.text))));
  if (actions.length <= limit) return actions;
  const ranked = actions.map((e, index) => ({
    e, index, priority: index === 0 || index >= actions.length - 2 ? 5 : SURVIVAL.test(e.text) || BURST.test(e.text) ? 4
      : STATE_CHANGE.test(e.text) ? 3.5 : TURNING_POINT.test(e.text) ? 3 : KEY_RE.test(e.text) ? 2 : 1,
  }));
  return ranked.sort((a, b) => b.priority - a.priority || b.index - a.index).slice(0, limit)
    .sort((a, b) => a.index - b.index).map(x => x.e);
}

export function combatDisposition(state: BattleState, victor: Side | null): string {
  if (state.retreat) return '我方主动撤退，未分胜负';
  if (!victor) return '双方脱离';
  if (victor === 'enemy') return '我方落败';
  const enemies = battleRoster(state, 'enemy').map(id => state.participants[id]);
  const left = enemies.filter(c => c?.left).length;
  if (left) return left === enemies.length ? '敌方撤离' : '部分敌人撤离，其余被击倒';
  return enemies.length && enemies.every(c => c?.curHp <= 0) ? '击倒敌方' : '我方获胜';
}

/* 把战斗终局压成一行 BATTLE_RECORD: 结果=…|回合=…|我方=[…]|敌方=[…]|关键=[…]|处置=[…] */
export function buildBattleRecord(state: BattleState, victor: Side | null): string {
  const result = state.retreat ? '撤退' : victor === 'player' ? '胜' : victor === 'enemy' ? '败' : '中止';
  const sideList = (side: Side) => battleRoster(state, side)
    .map((id) => {
      const c = state.participants[id]; const b = state.initialState[id];
      return `${b?.name ?? id}:${statusOf(c?.curHp ?? 0, b?.maxHp ?? 1, c?.left)}`;
    })
    .join(', ');

  let key = state.log
    .filter((e) => (e.type === 'action' || e.type === 'system') && KEY_RE.test(e.text || ''))
    .map((e) => {
      const sentences = e.text.split(/(?<=[。！？])/).filter(s => KEY_RE.test(s))
        // 状态说明中的“5 层引爆”是阈值提示。战报只写已经结算的爆发。
        .map(s => s.replace(/，5 层引爆(?=，|。|（|$)/g, ''));
      // 同一手可能既命中又被抵抗，也可能引爆后触发免死。保留因果和结局。
      const changes = sentences.filter(s => SURVIVAL.test(s) || STATE_CHANGE.test(s));
      if (changes.length) return briefExchange([...new Set(changes)].join(''), 160);
      return brief(sentences.find(s => TURNING_POINT.test(s)) ?? sentences[0] ?? e.text, 105);
    });
  key = key.filter((l, i) => i === 0 || l !== key[i - 1]);   // 去相邻重复
  if (key.length > 6) {
    // 免死可能早于最后一击很多轮，不要让这一笔被末尾的常规攻击挤掉。
    const important = key.map((line, i) => ({ line, i, weight: SURVIVAL.test(line) || BURST.test(line) ? 3 : STATE_CHANGE.test(line) ? 2 : TURNING_POINT.test(line) ? 1 : 0 }));
    key = important.sort((a, b) => b.weight - a.weight || b.i - a.i).slice(0, 6)
      .sort((a, b) => a.i - b.i).map(e => e.line);
  }
  // 高光（P4）：主角濒死险胜——润色 AI 据此写"惨胜/后怕"基调而非轻描淡写
  const b1c = state.participants['B1']; const b1b = state.initialState['B1'];
  if (!state.retreat && victor === 'player' && b1c && b1b && b1c.curHp > 0 && b1c.curHp / Math.max(1, b1b.maxHp) < 0.15) key.push('主角濒死险胜（惨胜·九死一生）');

  const disposal = combatDisposition(state, victor);

  const fields = [
    `结果=${result}`,
    `回合=${state.round}`,
    `我方=[${sideList('player')}]`,
    `敌方=[${sideList('enemy')}]`,
    `关键=[${key.join(' / ') || '常规交锋'}]`,
    `处置=[${disposal}]`,
  ];
  if (state.context?.location) fields.push(`地点=[${brief(state.context.location, 48)}]`);
  if (state.context?.reason) fields.push(`缘由=[${brief(state.context.reason, 80)}]`);
  const excerpt = battleExcerpt(state).map(e => briefExchange(e.narration || e.text, 104));
  if (excerpt.length) fields.push(`交锋=[${excerpt.join(' / ')}]`);
  const envTxt = bfRecordText(state.battlefieldAffixes);   // 战场词缀 → 润色叙事把环境写进描写（数值已结算）
  if (envTxt) fields.push(`环境=[${envTxt}]`);
  // 战斗统计（P4）：数据段给润色 AI 权重感（谁是输出/谁抗了伤/谁在奶）+ 最痛一击（高光镜头候选）
  const statTxt = [...battleRoster(state, 'player'), ...battleRoster(state, 'enemy')]
    .map((id) => {
      const s = state.participants[id]?.stats; const b = state.initialState[id];
      if (!b || !s || (s.dealt <= 0 && s.taken <= 0 && (s.healed ?? 0) <= 0)) return null;
      return `${b.name}:输出${s.dealt}/承伤${s.taken}${(s.healed ?? 0) > 0 ? `/治疗${s.healed}` : ''}`;
    })
    .filter(Boolean).join(', ');
  if (statTxt) fields.push(`数据=[${statTxt}]`);
  const mh = state.maxHit;
  if (mh) fields.push(`最痛=[${state.initialState[mh.actorId]?.name ?? mh.actorId}以${mh.label}对${state.initialState[mh.targetId]?.name ?? mh.targetId}造成${mh.dmg}]`);
  if(state.alchemy && (state.alchemy.deployed||state.alchemy.notes.length)) {
    const pet=state.alchemy.deployed?'造物出战 '+state.alchemy.active+'。':'';
    fields.push('炼金实战='+briefExchange(pet+state.alchemy.notes.join('。'),220)+'（消耗与效果已结算，不重发或补扣）');
  }
  return `BATTLE_RECORD: ${fields.join(' | ')}`.replace(/[\r\n]+/g, ' ');
}
