import { generationScope } from '../systems/generationDiagnostics';
import './AtlasViews.css';
import ApiRoutePicker from './ApiRoutePicker';
import { useState, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { useWorldRequests, type WorldRequest } from '../systems/worldRequests';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback, currentApiSignal } from '../systems/apiChat';
import { normalizeSelectionTier, prepareWorldSelection } from '../systems/worldSelectionPrompt';
import { realmIdentity } from '../systems/realmIdentity';
import { generateSelection, keepBestCard, readWorldCards, selectionStatus } from '../systems/worldSelectionReply';
import { usePlayer } from '../store/playerStore';   // 读取主角所属乐园（homeParadise），生成世界时按主角真实乐园视角
import { findJoyBook, quickInsertTitles } from '../systems/joyWorldBook';   // 通用：按书名(姿势/BDSM)定位 + 取条目标题，复用于正文世界书
import { fetchWorldDetailsFor } from '../systems/worldDetail';   // 世界详情库（工坊预写档案·public/worlddetail 分片）：按点名世界注入 剧情+切入点
import { selectionLibrary, WORLD_PICK_COUNT } from '../systems/worldLib';
import { upperTier, upperTiers } from '../systems/upperWorlds';
import { realmFromLevel, TIERS } from '../systems/derivedStats';
import { planWorldBatch, rollWorldBatch, type WorldDraw } from '../systems/worldShuffle';

export interface WorldOption {
  name: string;
  desc: string;
  tier: string;
  worldType: string;
  ecology?: string;
  objective?: string;
  atmosphere?: string;
  dangerLevel: string;
  entryPoint: string;
  mainMission: string;
  sideMission: string;
  warning: string;
  reward: string;
  peakPower: string;
  contractorDist: string;
  region: string;
  identity: string;   // 主角初始身份（该世界切入时以何身份·契约者默认，可为浪人/卧底/伪英灵等）
  entryComment: string;
  entryContent: string;
  entryKeys: string[];
  priorLegacy?: string;   // 混沌世界卡专属：前人遗产（前任契约者留下的遗物/组织/传说/烂摊子）。普通世界卡无此字段。
  plotDrift?: string;     // 混沌世界卡专属：剧情偏移（相对原著，这个世界已被前人改写成什么样）。普通世界卡无此字段。
}

interface Props {
  onSelect: (text: string) => void;
  onRawResponse: (raw: string) => void;
  onPromptSent: (prompt: string) => void;
  onWorlds: (worlds: WorldOption[], pending?: number, retryOf?: WorldOption[]) => void;
  cardOpen?: boolean;
  reopenCards?: () => void;
  configure?: boolean;
  onConfigured?: () => void;
  onSettle?: () => void;   // 点「结算任务」：把【结算任务】塞进输入框，由正文 AI 按结算规则结算回归
  onInsertText?: (text: string) => void;   // 点姿势/BDSM条目标题：把标题追加进输入框（绿灯关键词，发送后触发正文世界书注入）
  expanded?: boolean;      // 收起时（idle 阶段）不渲染「选择世界/结算任务」按钮行，省空间；点状态栏展开
}

type Stage = 'idle' | 'config' | 'loading' | 'results' | 'error';

type Override = { names: string[]; append?: boolean; retry?: boolean };
const PAGE_SIZE = 24;

