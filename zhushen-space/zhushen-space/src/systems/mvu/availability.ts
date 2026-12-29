import type { TurnActivity } from '../turnManager';

type Context = TurnActivity & {
  forNewGame: boolean;
  pending: boolean;
  advancing: boolean;
  writing: boolean;
  images: boolean;
};

const operations = {
  profiles: '正在核对 MVU 变量', create: '正在创建角色', send: '本轮行动正在处理', world: '正在进入世界',
  recover: '正在恢复正文', restore: '正在恢复进度', save: '正在保存进度', clear: '正在清理对话',
} as const;

// 中断记录是供玩家决定去留的凭据，只有真正处于执行中的任务才占用写入锁。
// 不清除中断标记，不替玩家确认半轮进度。读档重放还要等图片和中断处理完毕。
export function mvuAvailability(s: Context) {
  const active = s.settling ? '本回合正在结算'
    : s.generating ? '正在生成正文或处理变量'
    : s.operation ? operations[s.operation]
    : s.pending ? '有待恢复的正文，请在游戏中重试或放弃本次生成'
    : s.advancing ? '请先关闭自动推进'
    : s.writing ? '正在更新角色或世界资料' : undefined;
  const modeBlock = s.forNewGame && s.operation !== 'create' ? undefined : active;
  const interrupted = !active && !s.forNewGame ? s.unfinished : undefined;
  const recovery = interrupted && ('第 ' + interrupted.turn + ' 回合' +
    (interrupted.phase === 'settlement' ? '结算中断' : '正文生成中断'));
  const replayBlock = active || (recovery ? recovery + '，请先在对话页核对并处理。'
    : s.images ? '正在处理配图，完成后可重算。' : undefined);
  return { modeBlock, recovery, replayBlock };
}
