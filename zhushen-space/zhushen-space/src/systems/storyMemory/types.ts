export interface StoryConfig {
  continuity?: boolean;
  lightRecall?: boolean;
  lazySystemPrompt?: boolean;
  autoSummary: boolean;
  trackThreads: boolean;
  remindThreads: boolean;
  reminderAge: number;
  reminderLimit: number;
  smallEvery: number;
  largeEvery: number;
  smallLength: number;
  largeLength: number;
  mode: 'off' | 'auto' | 'always' | 'local';
  maxLarge: number;
  maxSmall: number;
  maxNpcs: number;
  maxItems: number;
  maxPlayer: number;
  indexModel: string;
  summaryModel: string;
  budget: number;
  requestTimeout: number;
  indexWait: number;
  summaryFirstByteTimeout: number;
  indexPrompt: string;
  summaryPrompt: string;
}

export const defaultStoryConfig: StoryConfig = {
  continuity: true, lightRecall: true, lazySystemPrompt: true,
  trackThreads: true, remindThreads: true, reminderAge: 15, reminderLimit: 5,
  autoSummary: true, smallEvery: 5, largeEvery: 20, smallLength: 200, largeLength: 1000,
  mode: 'auto', maxLarge: 1, maxSmall: 3, maxNpcs: 3, maxItems: 3, maxPlayer: 5,
  indexModel: '', summaryModel: '', budget: 6000, requestTimeout: 90, indexWait: 15, summaryFirstByteTimeout: 300, indexPrompt: '', summaryPrompt: '',
};

export const storyLimits = {
  reminderAge: [1, 100], reminderLimit: [1, 10],
  smallEvery: [1, 30], largeEvery: [2, 50], smallLength: [80, 800], largeLength: [300, 3000],
  maxLarge: [0, 5], maxSmall: [0, 10], maxNpcs: [0, 15], maxItems: [0, 15], maxPlayer: [0, 20],
  budget: [500, 24000], requestTimeout: [15, 300], indexWait: [3, 300], summaryFirstByteTimeout: [15, 300],
} as const;

export interface StoryTurn {
  turn: number; rowId: number; world: string; input: string; text: string; manual?: boolean;
}

export interface StorySummary {
  pinned?: boolean;
  id: string; title: string; text: string; world: string; from: number; to: number; rowIds: number[]; rowHashes?: string[];
  characters: string[]; items: string[]; children?: string[]; stale?: boolean; legacy?: boolean; legacyFact?: { id: string; addedAt: number; keywords: string[] }; threadIds: string[];
}

export interface PlotThread {
  id: string; text: string; status: 'open' | 'active' | 'done' | 'uncertain'; source: string; history?: { source:string; status: PlotThread['status'] }[];
}

export interface StoryMemory {
  version: 1; small: StorySummary[]; large: StorySummary[]; threads: PlotThread[]; pending: StoryTurn[];
  turn: number; lastRowId: number; nextSmall: number; nextLarge: number; nextThread: number; error?: string; failedBatch?: 'small'|'large'; retryTurn?: number;
}

export function emptyStory(): StoryMemory {
  return { version: 1, small: [], large: [], threads: [], pending: [],
    turn: 0, lastRowId: 0, nextSmall: 1, nextLarge: 1, nextThread: 1 };
}
