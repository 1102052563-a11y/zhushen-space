import { defaultStoryConfig, emptyStory, storyLimits, type StoryConfig, type StoryMemory, type StorySummary } from './types';

type Fields = Record<string, unknown>;
function fields(v: unknown): Fields {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Fields : {};
}
const array = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const name = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const num = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0;

export function readStoryConfig(raw: unknown): StoryConfig {
  const data = fields(raw), cfg = { ...defaultStoryConfig };
  for (const key of ['continuity', 'lightRecall', 'lazySystemPrompt', 'autoSummary', 'trackThreads', 'remindThreads'] as const) {
    if (typeof data[key] === 'boolean') cfg[key] = data[key];
  }
  const mode = data.mode;
  if (mode === 'off' || mode === 'auto' || mode === 'always' || mode === 'local') cfg.mode = mode;
  for (const key of Object.keys(storyLimits) as (keyof typeof storyLimits)[]) {
    const [lo, hi] = storyLimits[key], n = data[key];
    if (typeof n === 'number' && Number.isFinite(n)) cfg[key] = Math.min(hi, Math.max(lo, Math.round(n)));
  }
  // 已自行调整过请求时限的旧配置继续使用原值。默认配置允许多楼总结更久才返回首包。
  if (data.summaryFirstByteTimeout === undefined && cfg.requestTimeout !== defaultStoryConfig.requestTimeout)
    cfg.summaryFirstByteTimeout = cfg.requestTimeout;
  for (const key of ['summaryModel','indexModel','summaryPrompt','indexPrompt'] as const) {
    if (typeof data[key] === 'string') cfg[key] = data[key];
  }
  return cfg;
}

export function migrateStorySettings(value: Fields) {
  const old = fields(value.narrativeMemory);
  if (value.storyConfig) return readStoryConfig(value.storyConfig);
  return readStoryConfig({
    indexModel: old.compileModelId, summaryModel: old.ingestModelId, requestTimeout: old.requestTimeout,
  });
}

export function cleanMiscSettings(raw: unknown) {
  const result = { ...fields(raw) };
  for (const key of ['largeEvery', 'factCap', 'smallCap', 'largeCap']) delete result[key];
  return result;
}

// 每个存档（包括撤销点）独立转换。旧字符串无楼层范围，不推算回合，也不参与下一批自动归档。
export function migrateStoryMemory(raw: unknown): StoryMemory {
  const src = fields(raw), value = fields(src.storyMemory);
  let story = emptyStory();
  if (value.version === 1) {
    const state = value as unknown as StoryMemory;
    for (const key of ['small','large','threads','pending'] as const) {
      if (!Array.isArray(state[key])) throw Error('剧情记忆记录不完整，请检查原存档');
    }
    const next = (rows: {id:string}[], counter: number) => rows.reduce(
      (n, r) => Math.max(n, num(Number(r.id.slice(1))) + 1), Math.max(1, num(counter)));
    story = { ...state, small: [...state.small], large: [...state.large],
      turn: num(state.turn), lastRowId: num(state.lastRowId),
      nextSmall: next(state.small,state.nextSmall), nextLarge: next(state.large,state.nextLarge),
      nextThread: next(state.threads,state.nextThread) };
  } else {
    story.turn = num(src.turnCount);
  }
  // 不同事实、总结共用一句正文时仍有独立的标题与检索词。只合并同一条原始记录。
  const keyOf = (text:string, title:string, fact?:StorySummary['legacyFact']) =>
    fact ? JSON.stringify(['fact',fact.id,title,text,fact.keywords,fact.addedAt]) : JSON.stringify(['summary',text]);
  const seen = new Set([...story.small, ...story.large].map(s => keyOf(s.text,s.title,s.legacyFact)));
  function add(kind:'small'|'large', text:string, title = '', legacyFact?: StorySummary['legacyFact']) {
    const key = keyOf(text,title || text.slice(0,24),legacyFact);
    if (!text || seen.has(key)) return;
    seen.add(key);
    const large = kind === 'large';
    const id = (large ? 'L' : 'S') + String(large ? story.nextLarge++ : story.nextSmall++).padStart(4, '0');
    story[kind].push({ id, title: title || text.slice(0,24), text, world:'', from:0, to:0, rowIds:[],
      characters:[], items:[], threadIds:[], legacy:true, ...(legacyFact ? {legacyFact} : {}) });
  }
  for (const text of array(src.largeSummaries)) add('large', name(text));
  for (const text of array(src.smallSummaries)) add('small', name(text));
  for (const item of array(src.narrativeFacts)) {
    const f = fields(item);
    add('small', name(f.text) || name(f.title), name(f.title),
      {id:name(f.id), addedAt:num(f.addedAt), keywords:array(f.keywords).map(name).filter(Boolean)});
  }
  return story;
}

export function migrateMiscData(raw: unknown) {
  const fieldsIn = fields(raw);
  const data = { ...fieldsIn };
  for (const key of ['smallSummaries','largeSummaries','summaryRound','narrativeFacts','storyMemory','settings']) delete data[key];
  return { ...data, storyMemory:migrateStoryMemory(raw), worldRevision:num(fieldsIn.worldRevision) };
}
