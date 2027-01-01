// Continuity evidence is rebuilt from the loaded branch. Never persist a second copy of the save.
export type MemoryScope = 'core' | 'world' | 'recall' | 'combat';
export interface Evidence {
  scope: MemoryScope;
  text: string;
  source: string;
  score: number; // 0–100, higher = more important for this scene
  key?: string; // exclusive slot: newest evidence wins
  turn?: number;
  names?: string[];
}
export interface Scene {
  input: string;
  world: string;
  location: string;
  turn: number;
  recent: string; // last visible assistant text
  history: readonly { turn: number; text: string }[]; // visible assistant text, current visit only, oldest first
  sealed: readonly string[]; // names only in the vault
  fighting: boolean;
}
