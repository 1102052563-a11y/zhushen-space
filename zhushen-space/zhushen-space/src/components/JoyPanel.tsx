import { useState, useEffect, useRef, useMemo } from 'react';
import { FiArrowLeft, FiArrowRight, FiCheck, FiChevronLeft, FiChevronRight, FiMessageCircle, FiRotateCcw, FiShuffle, FiX } from 'react-icons/fi';
import { openSettingsPage } from '../systems/navBus';
import { useJoy, hydrateJoyPortraits, hydrateJoyWorldBooks, JOY_PRIVATE_COLS } from '../store/joyStore';
import { loadGirlManifest, pickStagePortrait, stageFromDesire, girlCardPortrait, type GirlManifest } from '../systems/joyGirls';
import { findJoyBook, quickInsertTitles } from '../systems/joyWorldBook';
import { loadJoyPlays, MAX_SELECTED_PLAYS, type JoyPlayLib } from '../systems/joyPlays';   // 🎲玩法菜单（借鉴V3.2按选注入）
import { VenueHeader } from './VenueHeader';
import './JoyPanel.css';

const EMPTY_PLAYS: string[] = [];   // selectedPlays 老档缺省的稳定引用（防每次渲染新数组打穿 useJoy 浅比较）

// 选人画册按页裁切立绘，包间保留完整画面。造访与回合仍由 joyStore 和上层回调处理。
const STAGE_LABEL: Record<number, string> = { 1: '初见', 2: '微醺', 3: '沉沦', 4: '极致' };
const PER_PAGE = 4;

function Lotus() {
  return (
    <svg className="joy-lotus" aria-hidden="true" viewBox="0 0 48 36" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M24 3Q9 18 24 30Q39 18 24 3Z" />
      <path d="M18 14Q14 9 6 8Q6 25 24 30Q42 25 42 8Q34 9 30 14" />
      <path d="M9 20L1 19Q9 35 24 30Q39 35 47 19L39 20" />
    </svg>
  );
}

