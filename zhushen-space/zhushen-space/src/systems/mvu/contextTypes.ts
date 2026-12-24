import type { MvuContextOptions } from './contextOptions';

/** 选择仅影响模型看到的资料。实际读写始终对照未删减的行动前变量。 */
export interface ContextSelection {
  options: MvuContextOptions;
  turn: number;
  input: string;
  story: string;
  recent: string;
  scale: number;
}
