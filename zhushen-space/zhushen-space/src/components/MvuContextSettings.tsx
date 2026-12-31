import { useState } from 'react';
import { trialMvuFullTurns, useMvuContextStats, type MvuContextStats } from '../store/mvuContextStats';
import { useSettings } from '../store/settingsStore';
import { useVariableMode } from '../store/variableMode';
import { contextBudget, contextBudgets, contextLimits, readMvuContext, type MvuContextOptions,
  type MvuContextSwitch } from '../systems/mvu/contextOptions';
import GameGlyph from './GameGlyph';
import './MvuContextSettings.css';

const modes = { economy: '经济', balanced: '均衡', extended: '精细', full: '完整' } as const;
type NumberKey = keyof typeof contextLimits;
const fields = [
  ['npcDetail', 'NPC 详情', '人'], ['npcIndex', 'NPC 索引', '人'], ['sleepTurns', 'NPC 休眠间隔', '回合'],
  ['itemDetail', '物品与装备详情', '件'], ['skillDetail', '技能详情', '项'],
  ['recentDeeds', '重要经历与近期记忆', '条'], ['sideQuests', '支线任务', '项'],
] as const;
const count = (n: number) => n.toLocaleString('zh-CN');

function NumberField({ field, label, unit }: { field: NumberKey; label: string; unit: string }) {
  const value = useSettings(s => s.mvuContext[field]);
  const update = useSettings(s => s.setMvuContext);
  const [blank, setBlank] = useState(false);
  return <label className="mvc-number">{label}
    <span>
      <input type="number" aria-label={label} min={0} max={contextLimits[field]} inputMode="numeric"
        value={blank ? '' : value} onFocus={e => e.currentTarget.select()} onBlur={() => setBlank(false)}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onChange={e => {
          setBlank(!e.target.value);
          if (e.target.value) update({ [field]: e.target.valueAsNumber });
        }} />
      {unit}
    </span>
  </label>;
}

function Switch({ field, label, hint }: {
  field: MvuContextSwitch; label: string; hint?: string;
}) {
  const checked = useSettings(s => s.mvuContext[field]);
  const update = useSettings(s => s.setMvuContext);
  return <button type="button" role="switch" aria-label={label} aria-checked={checked}
    className="pref-switch" onClick={() => update({ [field]: !checked })}>
    <span>{label}{hint && <small>{hint}</small>}</span><i aria-hidden="true" />
  </button>;
}

export function ContextUsage({ stats, preview = false }: { stats: MvuContextStats; preview?: boolean }) {
  const { turn, phase, full, original, sent, budget, sections, sleeping, awakened } = stats;
  const over = !full && budget > 0 && sent > budget;
  const difference = original - sent;
  const parts = Object.entries(sections).sort((a, b) => b[1] - a[1]);
  return <section className="mvc-usage" aria-label={preview ? '预览用量' : '最近一次请求用量'} data-over={over}>
    <div className="mvc-line">
      <h4>{preview ? '本地预览' : '最近一次请求'}</h4>
      <span>第 {turn} 回合 · {phase} · {full ? '完整' : '智能压缩'}</span>
    </div>
    <div className="mvc-total">
      <strong>{count(sent)}</strong> 字符
      <span>{full || !budget ? '不限' : '软上限 ' + count(budget)}</span>
    </div>
    <div className="mvc-meter" aria-hidden="true">
      <i style={{ width: Math.min(100, sent / Math.max(1, (!full && budget) || original) * 100) + '%' }} />
    </div>
    <div className="mvc-line">
      <span>完整 {count(original)} 字符{difference > 0 && ' · 节省 ' + count(difference)}</span>
      <span>NPC 休眠 {sleeping} 人 · 唤醒 {awakened} 人</span>
    </div>
    {stats.retained && Object.keys(stats.retained).length > 0 &&
      <p className="mvc-note">物品、装备与技能的详情保留原因<br />
        {Object.entries(stats.retained).map(([why, n]) => why + ' ' + count(n) + ' 项').join(' · ')}</p>}
    {stats.battle && <p className="mvc-note">战斗视野 · 略去 {stats.battle.items} 项物品与称号、{stats.battle.outside} 名离场人物及 {stats.battle.bystanders} 名旁观者的装备技能</p>}
    {stats.sceneMode && <p className="mvc-note">{stats.sceneMode === '日常简写'
      ? '日常回合，已缩短部分规则说明。变量资料保持不变。'
      : '本轮已补充相关操作示例，不占用人物和物品的详情名额。'}</p>}
    {over && <p role="status">超出 {count(sent - budget)} 字符。关键资料优先保留，软上限不会强行截断内容。</p>}
    {!!parts.length && <details>
      <summary>各项占用（字符）</summary>
      <dl>{parts.map(([key, n]) => <div key={key}>
        <dt>{key}</dt>
        <dd><span aria-hidden="true"><i style={{ width: Math.min(100, n / Math.max(1, sent) * 100) + '%' }} /></span>{count(n)}</dd>
      </div>)}</dl>
    </details>}
  </section>;
}