function Portrait({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState<string>();
  return src && src !== failed
    ? <img src={src} alt={name} onError={() => setFailed(src)} />
    : <span className="joy-no-portrait" role="img" aria-label={name + '暂无立绘'}>
        <Lotus />
      </span>;
}

export default function JoyPanel({
  onClose, onSend, onGreet,
}: {
  onClose: () => void;
  onSend: (girlId: string, text: string) => Promise<void>;
  onGreet: (madamId: string) => Promise<string>;
}) {
  const settings      = useJoy((s) => s.settings);
  const sessions      = useJoy((s) => s.sessions);
  const currentGirlId = useJoy((s) => s.currentGirlId);
  const selectMadam   = useJoy((s) => s.selectMadam);
  const enterGirl     = useJoy((s) => s.enterGirl);
  const leaveGirl     = useJoy((s) => s.leaveGirl);
  const resetSession  = useJoy((s) => s.resetSession);
  const setDesire     = useJoy((s) => s.setDesire);
  const worldBooks    = useJoy((s) => s.worldBooks);
  const selectedPlays = useJoy((s) => s.selectedPlays ?? EMPTY_PLAYS);   // 🎲玩法菜单勾选（老档无字段兜稳定空数组）
  const setSelectedPlays = useJoy((s) => s.setSelectedPlays);

  const girls = useMemo(() => settings.girls.filter((g) => !g.shopId), [settings.girls]);   // 隐藏「玩家产业·娼馆」同步进来的娼妇，欢愉宫只显自家名册
  const madams = girls.filter((g) => g.isMadam);
  const madamPool = madams.length ? madams : girls;
  const madam = madamPool.find((g) => g.id === settings.selectedMadamId) ?? madamPool[0];

  const [view, setView] = useState<'lobby' | 'picker' | 'chamber'>(currentGirlId ? 'chamber' : 'lobby');
  const [manifest, setManifest] = useState<GirlManifest | null>(null);
  const [greetText, setGreetText] = useState('');
  const [greetLoading, setGreetLoading] = useState(false);
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chamberPortrait, setChamberPortrait] = useState<string | null>(null);
  const [quickKind, setQuickKind] = useState<'pose' | 'bdsm' | 'plays' | null>(null);
  // 🎲玩法菜单（借鉴V3.2按选注入）：库惰性加载；分类/搜索是本面板瞬时态
  const [playLib, setPlayLib] = useState<JoyPlayLib | null>(null);
  const [playCat, setPlayCat] = useState('全部');
  const [playSearch, setPlaySearch] = useState('');
  const [showStatus, setShowStatus] = useState(false);
  const chatLog = useRef<HTMLDivElement>(null);

  const curGirl = girls.find((g) => g.id === currentGirlId) ?? null;
  const curSess = currentGirlId ? sessions[currentGirlId] : undefined;
  const desire = curSess?.desire ?? 0;
  const stage = stageFromDesire(desire);

  useEffect(() => {
    hydrateJoyPortraits();
    hydrateJoyWorldBooks();   // 确保内置世界书已加载，姿势/BDSM 快捷按钮才有标题
    loadGirlManifest().then(setManifest).catch(() => {});
  }, []);

  // 姿势 / BDSM 快捷按钮：从对应世界书提取可插入的条目标题
  const poseTitles = useMemo(() => quickInsertTitles(findJoyBook(worldBooks, 'pose')), [worldBooks]);
  const bdsmTitles = useMemo(() => quickInsertTitles(findJoyBook(worldBooks, 'bdsm')), [worldBooks]);
  const quickTitles = quickKind === 'pose' ? poseTitles : quickKind === 'bdsm' ? bdsmTitles : [];
  const insertQuick = (title: string) => setInput((prev) => (prev.trim() ? prev.replace(/\s+$/, '') + ' ' + title : title));

  // 🎲玩法菜单：首次展开才拉库（705KB·不入主包）；勾选≤3、点已选取消；随机=从当前筛选里抽一个补位
  useEffect(() => { if (quickKind === 'plays' && !playLib) loadJoyPlays().then(setPlayLib).catch(() => {}); }, [quickKind, playLib]);
  const playFiltered = useMemo(() => {
    if (!playLib) return [];
    const q = playSearch.trim();
    return playLib.plays.filter((p) => (playCat === '全部' || p.category === playCat) && (!q || p.name.includes(q)));
  }, [playLib, playCat, playSearch]);
  const togglePlay = (name: string) => {
    if (selectedPlays.includes(name)) { setSelectedPlays(selectedPlays.filter((n) => n !== name)); return; }
    if (selectedPlays.length >= MAX_SELECTED_PLAYS) return;   // 满3不加（按钮已置灰提示）
    setSelectedPlays([...selectedPlays, name]);
  };
  const randomPlay = () => {
    const pool = playFiltered.filter((p) => !selectedPlays.includes(p.name));
    if (!pool.length) return;
    const pick = pool[Math.floor(Math.random() * pool.length)].name;
    // 满员时随机替换最后一个，否则追加——「手气不好再抽」不必先手动腾位
    const base = selectedPlays.length >= MAX_SELECTED_PLAYS ? selectedPlays.slice(0, MAX_SELECTED_PLAYS - 1) : selectedPlays;
    setSelectedPlays([...base, pick]);
  };

  // 包间立绘：每回合 / 跨情欲阶段 / 换人 都重选（按阶段取图——拖动滑块同阶段内不闪图，跨阈值才换阶段）
  useEffect(() => {
    if (!curGirl) { setChamberPortrait(null); return; }
    setChamberPortrait(pickStagePortrait(manifest, curGirl.portraitFolder, desire) ?? curGirl.portrait ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, currentGirlId, stage, curSess?.turns, curGirl?.portrait, curGirl?.portraitFolder]);

  // 聊天时立绘每 5 秒自动切换一张（在当前情欲阶段的多张图之间轮换，尽量不连续重复）
  useEffect(() => {
    if (view !== 'chamber' || !curGirl) return;
    const id = setInterval(() => {
      setChamberPortrait((prev) => {
        let url = pickStagePortrait(manifest, curGirl.portraitFolder, desire);
        for (let i = 0; i < 5 && url && url === prev; i++) url = pickStagePortrait(manifest, curGirl.portraitFolder, desire);
        return url ?? prev;
      });
    }, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, manifest, currentGirlId, stage, curGirl?.portraitFolder]);

  // 聊天自动滚到底
  useEffect(() => {
    const log = chatLog.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [view, currentGirlId, curSess?.messages.length, sending, quickKind]);

  // 立绘缓存：避免每次渲染都重新随机取图导致闪烁（仅在 manifest/人物/页/情欲阶段变化时重选）
  const madamPortrait = useMemo(
    () => (madam ? girlCardPortrait(manifest, madam, 0) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manifest, madam?.id, madam?.portrait, madam?.portraitFolder],
  );
  const pagePortraits = useMemo(() => {
    const out: Record<string, string | null> = {};
    if (view !== 'picker') return out;
    const slice = girls.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE);
    for (const g of slice) out[g.id] = girlCardPortrait(manifest, g, sessions[g.id]?.desire ?? 0);
    return out;
  }, [view, manifest, page, girls, sessions]);

  const cycleMadam = (dir: 1 | -1) => {
    if (madamPool.length < 2) return;
    const i = Math.max(0, madamPool.findIndex((g) => g.id === madam?.id));
    selectMadam(madamPool[(i + dir + madamPool.length) % madamPool.length].id);
    setGreetText('');
  };

  const askGreet = async () => {
    if (greetLoading || !madam) return;
    setGreetLoading(true);
    try { const t = await onGreet(madam.id); if (t) setGreetText(t.trim()); }
    catch { /* ignore */ }
    finally { setGreetLoading(false); }
  };

  const choice = girls.find((g) => g.id === picked);
  const openPicker = (index?: number) => {
    setPage(index === undefined ? 0 : Math.floor(index / PER_PAGE));
    setPicked(index === undefined ? null : girls[index].id);
    setView('picker');
  };

  const confirmPick = () => {
    if (!choice) return;
    enterGirl(choice.id);
    setShowStatus(false);
    setQuickKind(null);
    setView('chamber');
    setInput('');
  };

  const backToLobby = () => { leaveGirl(); setView('lobby'); };

  const send = async () => {
    const text = input.trim();
    if (!text || sending || !currentGirlId) return;
    setQuickKind(null);
    setInput('');
    setSending(true);
    try { await onSend(currentGirlId, text); }
    finally { setSending(false); }
  };

  const pageGirls = girls.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE);
  const maxPage = Math.max(0, Math.ceil(girls.length / PER_PAGE) - 1);

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[65] flex items-center justify-center"
         onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label="欢愉宫" aria-modal="true" data-sheet="Joy"
           className="venue venue-joy w-full max-w-5xl h-[90dvh] overflow-hidden flex flex-col">
        <VenueHeader id="joy" title="欢愉宫" onClose={onClose}
          subtitle={view === 'lobby' ? '迎宾大厅' : view === 'picker' ? '今夜画册' : '包间 · ' + (curGirl?.name ?? '')}>
          {/* 正文同步默认关闭，仅允许通知主线有过本次造访。 */}
          <label className="joy-sync" title="开启后，离开包间时仅向正文告知本次造访，不会透露对话细节。">
            正文知晓
            <input type="checkbox" checked={!!settings.narrativeSync}
              onChange={(e) => useJoy.getState().setSettings({ narrativeSync: e.target.checked })} />
          </label>
        </VenueHeader>

        {(!girls.length || (view === 'chamber' && !curGirl)) ? (
          <div className="joy-empty">
            <Lotus />
            {girls.length ? (
              <>
                <strong>这位姑娘已不在馆中</strong>
                <button className="joy-main" onClick={backToLobby}>返回大厅</button>
              </>
            ) : (
              <>
                <strong>今夜名册为空</strong>
                <button className="joy-main" onClick={() => openSettingsPage('joy-manager')}>前往欢愉宫设置</button>
              </>
            )}
          </div>
        ) : view === 'lobby' && madam ? (
          <div className="joy-lobby">
            <section className="joy-welcome" aria-label="今夜迎宾">
              <div className="joy-host" data-seal={girls.indexOf(madam) % PER_PAGE}>
                <button className="joy-photo" onClick={askGreet} disabled={greetLoading}
                        aria-label={'请' + madam.name + '再说一句'}>
                  <Portrait src={madamPortrait} name={madam.name} />
                  <span className="joy-caption">
                    <span className="joy-id">
                      <strong>{madam.name}</strong>
                      <small>{madam.race}{madam.title && ' · ' + madam.title}</small>
                    </span>
                    <span className="joy-greet"><FiMessageCircle />{greetLoading ? '等待回应' : '再说一句'}</span>
                  </span>
                </button>
                {madamPool.length > 1 && (
                  <div className="joy-pages">
                    <button aria-label="上一位迎宾" disabled={greetLoading} onClick={() => cycleMadam(-1)}><FiChevronLeft /></button>
                    {madamPool.indexOf(madam) + 1} / {madamPool.length}
                    <button aria-label="下一位迎宾" disabled={greetLoading} onClick={() => cycleMadam(1)}><FiChevronRight /></button>
                  </div>
                )}
              </div>
              <div className="joy-greeting" aria-live="polite">
                <span aria-hidden="true">“</span>
                <p>{greetLoading ? '……' : greetText || madam.greetingPreset || '轻点立绘，听她说一句。'}</p>
              </div>
            </section>

            <section className="joy-directory">
              <div className="joy-heading">
                <Lotus />
                <h3>今夜名册</h3>
                <span>{girls.length} 位在馆</span>
              </div>
              <div className="joy-list">
                {girls.map((g, i) => (
                  <button key={g.id} data-seal={i % PER_PAGE} onClick={() => openPicker(i)} title={'在画册中查看' + g.name}>
                    <span className="joy-seal" aria-hidden="true">{Array.from(g.name)[0]}</span>
                    <span className="joy-id">
                      <strong>{g.name}</strong>
                      <small>{g.race}{g.title && ' · ' + g.title}</small>
                    </span>
                    {sessions[g.id] && <span className="joy-score">情欲 {sessions[g.id].desire}</span>}
                    <FiChevronRight />
                  </button>
                ))}
              </div>
              <button className="joy-main" onClick={() => openPicker()}>翻阅画册 <FiArrowRight /></button>
            </section>
          </div>
        ) : view === 'picker' ? (
          <div className="joy-picker">
            <div className="joy-row">
              <button className="joy-link" onClick={() => setView('lobby')}><FiArrowLeft /> 返回大厅</button>
              <div className="joy-pages">
                <button aria-label="上一页" onClick={() => setPage(page - 1)} disabled={page <= 0}><FiChevronLeft /></button>
                {page + 1} / {maxPage + 1}
                <button aria-label="下一页" onClick={() => setPage(page + 1)} disabled={page >= maxPage}><FiChevronRight /></button>
              </div>
            </div>
            <div className="joy-gallery">
              {pageGirls.map((g, i) => (
                <button className="joy-photo" key={g.id} data-seal={i} aria-pressed={picked === g.id} onClick={() => setPicked(g.id)}>
                  <Portrait src={pagePortraits[g.id]} name={g.name} />
                  <span className="joy-caption">
                    <span className="joy-id">
                      <strong>{g.name}</strong>
                      <small>{g.race}{g.title && ' · ' + g.title}</small>
                    </span>
                  </span>
                  {picked === g.id && <span className="joy-check"><FiCheck /></span>}
                </button>
              ))}
            </div>
            <button className="joy-main" onClick={confirmPick} disabled={!choice}>
              {choice ? <><span className="truncate">与「{choice.name}」进入包间</span> <FiArrowRight /></> : '请先选择一位'}
            </button>
          </div>
        ) : view === 'chamber' && curGirl && (
          <div className="joy-chamber" data-show-status={showStatus}>
            <div className="joy-row joy-room-nav">
              <button className="joy-link" onClick={backToLobby}><FiArrowLeft /> 返回大厅</button>
              <span>第 {stage} 阶 · {STAGE_LABEL[stage]}</span>
              <button className="joy-link joy-switch" onClick={() => setShowStatus(!showStatus)}
                      aria-expanded={showStatus}>{showStatus ? '返回对话' : '查看状态'} <FiChevronRight /></button>
            </div>

            <div className="joy-room-art" data-seal={girls.indexOf(curGirl) % PER_PAGE}>
              <Portrait src={chamberPortrait} name={curGirl.name} />
            </div>
            <section className="joy-status" aria-label="人物状态">
              <div className="joy-row">
                <div className="joy-id">
                  <strong>{curGirl.name}</strong>
                  <small>{curGirl.race}{curGirl.title && ' · ' + curGirl.title}</small>
                </div>
                <span className="joy-score">好感度 {curSess?.affection ?? 0}</span>
              </div>
              <label className="joy-range" title="拖动直接设定情欲值">
                <span>情欲值</span>
                <input type="range" min={0} max={100} value={desire} aria-label="自定义情欲值"
                       onChange={(e) => setDesire(curGirl.id, Number(e.target.value))} />
                <span>{desire} / 100</span>
              </label>
              {curSess?.appellation && <div>她唤你「{curSess.appellation}」</div>}
              {curSess?.innerThought && (
                <div className="joy-thought">
                  <strong>此刻心声</strong>
                  <p>{curSess.innerThought}</p>
                </div>
              )}
              <details>
                <summary>私密状态</summary>
                <PrivacyView privacy={curSess?.privacy ?? {}} />
              </details>
              <button className="joy-link joy-reset" onClick={() => {
                if (confirm(`重置与「${curGirl.name}」的状态？情欲值、私密信息与聊天记录将清空。`)) resetSession(curGirl.id);
              }}>
                <FiRotateCcw /> 重置状态
              </button>
            </section>

            <section className="joy-chat" aria-label="包间对话">
              <div className="joy-dialog">
                <div className="joy-log" role="log" ref={chatLog} hidden={!!quickKind}>
                  {!curSess?.messages.length && !sending && (
                    <div className="joy-empty"><Lotus /><p>想和{curGirl.name}聊些什么？</p></div>
                  )}
                  {curSess?.messages.map((m, i) => (
                    <div key={i} className="joy-message" data-author={m.role}>{m.content}</div>
                  ))}
                  {sending && <div className="joy-message">{curGirl.name}正在回应…</div>}
                </div>
                {quickKind && (
                  <div className="joy-menu">
                    <div className="joy-row">
                      <span>{quickKind === 'plays' ? `每轮使用已选玩法，最多 ${MAX_SELECTED_PLAYS} 个` : '点选填入输入框，可多选'}</span>
                      <button className="joy-link" onClick={() => setQuickKind(null)}><FiX /> 收起</button>
                    </div>
                    {quickKind === 'plays' ? (
                      <>
                        <div className="joy-filters">
                          <select aria-label="玩法分类" value={playCat} onChange={(e) => setPlayCat(e.target.value)}>
                            {['全部', ...(playLib?.categories ?? [])].map((c) => <option key={c}>{c}</option>)}
                          </select>
                          <input type="search" value={playSearch} onChange={(e) => setPlaySearch(e.target.value)}
                                 placeholder="搜索玩法" aria-label="搜索玩法" />
                          <button className="joy-link" onClick={randomPlay} disabled={!playFiltered.length}
                                  title="从当前筛选里随机抽一个，选满时替换最后一个">
                            <FiShuffle /> 随机
                          </button>
                        </div>
                        <div className="joy-options">
                          {!playLib ? <span>玩法库加载中…</span> : !playFiltered.length && <span>没有匹配的玩法</span>}
                          {playFiltered.map((p) => {
                            const on = selectedPlays.includes(p.name);
                            const full = !on && selectedPlays.length >= MAX_SELECTED_PLAYS;
                            return (
                              <button key={p.name} onClick={() => togglePlay(p.name)} disabled={full} aria-pressed={on}
                                      title={on ? '点击取消' : full ? `最多选 ${MAX_SELECTED_PLAYS} 个，先移除一个` : p.category}>
                                {p.name}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <div className="joy-options">
                        {quickTitles.map((t) => <button key={t} onClick={() => insertQuick(t)}>{t}</button>)}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="joy-composer">
                <div className="joy-options">
                  {poseTitles.length > 0 && (
                    <button onClick={() => setQuickKind(quickKind === 'pose' ? null : 'pose')} aria-expanded={quickKind === 'pose'}>
                      姿势 <span>{poseTitles.length}</span>
                    </button>
                  )}
                  {bdsmTitles.length > 0 && (
                    <button onClick={() => setQuickKind(quickKind === 'bdsm' ? null : 'bdsm')} aria-expanded={quickKind === 'bdsm'}>
                      BDSM <span>{bdsmTitles.length}</span>
                    </button>
                  )}
                  <button onClick={() => setQuickKind(quickKind === 'plays' ? null : 'plays')} aria-expanded={quickKind === 'plays'}
                          title={`每轮使用已选玩法，最多 ${MAX_SELECTED_PLAYS} 个，清空即移除`}>
                    玩法 <span>{selectedPlays.length || playLib?.plays.length || 458}</span>
                  </button>
                </div>
                {selectedPlays.length > 0 && (
                  <div className="joy-selected">
                    {selectedPlays.map((n) => (
                      <button key={n} onClick={() => togglePlay(n)} title="点击移除">{n} <FiX /></button>
                    ))}
                    <button className="joy-link" onClick={() => setSelectedPlays([])}>清空</button>
                  </div>
                )}
                <div className="joy-entry">
                  <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={1}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        send();
                      }
                    }}
                    aria-label="输入对话" placeholder={`对${curGirl.name}说……`} title="Enter 发送，Shift+Enter 换行" />
                  <button className="joy-main" onClick={send} disabled={!input.trim() || sending}>{sending ? '…' : '发送'}</button>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function PrivacyView({ privacy }: { privacy: Record<string, string> }) {
  return (
    <dl>
      {JOY_PRIVATE_COLS.filter((c) => c.key !== '情欲值').map((c) => {
        const value = String(privacy[c.key] ?? '').trim();
        const n = Number(value.replace(/[^\d.-]/g, ''));
        return (
          <div key={c.key}>
            <dt>{c.label}</dt>
            <dd>{!value ? '未开发' : c.num && Number.isFinite(n) ? `${n} / 100` : value}</dd>
          </div>
        );
      })}
    </dl>
  );
}
