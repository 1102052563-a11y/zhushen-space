import type { ReactNode } from 'react';
import { LuSwords, LuX } from 'react-icons/lu';
import { useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import { gradeNameClass, asText } from '../store/itemStore';
import { ATTR_KEYS, ATTR_LABEL } from '../systems/attrBonus';
import type { LadderEntry } from '../systems/arena';

/* 点击榜单对手后先建档。由父面板在挑战时复用临时对手，提前关闭时丢弃。 */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section><h3>{title}</h3><div className="arena-detail-grid">{children}</div></section>;
}

function Row({ name, grade, right, sub }: { name: string; grade?: string; right?: string; sub?: string }) {
  return (
    <div className="arena-detail-item">
      <div>
        <span className={gradeNameClass(grade)}>{name}</span>
        {right && <span>{right}</span>}
      </div>
      {sub && <p>{sub}</p>}
    </div>
  );
}

export default function ArenaOpponentDetail({ entry, cid, building, currentRank, onChallenge, onClose }: {
  entry: LadderEntry; cid: string | null; building: boolean; currentRank?: number;
  onChallenge: () => void; onClose: () => void;
}) {
  const npc = useNpc((s) => (cid ? s.npcs[cid] : undefined));
  const char = useCharacters((s) => (cid ? s.characters[cid] : undefined));
  const attrs = npc?.attrs as Record<string, number> | undefined;
  const items = npc?.items ?? [];
  const equipped = items.filter((i) => i.equipped);
  const bag = items.filter((i) => !i.equipped);
  const skills = char?.skills ?? [];
  const traits = char?.traits ?? [];
  const ready = !building && !!cid;
  const winRank = Math.min(currentRank ?? entry.rank, entry.rank);

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[66] flex items-center justify-center"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="ArenaOpponentDetail" role="dialog" aria-label="竞技对手" aria-modal="true"
        className="venue venue-arena arena-detail">
        <header data-sheet-head="">
          <span className="arena-place">#{entry.rank}</span>
          <div>
            <h2 data-sheet-title="">{entry.name}</h2>
            {entry.badge && <p>{entry.badge}</p>}
          </div>
          <button data-sheet-close="" title="关闭" autoFocus aria-label="关闭对手详情" onClick={onClose}>
            <LuX aria-hidden="true"/>
          </button>
        </header>

        {!ready ? (
          <div className="arena-notice" role="status">
            <span className="arena-spinner"/>
            <p>正在生成对手面板…</p>
          </div>
        ) : (
          <div className="arena-dossier">
            <p className="arena-summary">
              {[npc?.realm?.split(/[|｜]/)[0].trim() || entry.tier, entry.job, entry.strength, entry.persona].filter(Boolean).join(' · ')}
            </p>
            {npc?.appearance5 && <p>{npc.appearance5}</p>}
            {attrs && <dl className="arena-attributes" aria-label="六维属性">
              {ATTR_KEYS.map(k => (
                <div key={k}>
                  <dt>{ATTR_LABEL[k]}</dt>
                  <dd>{attrs[k] ?? '—'}</dd>
                </div>
              ))}
            </dl>}
            <Section title={`装备（${equipped.length}）`}>
              {equipped.length === 0 && <p>暂无装备</p>}
              {equipped.map(it => <Row key={it.id} name={it.name} grade={it.gradeDesc} right={asText(it.combatStat)} sub={it.effect}/>)}
              {bag.length > 0 && <p>储存空间：{bag.map(b => b.name).join('、')}</p>}
            </Section>
            <Section title={`技能（${skills.length}）`}>
              {skills.length === 0 && <p>暂无技能</p>}
              {skills.map(s => <Row key={s.id} name={s.name} grade={s.rarity} right={s.level} sub={s.effect}/>)}
            </Section>
            <Section title={`天赋（${traits.length}）`}>
              {traits.length === 0 && <p>暂无天赋</p>}
              {traits.map((t, i) => <Row key={i} name={t.name} grade={t.rarity} right={t.rarity} sub={t.effect}/>)}
            </Section>
          </div>
        )}

        <footer>
          <div>获胜后排名 <b>#{winRank}</b>
            <p>{winRank <= 100 ? '可领取排名奖励' : '前 100 名可领取排名奖励'}</p>
            <p className="arena-cost" id="arena-cost">生命、能量和道具消耗会保留。倒下离场时保留 1 点生命，治疗另计。</p>
          </div>
          <button disabled={!ready} aria-describedby="arena-cost" onClick={onChallenge} className="arena-primary">
            <LuSwords aria-hidden="true"/>挑战
          </button>
        </footer>
      </div>
    </div>
  );
}
