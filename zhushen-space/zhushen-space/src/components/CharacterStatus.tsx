import './ForgeKit.css';
import { useState } from 'react';

/* ── 当前状态/Buff 解析为状态胶囊（参考 fanren-remake 的状态栏样式）──
   格式：`状态名:Emoji(效果|激活条件|结束条件|来源)`，多个用 ；分隔；也兼容无括号简写 */
interface ParsedBuff { name: string; emoji: string; effect?: string; activate?: string; end?: string; source?: string }
function parseBuffs(status?: string): ParsedBuff[] {
  const s = (status ?? '').trim();
  if (!s || s === '一切正常') return [];
  const parsed = s.split(/[；;]\s*|\n+/).map((x) => x.trim()).filter(Boolean).map((seg) => {
    const m = /^(.+?)\s*[:：]?\s*([^\s:：(（]*?)\s*[（(]([\s\S]*)[)）]\s*$/.exec(seg);
    if (m) {
      const [effect, activate, end, source] = m[3].split(/\s*\|\s*/).map((p) => p && p.trim());
      // emoji 段若混入了名字（无 : 分隔时），尽量回退
      return { name: m[1].trim(), emoji: /[A-Za-z0-9一-龥]/.test(m[2]) ? '' : m[2], effect, activate, end, source };
    }
    const m2 = /^(.+?)\s*[:：]\s*(\S*)$/.exec(seg);
    if (m2) return { name: m2[1].trim(), emoji: /[A-Za-z0-9一-龥]/.test(m2[2]) ? '' : m2[2] };
    return { name: seg, emoji: '' };
  });
  // 防御：AI/旧档偶发把"当前状态"写成一串无结构单字（如 "矩；协；宁；霜…"，或被换行/分号炸开），
  // 会在状态栏渲染成一排单字垃圾胶囊。多分段时剔除"纯单字、无表情/无任何效果结构"的分段，
  // 只保留真实状态（真名≥2字，或带表情/效果/激活/结束/来源结构）。剔除条件只命中"长度1且无结构"的纯垃圾，
  // 故即使全部被剔（整条状态都是单字垃圾）直接返回空也安全；单字状态本身由 parsed.length>1 守卫放行。
  if (parsed.length > 1) {
    return parsed.filter((b) =>
      (b.name?.trim().length ?? 0) >= 2 || !!b.emoji || !!b.effect || !!b.activate || !!b.end || !!b.source);
  }
  return parsed;
}
function buffTone(b: ParsedBuff): string {
  const t = b.name + (b.effect ?? '') + (b.source ?? '');
  if (/毒|伤|虚弱|疲惫|流血|麻痹|眩晕|衰弱|诅咒|损|寒|冻|灼|痛|病|昏迷|中毒|debuff|削弱|束缚|恐惧|混乱|魅惑|冰封/.test(t))
    return 'border-red-700/50 text-red-300 bg-red-900/20';
  if (/增益|强化|护|愈|恢复|提升|加成|盾|庇护|祝福|觉醒|充盈|buff|护脉|护体|加速|凝神/.test(t))
    return 'border-emerald-700/50 text-emerald-300 bg-emerald-900/20';
  return 'border-amber-700/40 text-amber-300 bg-amber-900/15';
}
export function StatusChips({ status, exclude }: { status?: string; exclude?: string[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const ex = new Set((exclude ?? []).map((x) => (x ?? '').trim()).filter(Boolean));
  // 过滤掉与「限时状态」重名的自由文本状态，避免上下重复显示同一个状态
  const buffs = parseBuffs(status).filter((b) => !ex.has((b.name ?? '').trim()));
  if (buffs.length === 0) return ex.size ? null : <div className="text-sm text-emerald-300/70">一切正常</div>;
  const cur = open !== null ? buffs[open] : null;
  const scroll = buffs.length > 4;   // 超过4个用滑窗
  return (
    <div className="space-y-2">
      <div className={`flex flex-wrap gap-1.5 ${scroll ? 'max-h-[5rem] overflow-y-auto onscene-scroll pr-1' : ''}`}>
        {buffs.map((b, i) => (
          <button key={i} aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}
            className={`forge-status max-w-full inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-sm transition-colors ${buffTone(b)} ${open === i ? 'ring-1 ring-god/40' : ''}`}>
            {b.emoji && <span>{b.emoji}</span>}
            <span>{b.name}</span>
          </button>
        ))}
      </div>
      {cur && (cur.effect || cur.activate || cur.end || cur.source) && (
        <div className="rounded-lg border border-edge bg-void/40 px-3 py-2 text-[13px] space-y-0.5">
          {cur.effect && <div><span className="text-dim/50">效果·</span> <span className="text-slate-200">{cur.effect}</span></div>}
          {cur.activate && <div><span className="text-dim/50">激活·</span> <span className="text-slate-300">{cur.activate}</span></div>}
          {cur.end && <div><span className="text-dim/50">结束·</span> <span className="text-slate-300">{cur.end}</span></div>}
          {cur.source && <div><span className="text-dim/50">来源·</span> <span className="text-slate-300">{cur.source}</span></div>}
        </div>
      )}
    </div>
  );
}

/** 把结构化文本（性格/当前状态/性经验等）按 ；; / 空格竖线 / 换行 切分成多行展示，
 *  并识别 [标签]/【标签】前缀作为左侧小标签。解决"一整块挤在一起"的问题。 */
export function SegmentedText({ text, fallback = '—', accent = false }: { text?: string; fallback?: string; accent?: boolean }) {
  const t = (text ?? '').trim();
  if (!t) return <div className="text-sm text-dim/40">{fallback}</div>;
  // 按 ；; 、被空格包围的竖线 | 、句号+空格（AI 常用作视觉分段，保留句号）、或换行切分；
  // buff 内部 (效果|激活|...) 无空格竖线不受影响
  const segs = t
    .replace(/。[ \t　]+/g, '。\n')
    .split(/[；;]\s*|\s+\|\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const tone = accent ? 'text-amber-300' : 'text-slate-200';
  if (segs.length <= 1) return <div className={`text-sm leading-relaxed whitespace-pre-wrap ${tone}`}>{t}</div>;
  return (
    <div className="space-y-1.5">
      {segs.map((s, i) => {
        const m = /^[[【]([^\]】]{1,12})[\]】][:：]?\s*([\s\S]*)$/.exec(s);
        if (m) {
          return (
            <div key={i} className="flex gap-2.5">
              <span className="shrink-0 text-[13px] font-mono text-god/60 mt-0.5 min-w-[64px]">{m[1]}</span>
              <span className={`flex-1 text-sm leading-relaxed ${tone}`}>{m[2]}</span>
            </div>
          );
        }
        return (
          <div key={i} className="flex gap-2">
            <span className="shrink-0 text-god/40 mt-0.5">·</span>
            <span className={`flex-1 text-sm leading-relaxed ${tone}`}>{s}</span>
          </div>
        );
      })}
    </div>
  );
}
