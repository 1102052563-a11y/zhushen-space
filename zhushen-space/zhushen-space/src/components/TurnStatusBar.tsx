import { useTurnChanges } from '../store/turnChangesStore';
import { GenerationLogButton } from './GenerationDiagnostics';
import GameGlyph from './GameGlyph';
import { PreviewContent, PreviewControls, type PreviewProps } from './ConversationPreview';

const activity = {
  choices: ['🎭 同人/事实/小剧场生成中…', 'text-fuchsia-300/90'],
  item: ['物品管理处理中…', 'text-amber-400'],
  player: ['主角演化处理中…', 'text-sky-400'],
  npc: ['NPC 演化处理中…', 'text-violet-400'],
  pet: ['🐾 宠物/召唤物演化处理中…', 'text-teal-400'],
  memory: ['正在检索剧情资料…', 'text-emerald-400'],
} as const;

const notices = {
  choices: 'text-amber-300', item: 'text-god/80', player: 'text-sky-400/80', npc: 'text-violet-400/80',
  pet: 'text-teal-400/80', faction: 'text-orange-400/80', territory: 'text-emerald-400/80',
  team: 'text-cyan-400/80', cosmos: 'text-fuchsia-400/80', misc: 'text-slate-300/80',
  image: 'text-pink-400/80',
  memory: 'text-emerald-400/80',
};

type Activity = keyof typeof activity;
type Notice = keyof typeof notices;
const activityKeys = Object.keys(activity) as Activity[];
const noticeKeys = Object.keys(notices) as Notice[];

interface Props extends PreviewProps {
  turn: number;
  onChanges?: () => void;
  progress?: string;
  unresolved?: number;
  expanded: boolean;
  toggle(): void;
  review?: { count: number; open(): void; remove(): void };
  running: Partial<Record<Activity, boolean>>;
  logs: Partial<Record<Notice, string>>;
}

/** 限制多阶段同时更新时占用的高度，状态消息可独立滚动，保留正文和输入区。 */
export default function TurnStatusBar({ turn, onChanges, progress, unresolved = 0, expanded, toggle, review, running, logs, preview, DebugPanel }: Props) {
  const records = useTurnChanges(s => s.records);
  const here = records.filter(r => r.turn === turn);
  const pending = Math.max(unresolved, here.filter(r => r.status === 'pending').length);
  const summary = progress || (pending ? pending + ' 项待核对' :
    here.some(r => r.status === 'applied' || r.status === 'corrected') ? '已结算' : '');
  const busy = activityKeys.filter(key => running[key]);
  const visible = noticeKeys.filter(key => logs[key] && (key === 'choices' || !busy.some(name => name === key)));

  return <>
    <div className="turn-strip shrink-0 border-t border-edge bg-panel px-4 py-1.5 flex items-center flex-wrap gap-2 text-[11px] font-mono text-dim max-h-[23dvh] overflow-y-auto">
      <button type="button" aria-expanded={expanded} onClick={toggle}
        title="点击展开 / 收起「选择世界 · 结算任务」"
        className="flex items-center gap-1.5 hover:text-god transition-colors">
        <GameGlyph name="turn" size={16} />
        <span>第 {turn} 回合</span>
        <span>世界与任务</span>
        <GameGlyph name="down" size={14} />
      </button>
      {onChanges && <button type="button" onClick={onChanges} aria-haspopup="dialog"
        className="flex items-center gap-1.5 rounded border border-edge px-2 py-0.5 hover:border-god/60 hover:text-god">
        <span className="text-slate-200">变量变化</span>
        {summary && <span className={pending ? 'text-amber-300' : 'text-god/90'}>{summary}</span>}
      </button>}
      {review && <div className="inline-flex items-stretch gap-1">
        <button type="button" onClick={review.open}
          className="min-h-7 max-lg:min-h-8 px-2 py-0.5 border border-amber-500/40 text-amber-400 rounded hover:bg-amber-900/20 transition-colors">
          ↺ 重看世界卡
        </button>
        <button type="button" aria-label="删除世界卡" title="删除这批世界卡"
          className="inline-flex items-center gap-1 px-2 rounded border border-blood/40 text-blood hover:bg-blood/10 transition-colors"
          onClick={() => {
            if (window.confirm(`确定删除这批 ${review.count} 张世界卡？\n删除后无法重看，当前世界、任务和存档都会保留。`)) review.remove();
          }}>
          <GameGlyph name="trash" size={14} />删除
        </button>
      </div>}
      <PreviewControls preview={preview} />
      <GenerationLogButton />
      {(busy.length > 0 || visible.length > 0) && (
        <div role="status" className="flex flex-wrap items-center gap-2 min-w-0 [overflow-wrap:anywhere]">
          {busy.map(key => <span key={key} className={`flex items-center gap-1 ${activity[key][1]}`}>
            <span aria-hidden="true" className="animate-spin inline-block">◌</span>{activity[key][0]}
          </span>)}
          {visible.map(key => <span key={'notice-' + key} className={logs[key]?.startsWith('⚠') ? 'text-blood' : notices[key]}>
            {key === 'choices' && '🎭 '}{logs[key]}
          </span>)}
        </div>
      )}
    </div>
    <PreviewContent preview={preview} DebugPanel={DebugPanel} />
  </>;
}