// 只认阶位字段开头的明确标记。卡片里备注的敌人阶位、巅峰战力不代表任务难度。
export function selectionTierName(value?: string | number) {
  const s = String(value ?? '').normalize('NFKC').trim();
  const head = s.match(/^(?:第)?([一二三四五六七八九1-9]阶?|(?:巅峰)?(?:绝强|至强)(?:巅峰)?|无上之境)(?=$|[\s(:·,]|初期|中期|后期|巅峰)/)?.[1];
  if (!head) return '';
  const t = normalizeSelectionTier(head);
  return TIERS.find(item => item === t || item === t + '阶') ?? '';
}

// 新档默认档案是一阶 1 级，尚未建立角色时不显示。旧档两个字段互相矛盾时也不替玩家决定。
export function selectionPlayerTier(profile: { name?: string; tier?: string; level?: number }) {
  if (typeof profile?.name !== 'string' || !profile.name.trim()) return '';
  const declared = selectionTierName(profile.tier);
  const level = profile.level;
  const derived = level != null && Number.isSafeInteger(level) && level > 0 ? realmFromLevel(level) : '';
  if (declared && derived && declared !== derived) return '';
  return declared || derived;
}

export function CustomWorldTierHint({ tier, onApply }: { tier: string; onApply: () => void }) {
  return <div id="custom-world-tier" className="flex basis-full items-center flex-wrap gap-x-2 gap-y-1 text-xs">
    <span className="text-amber-300">阶位留空时不限制阶位，可能生成高阶世界。</span>
    {tier && <button type="button" onClick={onApply}
      className="rounded-md border border-god/40 px-2 text-god hover:bg-god/10">带入角色阶位 · {tier}</button>}
  </div>;
}

export default function WorldSelector({ onRawResponse, onPromptSent, onWorlds, onSettle, onInsertText, expanded, cardOpen, reopenCards, configure, onConfigured }: Props) {
  const [stage, setStage] = useState<Stage>('idle');
  const { jobs, active } = useWorldRequests();
  useEffect(() => {
    if (stage === 'loading' && active.list == null) setStage('config');
  }, [active.list, stage]);
  const [quickKind, setQuickKind] = useState<'pose' | 'bdsm' | null>(null);  // 展开的快捷条目类别（姿势/BDSM）
  const [rank, setRank] = useState('');
  const [rolls, setRolls] = useState<number[]>([]);   // 点名的世界编号列表（= 世界书原始 id，可不连续）
  const [worlds, setWorlds] = useState<WorldOption[]>([]);
  const [expected, setExpected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [page, setPage] = useState(0);
  const [progress, setProgress] = useState('');
  const status = selectionStatus(expected, worlds);
  const [errorMsg, setErrorMsg] = useState('');
  const [leisure, setLeisure] = useState(false);   // 休闲世界模式：忽略阶位，按「休闲世界」世界书生成休闲/恋爱向世界
  const [customWorld, setCustomWorld] = useState('');   // 自定义手动输入想生成的世界（可与 Roll 的一起批量生成，或单独生成一张；多个用逗号/换行分隔）
  const rankRef = useRef<HTMLInputElement>(null);
  const lastDraw = useRef(new Map<string, WorldDraw>());
  const failedDraw = useRef<{ key: string; draws: Map<string, WorldDraw> }>();

  // 删除重看列表时一并丢弃补卡、追加所用的原卡。独立发起的新一批和正在编辑的配置照常保留。
  const hasCards = cardOpen || !!reopenCards;
  useLayoutEffect(() => {
    if (hasCards || !worlds.length) return;
    setWorlds([]);
    setExpected([]);
    lastDraw.current.clear();
    if (stage === 'results' || jobs.running('list', 'extend')) {
      jobs.cancel('list', 'extend');
      setErrorMsg('');
      setStage('idle');
    }
  }, [hasCards, worlds.length, stage, jobs]);

  const api = useSettings((s) => s.api);
  const systemPrompt = useSettings((s) => s.systemPrompt);
  const worldBooks = useSettings((s) => s.worldBooks);
  const textWorldBooks = useSettings((s) => s.textWorldBooks);
  const homeParadise = usePlayer((s) => s.profile.homeParadise);   // 主角所属乐园（开局选定，如 天启乐园 / 圣光乐园…）
  const roleTier = usePlayer(s => selectionPlayerTier(s.profile));
  const home = realmIdentity(homeParadise);

  // 姿势 / BDSM 快捷按钮：从正文世界书里按书名定位两本，提取可插入的条目标题（参考欢愉宫包间快捷按钮）
  const poseTitles = useMemo(() => quickInsertTitles(findJoyBook(textWorldBooks, 'pose')), [textWorldBooks]);
  const bdsmTitles = useMemo(() => quickInsertTitles(findJoyBook(textWorldBooks, 'bdsm')), [textWorldBooks]);
  const quickTitles = quickKind === 'pose' ? poseTitles : quickKind === 'bdsm' ? bdsmTitles : [];
  useEffect(() => {
    if (quickKind && !quickTitles.length) setQuickKind(null);
  }, [quickKind, quickTitles.length]);
  const insertQuick = (title: string) => { onInsertText?.(title); };

  const cn = normalizeSelectionTier(rank);
  const high = upperTier(cn) ?? (cn === '无上之境' ? cn : undefined);
  const worldLib = useMemo(() => selectionLibrary(worldBooks, cn, leisure), [worldBooks, cn, leisure]);
  const nameOf = (v: number) => worldLib.nameById.get(v) || '';
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return worldLib.ids;
    const found = worldLib.ids.filter(id => worldLib.nameById.get(id)!.toLowerCase().includes(term));
    const exact = found.findIndex(id => worldLib.nameById.get(id)!.toLowerCase() === term);
    if (exact > 0) found.unshift(...found.splice(exact, 1));
    const id = Number(term);
    if (worldLib.nameById.has(id)) {
      const at = found.findIndex(i => worldLib.nameById.get(i) === worldLib.nameById.get(id));
      if (at >= 0) found.splice(at, 1);
      found.unshift(id);
    }
    return found;
  }, [worldLib, query]);
  const listOpen = browsing || !!query.trim();
  const pages = Math.ceil(matches.length / PAGE_SIZE);
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  function closeDirectory() {
    setBrowsing(false);
    setQuery('');
    setPage(0);
  }
  function clearPicks() {
    setRolls([]);
    closeDirectory();
    setErrorMsg('');
  }
  function doRoll() {
    setErrorMsg('');
    closeDirectory();
    failedDraw.current = undefined;
    setRolls(rollWorldBatch(worldLib, cn, leisure));
  }
  function updatePick(i: number, raw: string) {
    const n = Number(raw);
    setErrorMsg('');
    setRolls(prev => prev.map((v, idx) => idx === i ? (Number.isSafeInteger(n) && n > 0 ? n : 0) : v));
  }

  useEffect(() => {
    if (!configure) return;
    if (stage !== 'loading') setStage('config');
    onConfigured?.();
  }, [configure, stage, onConfigured]);
  useEffect(() => {
    if (stage === 'config' && window.innerWidth >= 1024) rankRef.current?.focus();
  }, [stage]);

  async function generate(mode: 'batch' | 'customOnly' = 'batch', override?: Override) {
    setErrorMsg('');
    const custom = customWorld.split(/[,，\n]+/).map(s => s.trim()).filter(Boolean);
    let picks = rolls;
    if (mode === 'batch' && !override) {
      if (!picks.length && worldLib.count) {
        picks = rollWorldBatch(worldLib, cn, leisure);
        setRolls(picks);
      }
      const invalid = picks.flatMap((id, i) => nameOf(id) ? [] : [i + 1]);
      if (invalid.length) {
        setErrorMsg(`第 ${invalid.join('、')} 项没有对应世界，请修改编号或移除后再生成。`);
        return;
      }
      if (new Set(picks.map(nameOf)).size < picks.length) {
        setErrorMsg('点名中有相同的世界，请修改重复编号或移除重复项。');
        return;
      }
    }
    const names = [...new Set(override?.names ?? (mode === 'customOnly' ? custom : [...picks.map(nameOf), ...custom]))];
    if (!names.length) {
      setErrorMsg('请先选择阶位、勾选休闲世界或输入自定义世界名。');
      return;
    }
    const owner = (override?.retry || override?.append) && worlds.length ? 'extend' : mode;
    await jobs.run('list', owner, live => requestList(live, names, override));
  }

  async function requestList(live: WorldRequest, names: string[], override?: Override) {
    const chain = resolveApiChain('world', api).filter(a => a.baseUrl?.trim() && a.apiKey?.trim() && a.modelId?.trim());
    if (!chain.length) {
      setErrorMsg('世界选择还没有可用接口。请选一个已启用且填好模型的接口，再返回重试。');
      setStage('error');
      return;
    }
    setStage('loading');
    setProgress('');
    const stop = currentApiSignal();
    const active = () => live() && !stop.aborted;
    // 同一请求只抽一次。自动补卡、手动补缺、整批失败后原样重试都复用局势。
    const key = JSON.stringify([cn, leisure, names]);
    const draws = override?.retry ? lastDraw.current : failedDraw.current?.key === key
      ? failedDraw.current.draws : planWorldBatch(names, cn, leisure);
    const ctx = { tier: cn, leisure, home: home.name, books: worldBooks, systemPrompt, draws };
    const prompts: string[] = [], replies: string[] = [];
    const rejected = new Map<string, string>();
    let failedRepair: ReturnType<typeof generationScope> | undefined;
    const result = await generateSelection({
      names, live: active, retry: override?.retry,
      maxTokens: chain[0].omitParams?.includes('max_tokens') && chain[0].protocol !== 'anthropic' ? undefined : chain[0].maxTokens,
      async request(batch, repair) {
        const part = prompts.length;
        setProgress(`${repair ? '正在补齐' : '正在生成'} ${batch.length} 个世界 · 本次共 ${names.length} 个`);
        const details = await fetchWorldDetailsFor(batch).catch(() => []);
        if (!active()) return [];
        const scope = generationScope();
        const { messages, fixedEntries } = prepareWorldSelection(ctx, batch, details, repair, rejected);
        const { content } = scope.watch(await apiChatFallback(chain, messages, {
          promptTask: 'worldSelection', firstByteTimeoutMs: 290000, timeoutMs: 180000,
          requireContent: true, signal: live.signal,
          onInput(prepared) {
            if (!active()) return;
            // 接口回退时替换同一次的预览。分批和补卡均保留实际发出的请求。
            prompts[part] = prepared.map(m => '=== ' + m.role.toUpperCase() + ' ===\n' + m.content).join('\n\n');
            onPromptSent(prompts.join('\n\n────────\n\n'));
          },
        }));
        if (!active()) return [];
        replies.push(content);
        onRawResponse(replies.join('\n\n────────\n\n'));
        const cards = readWorldCards(content, batch, { ...ctx, fixedEntries }, (name, reason) => rejected.set(name, reason));
        for (const card of cards) rejected.delete(card.name);
        const { pending } = selectionStatus(batch, cards);
        // 部分可用时由列表逐名展示缺项。整批失败的弹窗会挡住卡片操作，不能把仍有缺项的回复记成已修复。
        if (repair && !pending.length) scope.repairs(['补齐世界卡 ' + batch.join('、')]);
        if (repair && !cards.length) failedRepair = scope;
        return cards;
      },
    });
    if (!result || !active()) return;
    const issues = [...rejected].map(([name, reason]) => `《${name}》${reason}`).join('，');
    const message = [result.error, issues].filter(Boolean).join('。');
    const order = override?.retry ? expected : override?.append
      ? [...new Set([...names, ...worlds.map(w => w.name)])] : names;
    if (!result.cards.length && !override?.retry) {
      failedDraw.current = { key, draws };
      if (!result.error) failedRepair?.fail(new Error(issues || '未返回指定世界 ' + names.join('、')));
      setErrorMsg(message || `未收到本次点名的 ${names.length} 张世界卡，请查看原始返回后重试。`);
      setStage('error');
      return;
    }
    const byName = new Map<string, WorldOption>();
    if (override?.append || override?.retry) for (const card of worlds) byName.set(card.name, card);
    for (const card of result.cards) {
      if (override?.retry) keepBestCard(byName, card);
      else byName.set(card.name, card);
    }
    const next = order.flatMap(n => byName.get(n) ?? []);
    failedDraw.current = undefined;
    if (!override?.retry) lastDraw.current = override?.append
      ? new Map([...lastDraw.current, ...draws]) : draws;
    setErrorMsg(message);
    setExpected(order);
    setWorlds(next);
    if (result.cards.length) onWorlds(next, selectionStatus(order, next).pending.length, override?.retry ? worlds : undefined);
    setStage('results');
  }

  function reset() {
    jobs.cancel('list');
    lastDraw.current.clear();
    failedDraw.current = undefined;
    setStage('idle');
    setRank('');
    clearPicks();
    setWorlds([]);
    setExpected([]);
    setLeisure(false);
    setCustomWorld('');
  }

  /* ── idle ── */
  if (stage === 'idle') {
    if (!expanded) return null;   // 默认收起，由状态命令栏点击展开（按钮不常用，省空间）
    return (
      <div className="atlas-view atlas-world-shortcuts shrink-0 border-t border-edge bg-panel px-3 py-2 flex flex-col gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setStage('config')}
            className="flex items-center gap-2 px-3 py-1.5 border border-god/30 text-god text-sm rounded hover:bg-god/10 transition-colors font-mono"
          >
            🌍 选择世界
          </button>
          {onSettle && (
            <button
              onClick={onSettle}
              title={'在输入框插入【结算任务】，发送后按结算规则回归' + home.name + '·' + home.room + '并发放奖励'}
              className="flex items-center gap-2 px-3 py-1.5 border border-amber-500/40 text-amber-300 text-sm rounded hover:bg-amber-500/10 transition-colors font-mono"
            >
              📊 结算任务
            </button>
          )}
          {/* 姿势 / BDSM 快捷按钮（参考欢愉宫包间）：展开正文世界书条目标题→点一下填进输入框，发送后绿灯关键词触发对应描写注入 */}
          {onInsertText && poseTitles.length > 0 && (
            <button
              onClick={() => setQuickKind(quickKind === 'pose' ? null : 'pose')}
              title="性爱姿势世界书：点选体位标题填入输入框（绿灯关键词，发送后正文世界书自动注入对应描写）"
              className={`flex items-center gap-1.5 px-3 py-1.5 border text-sm rounded font-mono transition-colors ${quickKind === 'pose' ? 'border-pink-400/60 text-pink-100 bg-pink-500/15' : 'border-pink-500/30 text-pink-300/90 hover:bg-pink-500/10'}`}
            >
              🤸 姿势 <span className="text-pink-300/40">{poseTitles.length}</span>
            </button>
          )}
          {onInsertText && bdsmTitles.length > 0 && (
            <button
              onClick={() => setQuickKind(quickKind === 'bdsm' ? null : 'bdsm')}
              title="BDSM 世界书：点选道具/调教标题填入输入框（绿灯关键词，发送后正文世界书自动注入对应描写）"
              className={`flex items-center gap-1.5 px-3 py-1.5 border text-sm rounded font-mono transition-colors ${quickKind === 'bdsm' ? 'border-pink-400/60 text-pink-100 bg-pink-500/15' : 'border-pink-500/30 text-pink-300/90 hover:bg-pink-500/10'}`}
            >
              ⛓ BDSM <span className="text-pink-300/40">{bdsmTitles.length}</span>
            </button>
          )}
          {quickKind && <span className="text-[11px] font-mono text-dim/45">点选填入输入框 · 可多选</span>}
          {quickKind && <button onClick={() => setQuickKind(null)} className="ml-auto text-dim/40 hover:text-pink-200 text-[12px] font-mono">收起 ✕</button>}
        </div>
        {quickKind && (
          <div className="max-h-32 overflow-y-auto flex flex-wrap gap-1.5 rounded-lg border border-pink-500/15 bg-void/50 p-2">
            {quickTitles.map((t) => (
              <button key={t} onClick={() => insertQuick(t)}
                className="text-[12px] px-2 py-0.5 rounded-full border border-pink-500/25 text-pink-100/90 bg-pink-500/5 hover:bg-pink-500/20 hover:border-pink-400/50 transition-colors">
                {t}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  /* ── config ── */
  if (stage === 'config') {
    return (
      <div className="atlas-view atlas-world-config shrink-0 border-t border-god/20 bg-panel px-4 py-3 space-y-3"
        onKeyDown={e => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); reset(); }
        }}>
        {/* 阶位 / 休闲 + 操作按钮 */}
        <div className="flex-wrap flex items-center gap-y-2 gap-x-1 text-sm">
          <span className={`text-god/80 font-mono shrink-0 ${leisure ? 'opacity-30' : ''}`}>选择</span>
          <input
            ref={rankRef}
            aria-label="世界阶位"
            value={rank}
            disabled={leisure}
            onChange={e => {
              if (normalizeSelectionTier(e.target.value) !== cn) clearPicks();
              setRank(e.target.value);
            }}
            placeholder="X"
            className={`w-20 ${high ? '' : 'max-lg:w-12'} bg-void border-b border-god/40 px-1 py-0.5 text-sm text-slate-200 placeholder:text-dim/60 outline-none focus:border-god text-center font-mono ${leisure ? 'opacity-30' : ''}`}
          />
          <span className={`text-god/80 font-mono shrink-0 ${leisure ? 'opacity-30' : ''}`}>{high ? '世界' : '阶世界'}</span>
          <button
            onClick={() => { clearPicks(); setLeisure(v => !v); }}
            title="休闲世界：忽略阶位，按内置「休闲世界」世界书生成休闲 / 恋爱向轻松世界"
            className={`ml-2 px-2.5 py-1.5 text-sm border rounded font-mono transition-colors ${leisure ? 'border-emerald-400/70 bg-emerald-900/30 text-emerald-200' : 'border-emerald-500/30 text-emerald-300/80 hover:bg-emerald-900/20'}`}
          >
            🌴 休闲世界{leisure ? ' ✓' : ''}
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => generate('batch')}
              title="生成上方 Roll 点名的世界；若下方「✨ 自定义世界」框有填，也一并生成"
              className="px-4 py-1.5 text-sm border border-god/50 text-god rounded hover:bg-god/10 font-mono transition-colors"
            >
              生成
            </button>
            <button type="button" aria-label="关闭世界选择配置" onClick={reset} className="text-dim hover:text-blood text-sm font-mono w-8 h-8 text-center">✕</button>
          </div>
        </div>

        {errorMsg && <div role="alert" className="text-[12px] font-mono text-amber-300">{errorMsg}</div>}
        {!leisure && (
          <div className="flex items-center gap-1 text-xs flex-wrap" aria-label="高阶世界目录">
            <span className="text-dim mr-1">九阶以上</span>
            {upperTiers.map(t => <button key={t} type="button" aria-pressed={high === t}
              onClick={() => { if (high !== t) clearPicks(); setRank(t); }}
              className={`min-h-8 px-2 rounded-md border ${high === t ? 'border-god/60 bg-god/10 text-god' : 'border-edge text-dim hover:text-god'}`}>{t}</button>)}
          </div>
        )}
        {leisure && (
          <div className="text-[12px] font-mono text-emerald-300/70">🌴 休闲模式：忽略阶位，从休闲世界库点名世界（可 🎲 Roll 或手改编号），点「生成」即生成你点名的休闲 / 恋爱向世界。</div>
        )}

        {/* 点名世界：Roll / 编辑「世界编号」，每个编号对应该阶世界库里的一个世界；改编号即点名想要的世界，下方实时显示对应世界名 */}
        <div className="space-y-2">
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={doRoll}
              disabled={worldLib.count === 0}
              className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 border border-amber-500/40 text-amber-400 text-sm rounded hover:bg-amber-900/20 font-mono transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              🎲 随机点名 {worldLib.count ? Math.min(WORLD_PICK_COUNT, worldLib.count) : WORLD_PICK_COUNT} 个
            </button>
            {worldLib.count > 0 ? (
              <button aria-expanded={listOpen} onClick={() => listOpen ? closeDirectory() : setBrowsing(true)}
                className="text-[12px] font-mono text-dim hover:text-god" title="浏览当前世界目录">
                {leisure ? '休闲' : high || `${cn}阶`}世界库共 <span className="text-god">{worldLib.count}</span> 个 · {listOpen ? '收起 ▴' : '浏览 ▾'}
              </button>
            ) : (
              <span className="text-[12px] font-mono text-amber-300/70">先在上方填阶位（一 / 二 / 3…）{leisure ? '' : ' 或勾选 🌴 休闲'}，载入世界库后再点名</span>
            )}
            {worldLib.count > 0 && (
              <input
                type="search" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }}
                placeholder="搜索世界名或编号" aria-label="搜索世界名或编号"
                className="bg-void/60 flex-[1_1_12rem] border border-edge rounded-md px-2 text-[13px] text-slate-200 focus:border-god outline-none"
              />
            )}
            {rolls.length > 0 && (
              <button onClick={clearPicks} className="text-[12px] text-dim hover:text-god font-mono">清空点名</button>
            )}
          </div>
          {worldLib.count > 0 && !listOpen && (
            <div className="text-xs text-dim">随机优先不同系列，降低近三批的权重。{leisure ? '单人日常，侧重交往和探索。' : '生成前确定本局生态与行动方向。'}</div>
          )}
          {listOpen && worldLib.count > 0 && (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-dim">
                <span role="status">
                  {matches.length ? (query.trim() ? `找到 ${matches.length} 个 · ` : '') + '点名称加入或移除' : '当前世界库没有匹配项，可在下方输入自定义世界。'}
                </span>
                {pages > 1 && (
                  <div className="ml-auto flex items-center gap-1">
                    <button aria-label="世界目录上一页" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}
                      className="w-8 text-god disabled:opacity-30">‹</button>
                    <select aria-label="世界目录页码" className="bg-void text-slate-200 px-1 h-8 border border-edge rounded"
                      value={currentPage} onChange={e => setPage(Number(e.target.value))}>
                      {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{i + 1} / {pages}</option>)}
                    </select>
                    <button aria-label="世界目录下一页" disabled={currentPage === pages - 1} onClick={() => setPage(currentPage + 1)}
                      className="w-8 text-god disabled:opacity-30">›</button>
                  </div>
                )}
              </div>
              <div key={`${currentPage}:${query}`} className="flex gap-1.5 flex-wrap max-h-32 overflow-y-auto">
                {matches.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(id => {
                  const name = nameOf(id);
                  const picked = rolls.some(v => nameOf(v) === name);
                  return (
                    <button key={id} aria-pressed={picked} title={name}
                      onClick={() => {
                        setErrorMsg('');
                        setRolls(prev => picked ? prev.filter(v => nameOf(v) !== name) : [...prev, id]);
                      }}
                      className={`px-2 py-1 text-xs max-w-full truncate border rounded-md ${picked ? 'border-god/50 text-god bg-god/10' : 'border-edge text-slate-200 hover:border-god/60'}`}>
                      {picked ? '✓' : '+'} {id} · {name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {rolls.length > 0 && worldLib.count > 0 && (
            <>
              <div className="grid grid-cols-5 max-lg:grid-cols-2 gap-2">
              {rolls.map((v, i) => {
                const nm = nameOf(v);
                return (
                  <div key={i} className="flex flex-col gap-0.5 border border-edge rounded-lg px-2 py-1.5 bg-void/40">
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-dim/40 font-mono shrink-0">{i + 1}.</span>
                      <input
                        type="number" min={1} value={v || ''} aria-label={`第 ${i + 1} 个世界编号`}
                        onChange={(e) => updatePick(i, e.target.value)}
                        className="w-full bg-void border-b border-god/30 px-1 py-0.5 text-[13px] text-amber-300 font-mono text-center outline-none focus:border-god"
                      />
                      <button aria-label={`移除第 ${i + 1} 个世界`} className="shrink-0 px-1 text-dim hover:text-blood"
                        onClick={() => { setErrorMsg(''); setRolls(prev => prev.filter((_, idx) => idx !== i)); }}>×</button>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className={`flex-1 min-w-0 text-[11px] font-mono leading-tight truncate ${nm ? 'text-god/80' : 'text-blood/70'}`} title={nm || '无此编号'}>
                        {nm || '— 无此编号'}
                      </span>
                      <button
                        onClick={() => generate('batch', { names: [nm], append: true })}
                        disabled={!nm}
                        title={nm ? `只生成「${nm}」这一个世界（快，不必等其他；结果累加到已生成列表）` : '无此编号'}
                        className="shrink-0 text-[12px] leading-none px-1 py-0.5 rounded border border-god/30 text-god hover:bg-god/10 transition-colors disabled:opacity-25 disabled:cursor-not-allowed"
                      >✨</button>
                    </div>
                  </div>
                );
              })}
              </div>
              <div className="text-[11px] font-mono text-dim/60">已点名 {rolls.length} 个世界。点 ✨ 单独生成并保留已有卡片，点「生成」提交整份清单。</div>
            </>
          )}

          {/* 自定义世界：手动输入想生成的世界名——「✨ 单独生成」只出这几张；也可留着与上方 Roll 的一起点「生成」批量出 */}
          <div className="atlas-custom-world flex items-center gap-2 flex-wrap border-t border-edge/50 pt-2">
            <span className="text-[12px] font-mono text-god/70 shrink-0">✨ 自定义世界<span className="text-dim"> · 多个用逗号隔开</span></span>
            {!leisure && !cn && <CustomWorldTierHint tier={roleTier}
              onApply={() => setRank(normalizeSelectionTier(roleTier))} />}
            <input
              value={customWorld}
              aria-describedby={!leisure && !cn ? 'custom-world-tier' : undefined}
              onChange={(e) => setCustomWorld(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && customWorld.trim()) generate('customOnly'); }}
              aria-label="自定义世界名称，多个用逗号隔开" placeholder="手动输入想生成的世界名"
              className="flex-1 min-w-[180px] bg-void border-b border-god/30 px-2 py-1 text-[13px] text-slate-200 placeholder:text-dim/50 font-mono outline-none focus:border-god"
            />
            <button
              onClick={() => generate('customOnly')}
              disabled={!customWorld.trim()}
              title="只为你手动输入的自定义世界生成卡片（不含上方 Roll 的世界·可不填阶位/不 Roll）"
              className="shrink-0 px-3 py-1.5 border border-god/50 text-god text-[13px] rounded hover:bg-god/10 font-mono transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            >
              ✨ 单独生成
            </button>
          </div>
          <div className="text-xs text-dim">「单独生成」只生成手填的世界。上方「生成」会合并点名和手填名单，同名只出一张。
            {!!worldLib.count && !rolls.length && <>未点名时，上方「生成」会额外随机抽取 {Math.min(worldLib.count, WORLD_PICK_COUNT)} 个世界。</>}
            按接口长度分批，每批最多自动补一次缺项。</div>
        </div>

      </div>
    );
  }

  /* ── loading ── */
  if (stage === 'loading') {
    return (
      <div className="shrink-0 border-t border-god/20 bg-panel px-4 py-3 flex items-center gap-3 text-sm font-mono text-god/70">
        <span className="animate-spin inline-block">◌</span>
        <span role="status">{progress || '正在生成世界列表，请稍候…'}</span>
        <button onClick={reset} className="ml-auto text-dim hover:text-blood">取消</button>
      </div>
    );
  }

  /* ── error ── */
  if (stage === 'error') {
    return (
      <div className="shrink-0 border-t border-blood/30 bg-panel">
        <div className="px-4 py-2 flex flex-wrap items-center gap-3 text-sm">
          <span role="alert" className="text-blood font-mono break-words">⚠ {errorMsg}</span>
          <button onClick={() => setStage('config')} className="ml-auto px-3 py-1 border border-edge text-dim rounded hover:text-god hover:border-god/40 font-mono transition-colors">返回配置</button>
          <button onClick={reset} aria-label="关闭世界选择" className="text-dim hover:text-blood font-mono">✕</button>
          <details className="w-full max-h-[25dvh] overflow-y-auto" open={errorMsg.includes('没有可用接口')}>
            <summary className="cursor-pointer text-god">设置世界选择接口</summary>
            <ApiRoutePicker routeKey="world" fallbackHint="留空时使用全局接口。选择后由你再次点击生成才会请求。"/>
          </details>
        </div>
      </div>
    );
  }

  /* ── results ── */
  return (
    <div className="shrink-0 border-t border-god/20 bg-panel px-4 max-lg:px-3 py-2 max-lg:py-2.5 flex items-center gap-3 max-lg:gap-2 flex-wrap text-sm font-mono">
      <span className="text-god/80">🌍 已生成 {worlds.length} 张世界卡{cardOpen ? '，请在卡片中选择' : ''}</span>
      {!cardOpen && reopenCards && <button type="button" onClick={reopenCards}
        className="px-3 py-1.5 rounded border border-god/50 text-god hover:bg-god/10">打开世界卡</button>}
      {errorMsg && <span role="alert" className="text-blood text-xs break-all">{errorMsg}</span>}
      {status.pending.length > 0 && (
        <>
          <div role="status" className="min-w-0 max-h-20 overflow-y-auto text-amber-300 text-xs break-words">
            {status.missing.length > 0 && <div>未返回 {status.missing.length} 个 · {status.missing.join('、')}</div>}
            {status.incomplete.length > 0 && <div>字段不全 {status.incomplete.length} 个 · {status.incomplete.join('、')}</div>}
          </div>
          <button onClick={() => generate('batch', { names: status.pending, retry: true })}
            className="px-2 py-1 rounded border border-amber-500/40 text-amber-300 hover:bg-amber-400/10">仅补缺项</button>
        </>
      )}
      <button onClick={() => setStage('config')} className="ml-auto max-lg:ml-0 text-dim hover:text-god border border-edge px-2 py-0.5 max-lg:px-3 max-lg:py-1.5 rounded hover:border-god/40 transition-colors">修改选世界配置</button>
      <button onClick={reset} title="收起世界选择" className="shrink-0 text-dim hover:text-blood font-mono border border-edge rounded w-6 h-6 max-lg:w-8 max-lg:h-8 flex items-center justify-center hover:border-blood/40 transition-colors">✕</button>
    </div>
  );
}
