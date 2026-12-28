// 全局类型定义。游戏数据与逻辑都围绕这些类型构建。

export interface Player {
  hp: number;
  maxHp: number;
  mp: number;        // 法力值
  maxMp: number;
  atk: number;
  def: number;
  san: number;       // 精神值，归零即精神崩溃
  maxSan: number;
  points: number;    // 主神奖励点，用于强化与修整
  cleared: string[]; // 已通关副本 id
}
