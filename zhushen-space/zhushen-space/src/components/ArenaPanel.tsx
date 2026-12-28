import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  LuArrowLeft, LuChevronRight, LuCrown, LuGift, LuLandmark, LuListOrdered,
  LuLockKeyhole, LuRefreshCw, LuSwords, LuTreePine, LuTrophy, LuX,
} from 'react-icons/lu';
import { VenueHeader } from './VenueHeader';
import { openSettingsPage } from '../systems/navBus';   // P4·空态深链：一键直达设置子页
import { usePlayer } from '../store/playerStore';
import { useArena, type DefeatedRec } from '../store/arenaStore';
import ArenaOpponentDetail from './ArenaOpponentDetail';
import {
  arenasForTier, REWARD_BANDS, tierIndex, seedPlayerRank, effectiveTier, playerLadderEntry,
  buildHomeRanks, buildWindowRanks, reserveSeatNotice, ladderBadge, normalArenaId,
  type ArenaDef, type LadderEntry,
} from '../systems/arena';
import './ArenaPanel.css';

const ARENA_ICONS = { normal: LuLandmark, championship: LuSwords, tree: LuTreePine };

/** 赤旗、双枝月桂与头盔。按左右两半绘制，使小屏下的面甲轮廓保持清晰。 */
function ArenaCrest() {
  const metal = useId();
  return (
    <svg className="arena-crest" viewBox="0 0 160 134" aria-hidden="true">
      <defs>
        <linearGradient id={metal} x2=".25" y2="1">
          <stop stopColor="#fff1bb"/><stop offset=".42" stopColor="#f1b35f"/>
          <stop offset=".63" stopColor="#a65425"/><stop offset=".9" stopColor="#ffcf80"/>
          <stop offset="1" stopColor="#a45c30"/>
        </linearGradient>
      </defs>
      <circle cx="80" cy="66" r="49" stroke="#e2ad67" fill="#250f0f" fillOpacity=".68" strokeOpacity=".42"/>
      <circle cx="80" cy="66" r="45" stroke="#e2ad67" fill="none" strokeOpacity=".28" strokeDasharray="1 4"/>
      {[false, true].map(flip => (
        <g key={String(flip)} fill={`url(#${metal})`} transform={flip ? 'translate(160) scale(-1 1)' : undefined}>
          <path d="M85 127C34 118 20 80 27 42M72 117C34 106 28 74 34 48" fill="none" stroke="#d09958"/>
          <path d="M27 50Q19 35 34 20Q35 32 27 50M25 64Q10 57 10 37Q18 46 25 64M27 79Q12 73 6 55Q20 62 27 79M33 93Q15 90 8 75Q25 81 33 93M45 107Q23 106 16 94Q34 95 45 107M62 119Q43 123 29 112Q47 111 62 119M72 123Q64 132 46 128L62 122Z"/>
          <path d="M30 78Q30 66 39 58Q37 72 30 78M37 92Q33 83 40 72Q43 82 37 92M48 104Q39 94 44 85Q51 94 48 104M63 114Q49 108 50 98Q62 106 63 114"/>
          <path d="M80 7L76 28L62 31L54 17Q65 9 80 7" fill="#b52e23" stroke="#f98a54"/>
          <path d="M80 25Q53 30 50 59L75 71L80 94V25ZM51 64L55 91L73 104L68 78L58 75L55 66Z"/>
          <path d="M80 26L75 61L54 55L72 57L80 26ZM80 94L71 68L50 59L73 65L80 94ZM55 91L52 65L59 89L73 104Z" fill="#532415" opacity=".78"/>
        </g>
      ))}
      <path d="M80 1L84 13L80 25L76 13ZM80 104L85 112L80 120L75 112Z" fill="#ffe29b"/>
    </svg>
  );
}

