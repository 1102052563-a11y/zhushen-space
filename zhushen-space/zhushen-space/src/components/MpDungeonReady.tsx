import './MpDungeonReady.css';
import { useCombat } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { isReadyCard } from '../systems/mpCardStatus';
import {
  availableEncounter, cancelDungeonTarget, chooseDungeonTarget, dungeonReadyToStart,
  launchDungeonTarget, useDungeonReady, voteDungeonReady,
} from '../systems/mpDungeonReady';
import type { RoomState } from '../systems/mpSession';
import type { RaidEncounter } from '../systems/raidBoss';

function strategy(enc: RaidEncounter): [string, string] {
  const { boss, id } = enc;
  if (boss.parts?.length) return [
    '按' + boss.parts.map(p => p.name).join('、') + '的顺序击破部位。破翼削攻，击破心脏后有 2 回合能伤到本体。',
    '全员集中破甲。输出手留好爆发，心脏击破后一起出手。',
  ];
  if (boss.breakArmor) return [
    '先打掉 ' + boss.breakArmor.toLocaleString() + ' 点核心护甲，随后有 2 回合能伤到本体。',
    '用普通攻击磨掉护甲。破防后输出手集中爆发，支援位留意队友血量。',
  ];
  if (enc.kind === 'side') return [
    '可选目标。击破后黑雾浓度降低 35 点，跳过也能挑战本体。',
    '输出手集中攻击。队友照看低血量成员，防止黑雾持续消耗。',
  ];
  switch (id) {
    case 'ice': return ['偶数回合随机冻结一人，持续 1 回合。换阶段时冰龙会再生护盾。', '两人轮流照看被点名的队友。有人冻结时，其余成员继续破盾。'];
    case 'poison': return ['全队每回合受到毒雾伤害，层数越高伤害越大。', '输出手尽早用爆发技能，支援位优先照看低血量队友。'];
    case 'stun': return ['奇数回合点名，下轮重击。实际掉血的承伤者会麻痹 1 回合。', '被点名者防御，血量充足的队友可点「保护」代挡。护盾全吸收可免麻痹。'];
    case 'bakal': return ['每 4 回合尝试增援爪牙，场上最多 3 只。恐惧槽满则团灭。', '一人优先清理增援，其余成员集火龙王。留意下轮的点名重击。'];
    case 'energy': return ['核心带护盾，换阶段时会补盾。击破后黑雾浓度降低 18 点。', '先破盾，再集中火力削韧。点名时由血量充足的队友代挡。'];
    default: return ['魅惑值越高，全队每回合受到的伤害越大。击破后魅惑值降低 18 点。', '输出手集中削韧，支援位关注被点名者。进入下一道门前检查队伍状态。'];
  }
}

export function MpDungeonTarget({ encId }: { encId: string }) {
  const { target, launchId } = useDungeonReady();
  const dungeon = useMp(s => s.raidDungeon);
  const active = useCombat(s => s.battle.active);
  const enc = availableEncounter(dungeon, encId);
  if (!enc) return null;
  const selected = target?.encId === encId;
  const label = selected ? '集结中' : target ? '改选' : '集结';
  return <button type="button" className="mp-light mp-dungeon-pick" data-encounter={encId}
    aria-label={label + ' ' + enc.name} aria-pressed={selected}
    title={target && !selected ? '更换目标后，队友需要重新准备' : undefined}
    disabled={active || selected || !!launchId} onClick={() => chooseDungeonTarget(encId)}>{label}</button>;
}

export function MpDungeonReady({ st }: { st: RoomState }) {
  const { target, error, launchId, voting } = useDungeonReady();
  const active = useCombat(s => s.battle.active);
  const isHost = st.role === 'host';
  const dungeon = st.raidDungeon;
  if (!dungeon || (dungeon.stage && dungeon.stage !== 'ongoing') || active) return null;
  const enc = target && availableEncounter(dungeon, target.encId);
  if (!enc || !target || target.dungeonId !== dungeon.id) return <p className="mp-note mb-2">
    {isHost ? '选择一关发起集结，队友全部准备后即可开战。' : '等待房主选择关卡。'}</p>;

  const [mechanic, plan] = strategy(enc);
  const team = st.seats.map(s => {
    const self = st.mySeatId === s.seatId;
    // 独立见闻中其他人的角色卡可能已脱敏，只检查自己能看到的完整快照。
    const missing = s.hasCard === false || ((self || isHost) && !isReadyCard(st.cards.find(c => c.seatId === s.seatId)?.snapshot));
    const ready = !s.offlineUntil && !missing && target.readySeats.includes(s.seatId);
    const state = s.offlineUntil ? '等待重连' : missing ? '待同步角色卡' : ready ? '已准备' : '未准备';
    return { ...s, self, missing, ready, state };
  });
  const me = team.find(s => s.self);
  const total = team.filter(s => s.ready).length;
  return (
    <section className="mp-dungeon" aria-label="副本集结" data-encounter={enc.id}>
      <header>
        <strong>{enc.emoji} {enc.name}</strong>
        <span className="mp-tick" role="status">{team.length ? '队友就绪 ' + total + '/' + team.length : '房主单人挑战'}</span>
      </header>
      <p><b>机制</b>{mechanic}</p>
      <p><b>分工</b>{plan}</p>
      {team.length > 0 && <ul aria-label="队友准备情况">
        {team.map(s => <li key={s.seatId} className={s.ready ? 'mp-tick' : undefined}>
          <span>{s.name}{s.self ? '（我）' : ''}</span>
          <span>{s.ready ? '✓ ' : ''}{s.state}</span>
        </li>)}
      </ul>}
      {error && <div className="mp-warning" role="alert">{error}</div>}
      <div className="mp-actions">
        {isHost ? <>
          <button type="button" disabled={!!launchId || !dungeonReadyToStart(st, target)}
            onClick={() => launchDungeonTarget(target.id)}>{launchId ? '确认队伍中…' : team.length ? '全队开战' : '单人开战'}</button>
          <button type="button" onClick={() => cancelDungeonTarget(target.id)}>取消集结</button>
          {team.length > 0 && <span className="mp-note">改选关卡后需重新准备</span>}
        </> : st.role === 'player' && me ?
          <button type="button" disabled={!!st.room?.hostOfflineUntil || !!me.offlineUntil || me.missing || voting != null}
            onClick={() => voteDungeonReady(target.id, !me.ready)}>
            {voting != null ? '等待确认…' : me.ready ? '取消准备' : '准备'}
          </button> : <span>旁观中</span>}
      </div>
    </section>
  );
}