function Preview({ options }: { options: MvuContextOptions }) {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(false);
  return <details className="mvc-preview" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>查看本存档的 MVU 变量和更新规则</summary>
    <p>在本机试算下一步行动，留空可查看当前场景。不会请求模型或写入存档。</p>
    <div className="mvc-preview-form">
      <input aria-label="预览行动" placeholder="例如，去找林川修理青剑" value={filter} onChange={e => setFilter(e.target.value)} />
      {open && <PreviewResult key={JSON.stringify([options, filter])} input={filter} />}
    </div>
  </details>;
}

function PreviewResult({ input }: { input: string }) {
  const [preview, setPreview] = useState<{ prompt: string; stats: MvuContextStats }>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  async function generate() {
    setLoading(true);
    setFailed(false);
    try {
      const { previewMvuContext } = await import('../systems/mvu/context');
      const { prompt, stats } = previewMvuContext(input);
      setPreview({ prompt, stats });
    } catch {
      setFailed(true);
      setPreview(undefined);
    } finally {
      setLoading(false);
    }
  }
  return <>
    <button type="button" disabled={loading} onClick={generate}>{loading ? '正在读取…' : preview ? '刷新预览' : '生成预览'}</button>
    {failed && <p role="alert">无法读取当前变量，请检查存档后重试。</p>}
    {preview && <>
      <ContextUsage stats={preview.stats} preview />
      <p>下划线开头的字段由前端维护。</p>
      <pre tabIndex={0} aria-label="MVU 变量和规则">{preview.prompt}</pre>
    </>}
  </>;
}

