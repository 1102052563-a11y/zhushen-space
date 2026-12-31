import { useState } from 'react';
import type { WorldOption } from '../components/WorldSelector';
import { useWorldRecord, normWorldName } from '../store/worldRecordStore';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import type { ChaosRecordDraft } from './chaosWorld';
import { createWorldCards, readProfessionQuests } from './worldCards';
import { createChaosActions } from './worldChaos';
import { generateWorldSummary } from './worldSummaries';
import { enterWorld, type EntryQuests, type EntrySession, type Departure } from './worldEntry';
import { useWorldRequests } from './worldRequests';

interface Deck {
  worlds: WorldOption[];
  quests: Record<number, EntryQuests | undefined>;
  original?: WorldOption[];
  pending?: number;
  index?: number;
}
const empty = (): Deck => ({ worlds: [], quests: {} });

export function useWorldManagement(ctx: EntrySession, setRawResponse: (raw: string) => void, closeChaosPanel: () => void) {
  const { jobs, active } = useWorldRequests();
  const [deck, setDeck] = useState(empty);
  const [previous, setPrevious] = useState<Deck>();
  const [index, setIndex] = useState(0);
  const [selectorKey, setSelectorKey] = useState(0);
  const [chaosPending, setChaosPending] = useState<ChaosRecordDraft | null>(null);
  const cards = createWorldCards(setRawResponse);
  const chaos = createChaosActions(setRawResponse);
  const { worlds, quests } = deck;
  const records = useWorldRecord(s => s.records);
  const selected = worlds[index];

  function closeCards() {
    jobs.cancel('card');
    jobs.cancel('profession');
    setIndex(0);
    setDeck(empty());
  }
  function resetWorldPanels() {
    jobs.reset();
    closeCards();
    setSelectorKey(v => v + 1);
    setPrevious(undefined);
    setChaosPending(null);
  }
  function showCards(list: WorldOption[], pending = 0, retryOf?: WorldOption[]) {
    jobs.cancel('chaos');
    jobs.cancel('card');
    jobs.cancel('profession');
    setIndex(0);
    setPrevious(undefined);
    setDeck(old => {
      // 用原对象定位同批卡片，手动改名或补卡后下标移动也能保留编辑和职业任务。
      const base = old.worlds.length ? old : previous;
      const positions = new Map(base?.original?.map((card, i) => [card, i]));
      const repaired = retryOf && base?.original === retryOf ? new Map(retryOf.map((card, i) => [card.name, i])) : undefined;
      const kept: Deck['quests'] = {};
      const updated = list.map((card, i) => {
        const at = positions.get(card) ?? repaired?.get(card.name);
        if (!base?.original || at === undefined) return card;
        if (base.quests[at]) kept[i] = base.quests[at];
        const source = base.original[at];
        const edited = base.worlds[at];
        if (source === card) return edited;
        // 正在补的残卡本身也可能改过。仅将玩家主动修改的字段覆盖到补全后的新卡上。
        const changes = Object.entries(edited).filter(([key, value]) => source[key as keyof WorldOption] !== value);
        return changes.length ? { ...card, ...Object.fromEntries(changes) } : card;
      });
      return { worlds: updated, quests: kept, original: list, pending };
    });
  }
  function editCard(at: number, patch: Partial<WorldOption>) {
    jobs.cancel('card', at);
    jobs.cancel('profession', at);
    setDeck(old => {
      const target = old.worlds[at];
      if (!target) return old;
      const next = { ...target, ...patch };
      return {
        ...old,
        worlds: old.worlds.map((w, i) => i === at ? next : w),
        quests: target.name === next.name ? old.quests : { ...old.quests, [at]: undefined },
      };
    });
  }
  function setQuests(at: number, world: WorldOption, entry: EntryQuests) {
    setDeck(old => old.worlds[at] === world
      ? { ...old, quests: { ...old.quests, [at]: entry } } : old);
  }
  async function generateProfessionQuests(at: number, world: WorldOption) {
    const entry = await jobs.run('profession', at, live => cards.generateProfessionQuests(world, live));
    if (entry) setQuests(at, world, entry);
  }
  async function runWorldSummaryPhase(recordId: string, departure?: Departure) {
    return await jobs.run('summary', recordId, async live => {
      if (!departure && !await ctx.ready()) return false;
      if (!live()) return false;
      const source = departure ?? { history: ctx.rows(), misc: useMisc.getState(), profile: usePlayer.getState().profile };
      return generateWorldSummary(recordId, live, source, setRawResponse, (rec, text, summary) => {
        const written = useWorldRecord.getState().getById(rec.id);
        void jobs.run('offset', rec.id, current => chaos.runChaosRecordPhase(rec, text, summary, current)).then(draft => {
          if (draft && useWorldRecord.getState().getById(rec.id) === written) setChaosPending(draft);
        });
      });
    }) ?? false;
  }
  function chooseWorld(world: WorldOption, entry?: EntryQuests, done?: () => void) {
    if (selected === world && (jobs.running('card', index) || jobs.running('profession', index))) {
      ctx.error('请等这张卡的世界观和职业任务生成完毕，再进入世界。');
      return;
    }
    return enterWorld(ctx, world, entry, () => {
      setPrevious(worlds.length ? { ...deck, index } : undefined);
      closeCards();
      setSelectorKey(v => v + 1);
      setChaosPending(null);
      done?.();
    }, runWorldSummaryPhase);
  }
  function closeChaos() {
    jobs.cancel('chaos');
    closeChaosPanel();
  }
  async function generateChaosWorld(keys: string[], prompt: string) {
    const card = await jobs.run('chaos', 'mixed', current => chaos.generateChaosWorld(keys, prompt, current));
    if (card) { showCards([card]); closeChaosPanel(); }
  }
  return {
    worldCards: {
      worlds, index, onJump: setIndex, onEdit: editCard, pending: deck.pending,
      onPrev: () => setIndex(i => (i - 1 + worlds.length) % worlds.length),
      onNext: () => setIndex(i => (i + 1) % worlds.length),
      hasWorldview: !!selected && records.some(r => !!r.worldview && normWorldName(r.name) === normWorldName(selected.name)),
      genBusy: active.card === index, profBusy: active.profession === index,
      cancelGeneration: () => { jobs.cancel('card', index); jobs.cancel('profession', index); },
      onGenWorldview: (i: number, world: WorldOption) => jobs.run('card', i, live => cards.generateWorldview(world, live)),
      onGenProfQuests: generateProfessionQuests,
      profQuests: quests[index]?.profQuests,
      onProfQuestsChange(at: number, world: WorldOption, text: string) {
        jobs.cancel('profession', at);
        setQuests(at, world, readProfessionQuests(text));
      },
      onSelect: (_name: string, world: WorldOption) => chooseWorld(world),
      onEnterWithProf: (at: number, world: WorldOption) => chooseWorld(world, quests[at]),
      onClose() {
        if (deck.worlds.length) setPrevious({ ...deck, index });
        closeCards();
      },
    },
    showCards, chooseWorld, resetWorldPanels, runWorldSummaryPhase, generateChaosWorld, closeChaos,
    selectorKey,
    reviewCards: previous ? {
      count: previous.worlds.length,
      open() { setDeck(previous); setIndex(previous.index ?? 0); setPrevious(undefined); },
      remove() { setPrevious(undefined); },
    } : undefined,
    summaryBusyId: typeof active.summary === 'string' ? active.summary : null,
    worldviewBusyId: typeof active.record === 'string' ? active.record : null,
    chaosCardBusy: active.chaos != null, chaosPending, setChaosPending,
    regenWorldviewForRecord: (id: string) => jobs.run('record', id, live => cards.regenWorldviewForRecord(id, live)),
  };
}
