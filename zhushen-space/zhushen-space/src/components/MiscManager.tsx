import { useRef, useState } from 'react';
import { useMisc, extractMiscPresetFromJson, type MiscPresetEntry } from '../store/miscStore';
import ApiRoutePicker from './ApiRoutePicker';

function Toggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <button onClick={onChange} className={`shrink-0 w-9 h-5 rounded-full border transition-colors ${checked ? 'bg-god/30 border-god/50' : 'bg-void border-edge'}`}>
      <div className="w-3 h-3 rounded-full bg-white mx-1 transition-all" style={{ transform: checked ? 'translateX(16px)' : 'none' }} />
    </button>
  );
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1.5"><label className="text-sm text-dim font-mono">{label}</label>{children}</div>;
}

/* ── 单条预设规则行（开关 + 编辑）── */
function EntryRow({ entry }: { entry: MiscPresetEntry }) {
  const toggle = useMisc((s) => s.togglePresetEntry);
  const update = useMisc((s) => s.updatePresetEntry);
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState(entry.content);
  return (
    <div className={`px-3 py-2 ${!entry.enabled ? 'opacity-40' : ''}`}>
      <div className="flex items-center gap-2">
        <Toggle checked={entry.enabled} onChange={() => toggle(entry.identifier)} />
        <span className="flex-1 text-sm text-slate-300 truncate font-mono">{entry.name}</span>
        <span className="text-[11px] font-mono text-dim/40 shrink-0">{Math.round(entry.content.length / 3.5)}t</span>
        <button onClick={() => { setOpen(!open); setContent(entry.content); }}
          className="text-[12px] font-mono text-dim/50 hover:text-god transition-colors shrink-0">
          {open ? '收起' : '编辑'}
        </button>
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={10}
            className="w-full bg-void border border-edge rounded px-2 py-1.5 text-[13px] font-mono text-slate-200 outline-none focus:border-god leading-relaxed resize-y" />
          <div className="flex justify-end">
            <button onClick={() => { update(entry.identifier, { content }); setOpen(false); }}
              className="px-3 py-1 text-[13px] font-mono border border-god/40 text-god rounded hover:bg-god/10 transition-colors">保存</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── 设置 + 预设（导入/导出/编辑）── */
function SettingsSection() {
  const settings = useMisc((s) => s.settings);
  const setSettings = useMisc((s) => s.setSettings);
  const setPresetEntries = useMisc((s) => s.setPresetEntries);
  const resetPreset = useMisc((s) => s.resetPreset);
  const paradiseTime = useMisc((s) => s.paradiseTime);
  const worldTime = useMisc((s) => s.worldTime);
  const worldName = useMisc((s) => s.worldName);
  const setTime = useMisc((s) => s.setTime);
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');

  const entries = settings.entries ?? [];

  function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const result = extractMiscPresetFromJson(ev.target?.result as string);
      if (!result) setMsg('❌ 未识别到有效条目，请确认文件格式');
      else { setPresetEntries(result.entries, result.name, result.version); setMsg(`✓ 已导入「${result.name}」，共 ${result.entries.length} 条`); }
      setTimeout(() => setMsg(''), 5000);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  }
  function handleExport() {
    const payload = {
      name: settings.presetName || '杂项演化预设',
      version: settings.presetVersion,
      entrySharedRules: entries.map((x) => ({ id: x.identifier, name: x.name, content: x.content, enabled: x.enabled, role: x.role })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${settings.presetName || 'misc-preset'}.json`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="rounded-lg border border-god/25 bg-god/5 px-3 py-3 space-y-3">
        <div className="text-sm font-medium text-god">同一回合，共用一次杂项请求</div>
        <p className="text-[13px] leading-relaxed text-dim">选择要维护的内容。关闭某项会保留已有数据，任务仍可在任务面板查看和编辑。</p>
        {([['worldEnabled', '世界与时间', '双时间、天气、世界大事、传闻与历法'],
          ['questEnabled', '主角任务', '登记新任务，核对当前环、进度和结算']] as const).map(([key, title, hint]) =>
          <div key={key} className="flex items-center gap-3 border-t border-edge/70 pt-2">
            <div className="min-w-0 flex-1"><div className="text-sm text-slate-100">{title}</div>
              <div className="text-[12px] text-dim">{hint}</div></div>
            <Toggle checked={settings[key] !== false} onChange={() => {
              const on = settings[key] === false;
              const other = key === 'worldEnabled' ? 'questEnabled' : 'worldEnabled';
              setSettings({ [key]: on, ...(!on && settings[other] === false ? { enabled: false } : {}) });
            }} />
          </div>)}
      </div>

      {/* 双时间初始值 */}
      <div className="rounded-lg border border-edge bg-panel px-3 py-2.5 space-y-2">
        <div className="text-sm text-dim mb-1">双时间 / 世界（可手动初始化，AI 会接着推进）</div>
        <Field label="轮回历时间">
          <input value={paradiseTime} onChange={(e) => setTime({ paradiseTime: e.target.value })}
            placeholder="轮回历0001年01月01日 08:00"
            className="w-full bg-void border border-edge rounded px-2 py-1 text-sm font-mono text-slate-200 outline-none focus:border-god" />
        </Field>
        <Field label="当前世界">
          <input value={worldName} onChange={(e) => setTime({ worldName: e.target.value })}
            placeholder="轮回乐园"
            className="w-full bg-void border border-edge rounded px-2 py-1 text-sm font-mono text-slate-200 outline-none focus:border-god" />
        </Field>
        <Field label="世界时间">
          <input value={worldTime} onChange={(e) => setTime({ worldTime: e.target.value })}
            placeholder="（进入任务世界后由 AI 维护）"
            className="w-full bg-void border border-edge rounded px-2 py-1 text-sm font-mono text-slate-200 outline-none focus:border-god" />
        </Field>
      </div>

      <section className="rounded-lg border border-edge bg-panel px-3 py-3 space-y-3">
        <h3 className="text-sm font-medium text-god">任务规则</h3>
        {([['questInjectEnabled', '向正文提供当前任务', '优先发送主线目标，再按相关性选择支线。'],
          ['questGuardLock', '保护已有任务结构', '允许更新进度和状态，保留原目标、奖惩、期限与路线。'],
          ['questAdvanceGate', '核验推进和结算证据', '在本地比对本轮原句和环状态，不额外请求模型。证据不足时保留进度，具体原因见回合洞察。']] as const)
          .map(([key, title, hint]) => <div key={key} className="flex items-center gap-3">
            <div className="min-w-0 flex-1"><div className="text-sm text-slate-100">{title}</div>
              <div className="text-[12px] leading-relaxed text-dim">{hint}</div></div>
            <Toggle checked={settings[key] !== false} onChange={() => setSettings({ [key]: settings[key] === false })} />
          </div>)}
        <div className="grid gap-2 border-t border-edge pt-3 sm:grid-cols-2">
          {([['questSideCap', '正文引用支线', 3, 20], ['questSideMax', '在场支线上限', 4, 50],
            ['questNewPerRound', '每轮新建上限', 1, 20], ['questRingJumpMax', '每轮跨环上限', 1, 12]] as const)
            .map(([key, label, fallback, max]) => <label key={key} className="flex items-center justify-between gap-2 text-[13px] text-dim">
              {label}
              <input className="w-16 rounded border border-edge bg-void px-2 py-1 text-right font-mono text-slate-100"
                type="number" min={0} max={max} value={settings[key] ?? fallback}
                onChange={e => setSettings({ [key]: Math.max(0, Math.min(max, Math.floor(Number(e.target.value) || 0))) })} />
            </label>)}
        </div>
        <p className="text-[12px] text-dim">正文引用支线填 0 时只提供主线。其余上限填 0 表示不限。手动编辑与重规划沿用任务面板的确认流程。</p>
      </section>

      {/* 预设：导入 / 导出 / 恢复默认 + 条目列表 */}
      <div className="rounded-lg border border-edge bg-panel">
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-edge">
          <div className="flex-1 min-w-0">
            <div className="text-sm text-slate-200">预设规则</div>
            <div className="text-[13px] text-dim/60 mt-0.5 truncate">{settings.presetName || '（未命名）'} · {entries.length} 条</div>
            <div className="text-[11px] text-god/55 mt-0.5">⟳ 每次刷新自动同步为内置最新；下方手改 / 导入仅当次会话有效</div>
          </div>
          <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleImport} />
          <button onClick={() => fileRef.current?.click()} className="px-2.5 py-1 text-[13px] font-mono border border-god/40 text-god rounded hover:bg-god/10 transition-colors">导入 JSON</button>
          <button onClick={handleExport} className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded hover:border-god/40 hover:text-god transition-colors">导出</button>
          <button onClick={resetPreset} className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded hover:border-god/40 hover:text-god transition-colors">恢复默认</button>
        </div>
        {msg && <div className={`px-3 py-1.5 text-[13px] font-mono ${msg.includes('❌') ? 'text-blood' : 'text-god'}`}>{msg}</div>}
        <div className="divide-y divide-edge/50 max-h-[420px] overflow-y-auto">
          {entries.length === 0
            ? <div className="px-3 py-8 text-center text-sm text-dim/40 font-mono">无条目，点「导入 JSON」或「恢复默认」</div>
            : entries.map((e) => <EntryRow key={e.identifier} entry={e} />)}
        </div>
        <div className="px-3 py-2 text-[12px] text-dim/50 leading-relaxed border-t border-edge">
          占位符运行时替换：<code className="text-god/60">{'${story_text} ${current_paradise_time} ${current_world_time} ${current_world_name} ${weather} ${world_events}'}</code>
        </div>
      </div>

      <div className="rounded-lg border border-god/25 bg-god/5 px-3 py-2.5 text-[12px] text-dim leading-relaxed">
        <div className="text-god/80 font-mono mb-1">任务与世界规范图鉴</div>
        在「设置 → 正文世界书」里编辑图鉴。杂项会按启用范围读取对应规则。<br />
        Gemini 和 DeepSeek 版只提交核对后的杂项指令。需要合并小总结时，剧情档案另存到独立标签中。
      </div>
    </div>
  );
}

/* ── API 设置 ── */
function ApiSection() {
  return (
    <div className="space-y-6 max-w-xl">
      <ApiRoutePicker routeKey="misc" />
    </div>
  );
}

type MiscTab = 'settings' | 'api';

export default function MiscManager() {
  const enabled = useMisc((s) => s.settings.enabled);
  const setSettings = useMisc((s) => s.setSettings);
  const [tab, setTab] = useState<MiscTab>('settings');
  const tabs: { key: MiscTab; label: string; icon: string }[] = [
    { key: 'settings', label: '演化设置', icon: '🧩' },
    { key: 'api', label: 'API 设置', icon: '⚡' },
  ];

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="flex items-start justify-between gap-4 border-b border-edge pb-4">
        <div>
          <h2 className="text-base font-bold text-slate-100">杂项演化</h2>
          <p className="text-sm text-dim mt-0.5">一次维护世界、时间和主角任务</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-sm text-dim font-mono">{enabled ? '已启用' : '已停用'}</span>
          <Toggle checked={enabled} onChange={() => setSettings({ enabled: !enabled,
            ...(!enabled && useMisc.getState().settings.worldEnabled === false && useMisc.getState().settings.questEnabled === false
              ? { worldEnabled: true, questEnabled: true } : {}) })} />
        </div>
      </div>

      <div className="flex gap-1 p-1 bg-panel rounded-lg border border-edge">
        {tabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-sm font-mono transition-colors ${tab === t.key ? 'bg-god/10 text-god border border-god/30' : 'text-dim hover:text-slate-200'}`}>
            <span>{t.icon}</span>{t.label}
          </button>
        ))}
      </div>

      {tab === 'settings' && <SettingsSection />}
      {tab === 'api' && <ApiSection />}
    </div>
  );
}