function ArenaRewards({ championship }: { championship: boolean }) {
  return (
    <section className="arena-prizes">
      <h3><LuGift aria-hidden="true"/>排名奖励</h3>
      <table>
        <thead><tr><th>名次</th><th>物品品级</th><th>基础乐园币</th></tr></thead>
        <tbody>
          {Object.entries(REWARD_BANDS).map(([key, band]) => {
            if (championship && key === 'top100') return null;
            return (
              <tr key={key}>
                <th scope="row">{band.giveTitle && <LuCrown aria-hidden="true"/>}{band.label}</th>
                <td>{band.grades}</td>
                <td>{band.paradiseCoin.map(n => n.toLocaleString('zh-CN')).join(' – ')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>胜后按新名次结算，三连胜起获得额外乐园币。登顶可获专属称号。</p>
    </section>
  );
}

function DefeatedList({ records, onBack }: { records: DefeatedRec[]; onBack: () => void }) {
  if (!records.length) return (
    <div className="arena-notice">
      <LuTrophy aria-hidden="true" />
      <h3>暂无击败记录</h3>
      <p>在排行榜中挑选对手，获胜后可在这里回顾战报和奖励。</p>
      <button className="arena-primary" onClick={onBack}>前往排行榜</button>
    </div>
  );
  return (
    <ol className="arena-records">
      {records.map(d => (
        <li key={d.id}>
          <span className="arena-place">#{d.rank}</span>
          <div>
            <h3>{d.name}<span>{d.arenaName}</span></h3>
            <p>{[d.tier, d.job, d.strength].filter(Boolean).join(' · ')}</p>
            {d.summary && <p className="arena-summary">{d.summary}</p>}
            {d.reward && <p className="arena-reward"><LuGift aria-hidden="true"/>{d.reward}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/* 竞技场面板：阶位分支 → 选竞技场 → 排行榜（带记忆缓存）→ 自选名次 → 点对手看面板 → 挑战。
   AI 调用由 App 注入：onGenerateLadder(榜单) / onScout(建对手面板) / onChallengeBuilt(用已建对手开战) / onDiscardOpponent(丢弃)。 */

export default function ArenaPanel({ onClose, onGenerateLadder, onScout, onChallengeBuilt, onDiscardOpponent }: {
  onClose: () => void;
  onGenerateLadder: (arenaId: string, def: ArenaDef, ranks: number[], windowKey: string, signal: AbortSignal) => Promise<void>;
  onScout: (def: ArenaDef, entry: LadderEntry, signal: AbortSignal) => Promise<string | null>;
  onChallengeBuilt: (def: ArenaDef, entry: LadderEntry, cid: string) => void;
  onDiscardOpponent: (cid: string) => void;
}) {
  const profile = usePlayer(s => s.profile);
  const tier = effectiveTier(profile.tier, profile.level);
  const playerName = profile.name;
  const ladders = useArena((s) => s.ladders);
  const defeated = useArena((s) => s.defeated);
  const unlocked = useArena((s) => s.config.enabled);
  const ti = tierIndex(tier);
  const champQualified = (ladders[normalArenaId(5)]?.bestRank ?? 99999) <= 50;
  const defs = useMemo(() => arenasForTier(tier, champQualified), [tier, champQualified]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [showDefeated, setShowDefeated] = useState(false);
  const [targetInput, setTargetInput] = useState('');
  const [scoutEntry, setScoutEntry] = useState<LadderEntry | null>(null);
  const [scoutCid, setScoutCid] = useState<string | null>(null);
  const [scoutBuilding, setScoutBuilding] = useState(false);
  const ladderJob = useRef<AbortController | null>(null);
  const scoutJob = useRef<AbortController | null>(null);
  const [error, setError] = useState('');
  const scoutCidRef = useRef<string | null>(null);   // 当前正在查看、尚未挑战的临时对手（关闭即丢弃）
  const triggerRef = useRef<Element | null>(null);

  const def = defs.find((d) => d.id === selectedId) ?? defs.find(d => !d.locked) ?? defs[0];
  const ladder = ladders[def.id];
  const target = Number(targetInput);
  // 窗口会向后枚举 25 位，须确保上界仍能按整数逐个递增。
  const validTarget = Number.isSafeInteger(target) && target > 0 && target <= Number.MAX_SAFE_INTEGER - 26;

  async function run(msg: string, fn: (signal: AbortSignal) => Promise<void>) {
    if (ladderJob.current) return;
    triggerRef.current = document.activeElement;
    const job = ladderJob.current = new AbortController();
    setBusy(msg); setError('');
    try { await fn(job.signal); }
    catch (e) { if (!job.signal.aborted) setError(e instanceof Error ? e.message : '榜单保存失败，请重试。'); }
    finally { if (job === ladderJob.current) { ladderJob.current = null; setBusy(''); } }
  }
  function cancelLadder() {
    ladderJob.current?.abort();
    ladderJob.current = null;
    setBusy('');
  }

  function loadHome(d: ArenaDef) {
    const seeded = useArena.getState().ensureLadder(d.id, seedPlayerRank(d));
    return run('正在生成排行榜…', signal => onGenerateLadder(d.id, d, buildHomeRanks(seeded.playerRank, d.kind), 'home', signal));
  }
  function loadWindow(d: ArenaDef, target: number) {
    return run(`正在加载第 ${target} 名附近…`, signal => onGenerateLadder(d.id, d, buildWindowRanks(target, d.kind), `t${target}`, signal));
  }

  // 选定竞技场 → 仅确保榜单记录存在(播种「我的名次」)，**不再自动生成榜单**。
  // 榜单一旦生成就缓存为「记忆」，重开/切回不刷新。
  useEffect(() => {
    if (unlocked && !def.locked && !ladder) useArena.getState().ensureLadder(def.id, seedPlayerRank(def));
  }, [def, ladder, unlocked]);

  const sortedEntries = useMemo(
    () => (ladder?.entries ? [...ladder.entries].sort((a, b) => a.rank - b.rank) : []),
    [ladder?.entries],
  );
  const reserveNotice = reserveSeatNotice(def.id, ti, ladder?.playerRank ?? 99999);

  // 自选窗口以目标名次为中心，不让玩家从窗口首行再次查找。
  const targetRow = useRef<HTMLButtonElement>(null);
  const targetRank = ladder?.windowKey?.startsWith('t') ? Number(ladder.windowKey.slice(1)) : null;
  useEffect(() => {
    targetRow.current?.scrollIntoView({ block: 'center' });
  }, [sortedEntries, targetRank]);

  // 点对手 → 先建其面板再展示（scout）；关闭即丢弃，挑战则复用
  async function openScout(entry: LadderEntry) {
    if (scoutJob.current || ladderJob.current) return;
    triggerRef.current = document.activeElement;
    const job = scoutJob.current = new AbortController();
    setError('');
    if (scoutCidRef.current) { onDiscardOpponent(scoutCidRef.current); scoutCidRef.current = null; }
    setScoutEntry(entry); setScoutCid(null); setScoutBuilding(true);
    try {
      const cid = await onScout(def, entry, job.signal);
      if (job.signal.aborted) { if (cid) onDiscardOpponent(cid); return; }
      if (!cid) { closeScout(); return; }
      scoutCidRef.current = cid;
      setScoutCid(cid);
    } catch (e) {
      if (!job.signal.aborted) { closeScout(); setError(e instanceof Error ? e.message : '建档失败，请重试。'); }
    } finally {
      if (job === scoutJob.current) { scoutJob.current = null; setScoutBuilding(false); }
    }
  }
  function closeScout() {
    scoutJob.current?.abort();
    scoutJob.current = null;
    if (scoutCidRef.current) { onDiscardOpponent(scoutCidRef.current); scoutCidRef.current = null; }
    setScoutEntry(null); setScoutCid(null); setScoutBuilding(false);
  }
  function challengeScouted() {
    if (!scoutEntry || !scoutCid || scoutCidRef.current !== scoutCid) return;
    try { onChallengeBuilt(def, scoutEntry, scoutCid); }
    catch (e) { closeScout(); setError(e instanceof Error ? e.message : '开战失败，请重试。'); return; }
    scoutCidRef.current = null;   // 交给战斗，不再丢弃
    setScoutEntry(null); setScoutCid(null);
    onClose();
  }
  // 关面板时丢弃未挑战的临时对手
  useEffect(() => () => {
    ladderJob.current?.abort();
    scoutJob.current?.abort();
    if (scoutCidRef.current) onDiscardOpponent(scoutCidRef.current);
  }, [onDiscardOpponent]);

  const arenaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    arenaRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const panel = arenaRef.current;
    if (!panel || (!busy && !scoutEntry)) return;
    const trigger = triggerRef.current;
    panel.inert = true;
    return () => {
      panel.inert = false;
      const next = trigger instanceof HTMLElement && panel.contains(trigger) ? trigger : panel;
      next.focus({ preventScroll: true });
    };
  }, [busy, scoutEntry]);

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[60] flex items-center justify-center"
      onKeyDown={e => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.defaultPrevented) return;
        e.stopPropagation();
        if (busy) cancelLadder();
        else if (scoutEntry) closeScout();
        else if (showDefeated) setShowDefeated(false);
        else onClose();
      }}>
      <div role="dialog" aria-modal="true" aria-label="竞技场" data-sheet="Arena" className="venue venue-arena arena-sheet">
        <div ref={arenaRef} className="arena-shell" tabIndex={-1}>
          <VenueHeader id="arena" title="竞技场"
            subtitle={!unlocked ? '赛事暂停' : showDefeated ? '击败记录' : `${tier} · ${playerName || '契约者'}`}
            onClose={onClose}>
            {unlocked && (
              <button className="arena-history" onClick={() => setShowDefeated(v => !v)}>
                {showDefeated ? <><LuArrowLeft aria-hidden="true"/>返回榜单</> :
                  <><LuTrophy aria-hidden="true"/>击败记录{defeated.length > 0 && <b>{defeated.length}</b>}</>}
              </button>
            )}
          </VenueHeader>

          {error && <div role="alert" className="arena-error">
            <span>{error}</span>
            <button aria-label="关闭错误提示" onClick={() => setError('')}><LuX aria-hidden="true"/></button>
          </div>}
          {!unlocked ? (
            <div className="arena-notice">
              <LuLockKeyhole aria-hidden="true"/>
              <h3>竞技场已停用</h3>
              <button className="arena-primary" onClick={() => openSettingsPage('arena-manager')}>前往竞技场设置</button>
            </div>
          ) : showDefeated ? (
            <DefeatedList records={defeated} onBack={() => setShowDefeated(false)}/>
          ) : (
            <div className="arena-layout">
              <aside className="arena-side">
                <div className="arena-banner">
                  <ArenaCrest/>
                  {def.locked ? <strong>尚未取得资格</strong> : (
                    <dl>
                      <div className="arena-current">
                        <dt>我的名次</dt><dd>#{ladder?.playerRank ?? '—'}</dd>
                      </div>
                      <div><dt>历史最佳</dt><dd>#{ladder?.bestRank ?? '—'}</dd></div>
                      <div><dt>当前连胜</dt><dd>{ladder?.streak ?? 0}</dd></div>
                    </dl>
                  )}
                </div>
                <nav className="arena-venues" aria-label="选择赛场">
                  {defs.map(d => {
                    const Icon = ARENA_ICONS[d.kind];
                    if (defs.length === 1) return <strong key={d.id}><Icon aria-hidden="true"/>{d.name}</strong>;
                    return (
                      <button key={d.id} aria-pressed={d.id === def.id} aria-label={d.name}
                        onClick={() => { setSelectedId(d.id); setError(''); setTargetInput(''); }}>
                        <Icon aria-hidden="true"/>{d.name}
                        {d.locked ? <LuLockKeyhole aria-label="未解锁"/> : <LuChevronRight aria-hidden="true"/>}
                      </button>
                    );
                  })}
                </nav>
                <p className="arena-description">{def.desc}</p>
              </aside>

              {def.locked ? (
                <div className="arena-notice">
                  <LuLockKeyhole aria-hidden="true"/>
                  <h3>{def.name}尚未解锁</h3>
                  <p>{def.lockHint}</p>
                </div>
              ) : (
                <section className="arena-board" aria-label={def.name}>
                  <div className="arena-tools">
                    <h3><LuListOrdered aria-hidden="true"/>排行榜</h3>
                    {sortedEntries.length > 0 && (
                      <button type="button" className="arena-refresh" title="刷新排行榜" aria-label="刷新排行榜"
                        onClick={() => loadHome(def)}>
                        <LuRefreshCw aria-hidden="true"/><span>刷新</span>
                      </button>
                    )}
                    <form onSubmit={e => { e.preventDefault(); if (validTarget) loadWindow(def, target); }}>
                      <input type="text" inputMode="numeric" value={targetInput} aria-label="目标名次"
                        onChange={e => setTargetInput(e.target.value.replace(/[^\d]/g, ''))} placeholder="目标名次"/>
                      <button disabled={!validTarget}>跳转</button>
                    </form>
                  </div>
                  <div className="arena-scroll" key={`${def.id}-${ladder?.generatedAt}`}>
                    {reserveNotice && <p className="arena-reserve">{reserveNotice}</p>}
                    {sortedEntries.length === 0 ? (
                      <>
                        <div className="arena-start">
                          <button className="arena-primary" onClick={() => loadHome(def)}>
                            <LuSwords aria-hidden="true"/>生成排行榜
                          </button>
                          <p>根据你的名次匹配对手。榜单会自动保存，可随时刷新。</p>
                        </div>
                        <ArenaRewards championship={def.kind === 'championship'}/>
                      </>
                    ) : (
                      <ol className="arena-entries">
                        {sortedEntries.map(row => {
                          const e = row.rank === ladder?.playerRank || row.isPlayer
                            ? playerLadderEntry(row.rank, def.kind, profile) : row;
                          const badge = e.badge ?? ladderBadge(def.kind, e.rank);
                          const name = e.isPlayer ? (playerName || '我') : e.name;
                          const details = [e.tier, e.job, e.strength, e.persona].filter(Boolean).join(' · ');
                          return (
                            <li key={e.rank}>
                              <button className="arena-entry" disabled={e.isPlayer}
                                ref={e.rank === targetRank ? targetRow : undefined}
                                data-target={e.rank === targetRank || undefined}
                                title={[name, details].filter(Boolean).join(' · ')}
                                onClick={() => openScout(e)}>
                                <span className="arena-place" data-top={e.rank <= 3 ? e.rank : undefined}>#{e.rank}</span>
                                <span className="arena-fighter">
                                  <span><strong>{name}</strong>{badge && <em>{badge}</em>}</span>
                                  {details && <small>{details}</small>}
                                </span>
                                {e.isPlayer ? <b>我</b> : <span className="arena-inspect">查看<LuChevronRight aria-hidden="true"/></span>}
                              </button>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>

        {busy && (
          <div className="arena-busy" role="status">
            <span className="arena-spinner"/>
            <p>{busy}</p>
            <button className="arena-primary" autoFocus onClick={cancelLadder}>取消生成</button>
          </div>
        )}
      </div>

      {scoutEntry && (
        <ArenaOpponentDetail
          entry={scoutEntry} cid={scoutCid} building={scoutBuilding}
          onChallenge={challengeScouted} onClose={closeScout}
          currentRank={ladder?.playerRank}
        />
      )}
    </div>
  );
}
