import type { MpComment, MpTurn } from '../store/multiplayerStore';

export const cluePrefix = '【共享线索】';
const line = (s: string) => s.replace(/[<>\r\n]/g, ' ').trim();

// 线索是主动发到公共频道的玩家陈述。保留最近六条，旁观发言不进入剧情。
export function publicClues(comments: MpComment[]) {
  return comments.slice(-50).flatMap(c => {
    if ((c.role !== 'host' && c.role !== 'player') || c.share || !c.text?.startsWith(cluePrefix)) return [];
    const text = line(c.text.slice(cluePrefix.length)).slice(0, 180);
    return text ? [{ id: c.id, name: line(c.name).slice(0, 40), text }] : [];
  }).slice(-6);
}

export function teamSummary(turn: MpTurn | null) {
  const check = turn?.check;
  const players = 1 + Object.keys(turn?.inputs ?? {}).length;
  const verdict = check?.result ? ` · ${line(check.action)}${check.result.success ? '成功' : '失败'}（${check.result.total} / DC ${check.dc}）` : '';
  return `【队伍纪要 · 第 ${turn?.turnId || 1} 回合】${players} 人分别完成行动${verdict}。`;
}
