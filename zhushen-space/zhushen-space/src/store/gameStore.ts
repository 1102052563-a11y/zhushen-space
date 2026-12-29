import { create } from 'zustand';
import type { Player } from '../types';
import { loadSave, writeSave, clearSave } from '../utils/save';

type PlayerField = Exclude<keyof Player, 'cleared'>;

interface GameState {
  player: Player;
  // 旧存档仍保留强化等级和已通关列表，读写时原样带回。
  enhanceLevels: Record<string, number>;
  inventory: string[];
  hardReset: () => void;
  setPlayerField: (key: PlayerField, value: number) => void;
  refillPlayer: (maxHp: number, maxMp: number) => void;
  addItem: (name: string) => void;
  removeItem: (name: string) => void;
}

const BASE_PLAYER: Player = {
  hp: 100, maxHp: 100, mp: 50, maxMp: 50, atk: 18, def: 6, san: 100, maxSan: 100, points: 0, cleared: [],
};

// atk/def 仍允许永久成长写入。开局常数已由六维公式取代，仅把相对初始值的变化并入物攻物防。
export function permanentCombatBonus() {
  const p = useGame.getState().player;
  return {
    patk: Number.isFinite(p.atk) ? p.atk - BASE_PLAYER.atk : 0,
    pdef: Number.isFinite(p.def) ? p.def - BASE_PLAYER.def : 0,
  };
}

const clampPlayer = (p: Player): Player => {
  // 兼容旧存档：缺失 mp/maxMp 时补默认值
  const maxMp = p.maxMp ?? BASE_PLAYER.maxMp;
  const mp = p.mp ?? maxMp;
  return {
    ...p,
    maxMp,
    mp: Math.min(mp, maxMp),
    hp: Math.min(p.hp, p.maxHp),
    san: Math.min(p.san, p.maxSan),
  };
};

export function readGameProgress(): Pick<GameState, 'player' | 'enhanceLevels' | 'inventory'> {
  const saved = loadSave();
  return {
    player: saved ? clampPlayer(saved.player) : { ...BASE_PLAYER },
    enhanceLevels: saved?.enhanceLevels ?? {},
    inventory: [],
  };
}

export const useGame = create<GameState>((set) => ({
  ...readGameProgress(),

  hardReset: () => {
    clearSave();
    set({ player: { ...BASE_PLAYER }, enhanceLevels: {}, inventory: [] });
  },

  setPlayerField: (key, value) =>
    set(s => ({ player: clampPlayer({ ...s.player, [key]: value }) })),

  refillPlayer: (maxHp, maxMp) =>
    set(s => ({ player: clampPlayer({ ...s.player, maxHp, hp: maxHp, maxMp, mp: maxMp }) })),

  addItem: (name) =>
    set((s) => ({ inventory: [...s.inventory, name] })),

  removeItem: (name) =>
    set((s) => {
      const idx = s.inventory.indexOf(name);
      if (idx === -1) return s;
      const next = [...s.inventory];
      next.splice(idx, 1);
      return { inventory: next };
    }),
}));

// 订阅是唯一的保存入口，直接 setState 和事务回滚也经过这里。
useGame.subscribe((s, prev) => {
  if (s.player !== prev.player || s.enhanceLevels !== prev.enhanceLevels) {
    writeSave(s.player, s.enhanceLevels);
  }
});