export default function MvuContextSettings({ disabled, forNewGame }: { disabled: boolean; forNewGame: boolean }) {
  const options = useSettings(s => s.mvuContext);
  const update = useSettings(s => s.setMvuContext);
  const mvu = useVariableMode(s => s.mode === 'mvu');
  const latest = useMvuContextStats(s => s.latest);
  const previous = useMvuContextStats(s => s.previous);
  const { enabled, mode, fullTurns, maxChars } = options;
  const budget = contextBudget(options);
  const canInspect = mvu && !forNewGame;
  return <fieldset className="pref-card mvc-panel" disabled={disabled} aria-label="MVU 上下文管理">
    <div className="mvc-header">
      <h3><GameGlyph name="book" size={19} />MVU 上下文管理</h3>
      <Switch field="enabled" label="智能压缩" />
    </div>
    <p>第 1 回合完整发送主角和 NPC 档案、装备与更新规则，不受字符预算限制。以下选项从第 2 回合起生效，独立于智能压缩、字符预算和开局完整回合数。</p>
    <Switch field="dynamicRules" label="按需发送更新规则"
      hint="按本轮行动和剧情选择建档示例与更新规则。关闭后恢复固定规则。" />
    {options.dynamicRules && <Switch field="sceneRules" label="按场景调整规则详略"
      hint="仅在明确的日常场景中缩写重复说明。战斗、任务、交易等场景保留所需规则。关闭此项后沿用第六轮精简版的按需规则，不改变变量或字符预算。" />}
    <Switch field="compactProtocol" label="精简 MVU 更新协议"
      hint="合并重复的结构和路径说明，保留约束与更新示例，不改变校验。自动纠错和分组重试仍使用完整协议。" />
    <Switch field="compactHeroFields" label="精简主角档案与物品字段"
      hint="发送主角档案、装备、背包和技能时，省略空白字段和经核对确认重复的数值与描述。保留 0、false、锁定信息和资源条件，不改动存档。" />
    <Switch field="tieredNpcs" label="NPC 分级建档"
      hint="开启后，普通居民、商贩和店员可简写档案，建档时至少有 2 件不同名的可穿戴装备。核心及主要人物、首轮新建人物仍需至少 3 件装备、3 项技能和 2 项天赋。宠物和召唤物按实际情况登记。" />
    <Switch field="battleFocus" label="战斗视野"
      hint="预算精简期优先保留参战人员、装备、战术物品、消耗品及任务线索。点名时恢复相关资料，战后自动恢复常规视图。" />
    <Switch field="compactNpcLoadout" label="非战斗精简 NPC 装备与技能"
      hint="平时只发送 NPC 装备与技能摘要。进入战斗或明确查看人物装备、技能时恢复详情。" />
    <Switch field="compactNpcFields" label="精简 NPC 空字段与重复内容"
      hint="发送 NPC 和在场宠物资料时，省略空白字段和能核对一致的重复内容。保留 0、false、锁定信息和可用的更新入口。关闭后只恢复这些字段的发送，其他设置不变。" />
    <p>以上三项 NPC 设置不影响主角。</p>
    <p>保留完整存档。副职业和势力按本轮剧情发送，未召唤宠物只显示基本资料。主角与人物各保留最近 3 条重要经历。</p>
    {enabled && <div className="mvc-modes" role="group" aria-label="压缩模式">
      {(Object.keys(modes) as MvuContextOptions['mode'][]).map(key =>
        <button type="button" key={key} aria-pressed={mode === key} onClick={() => update({ mode: key })}>
          <b>{modes[key]}</b>
          <small>{contextBudgets[key] ? count(contextBudgets[key]) + ' 字符' : '不限'}</small>
        </button>)}
    </div>}
    {budget > 0 && <>
      <div className="mvc-modes" role="group" aria-label="试用开局完整发送回合数">
        {([100, 3, 0] as const).map(n => <button key={n} type="button" aria-pressed={n === fullTurns}
          onClick={() => trialMvuFullTurns(n)}><b>{n} 回合</b><small>第 {Math.max(2, n + 1)} 回合起压缩</small></button>)}
        <button type="button" disabled={previous === undefined} onClick={() => trialMvuFullTurns()}>
          <b>恢复原值</b><small>{previous === undefined ? '本次会话' : previous + ' 回合'}</small>
        </button>
      </div>
      <div className="mvc-range">
        <NumberField field="fullTurns" label="开局完整发送变量" unit="回合" />
        <NumberField field="maxChars" label="自定义软上限" unit="字符" />
      </div>
      <p className="mvc-note">从第 {count(Math.max(2, fullTurns + 1))} 回合起压缩变量，目标 {count(budget)} 字符。
        {maxChars ? '自定义值优先，填 0 恢复所选模式的推荐值。' : '软上限填 0 时采用模式推荐值。'}</p>
      <details className="mvc-advanced">
        <summary>调整各类资料与唤醒规则</summary>
        <p>当前行动涉及的重点资料优先保留，必要时可超过软上限。重要经历每人最多 3 条，近期记忆另按下方数值选取。</p>
        <div className="mvc-range">
          {fields.map(([field, label, unit]) => <NumberField key={field} field={field} label={label} unit={unit} />)}
        </div>
        <Switch field="autoWake" label="按行动唤醒 NPC" hint="提到休眠人物时，重新带入相关资料。" />
      </details>
    </>}
    {!budget && <p className="mvc-note">不按字符预算压缩变量，保留已有压缩参数。上方各项仍可独立切换。</p>}
    <div className="mvc-line mvc-info">
      <span>按变量与规则的字符数统计，不含正文或世界书。</span>
      <button type="button" onClick={() => {
        update(readMvuContext());
        useMvuContextStats.setState({ previous: undefined });
      }}>恢复默认值</button>
    </div>
    {canInspect && (latest ? <ContextUsage stats={latest} /> : <p>本次会话还没有 MVU 请求记录。</p>)}
    {canInspect && !disabled && <Preview options={options} />}
    {!canInspect && <p>进入启用 MVU 的单机存档后，可查看实际用量和本地预览。</p>}
  </fieldset>;
}
