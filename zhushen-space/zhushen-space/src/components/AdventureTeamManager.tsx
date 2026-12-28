import { useRef, useState } from 'react';
import { useTeam, extractTeamPresetFromJson, type TeamPresetEntry } from '../store/adventureTeamStore';
import { useSettings } from '../store/settingsStore';
import ApiEndpointEditor from './ApiEndpointEditor';
import ApiRoutePicker from './ApiRoutePicker';
import { useTeamEvolutionStatus } from './useTeamEvolutionStatus';

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={onChange} className={`shrink-0 w-9 h-5 rounded-full border transition-colors ${checked ? 'bg-god/30 border-god/50' : 'bg-void border-edge'}`}>
      <div className="w-3 h-3 rounded-full bg-white mx-1 transition-all" style={{ transform: checked ? 'translateX(16px)' : 'none' }} />
    </button>
  );
}

function EntryRow({ entry }: { entry: TeamPresetEntry }) {
  const toggle = useTeam((s) => s.togglePresetEntry);
  const update = useTeam((s) => s.updatePresetEntry);
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState(entry.content);
  return (
    <div className={`px-3 py-2 ${!entry.enabled ? 'opacity-40' : ''}`}>
      <div className="flex items-center gap-2">
        <Toggle label={entry.name} checked={entry.enabled} onChange={() => toggle(entry.identifier)} />
        <span className="flex-1 text-sm text-slate-300 truncate font-mono">{entry.name}</span>
        <span className="text-[11px] font-mono text-dim/40 shrink-0">{Math.round(entry.content.length / 3.5)}t</span>
        <button onClick={() => { setOpen(!open); setContent(entry.content); }} className="text-[12px] font-mono text-dim/50 hover:text-god transition-colors shrink-0">{open ? '收起' : '编辑'}</button>
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          <textarea value={content} onChange={(e) => setContent(e.target.value)} rows={10} className="w-full bg-void border border-edge rounded px-2 py-1.5 text-[13px] font-mono text-slate-200 outline-none focus:border-god leading-relaxed resize-y" />
          <div className="flex justify-end"><button onClick={() => { update(entry.identifier, { content }); setOpen(false); }} className="px-3 py-1 text-[13px] font-mono border border-god/40 text-god rounded hover:bg-god/10 transition-colors">保存</button></div>
        </div>
      )}
    </div>
  );
}

function SettingsSection() {
  const settings = useTeam((s) => s.settings);
  const setPresetEntries = useTeam((s) => s.setPresetEntries);
  const resetPreset = useTeam((s) => s.resetPreset);
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');
  const entries = settings.entries ?? [];

  function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const result = extractTeamPresetFromJson(ev.target?.result as string);
      if (!result) setMsg('❌ 未识别到有效条目');
      else { setPresetEntries(result.entries, result.name, result.version); setMsg(`✓ 已导入「${result.name}」，共 ${result.entries.length} 条`); }
      setTimeout(() => setMsg(''), 5000);
    };
    reader.readAsText(file, 'utf-8'); e.target.value = '';
  }
  function handleExport() {
    const payload = { name: settings.presetName || '冒险团演化预设', version: settings.presetVersion, entrySharedRules: entries.map((x) => ({ id: x.identifier, name: x.name, content: x.content, enabled: x.enabled, role: x.role })) };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const aE = document.createElement('a'); aE.href = url; aE.download = `${settings.presetName || 'team-preset'}.json`; aE.click(); URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="rounded-lg border border-edge bg-panel">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 border-b border-edge">
          <div className="flex-1 min-w-[120px]">
            <div className="text-sm text-slate-200">预设规则</div>
            <div className="text-[13px] text-dim/60 mt-0.5 truncate">{settings.presetName || '（未命名）'} · {entries.length} 条</div>
          </div>
          <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleImport} />
          <button onClick={() => fileRef.current?.click()} className="px-2.5 py-1 text-[13px] font-mono border border-god/40 text-god rounded hover:bg-god/10 transition-colors">导入 JSON</button>
          <button onClick={handleExport} className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded hover:border-god/40 hover:text-god transition-colors">导出</button>
          <button onClick={resetPreset} className="px-2.5 py-1 text-[13px] font-mono border border-edge text-dim rounded hover:border-god/40 hover:text-god transition-colors">恢复默认</button>
        </div>
        {msg && <div className={`px-3 py-1.5 text-[13px] font-mono ${msg.includes('❌') ? 'text-blood' : 'text-god'}`}>{msg}</div>}
        <div className="divide-y divide-edge/50 max-h-[420px] overflow-y-auto">
          {entries.length === 0 ? <div className="px-3 py-8 text-center text-sm text-dim/40 font-mono">无条目，点「导入 JSON」或「恢复默认」</div> : entries.map((e) => <EntryRow key={e.identifier} entry={e} />)}
        </div>
        <div className="px-3 py-2 text-[12px] text-dim/50 leading-relaxed border-t border-edge break-all">
          占位符：<code className="text-god/60">{'${story_text} ${team_snapshot} ${onscreen_npcs} ${player_name}'}</code>
        </div>
      </div>
    </div>
  );
}

function ApiSection({ state }: { state: ReturnType<typeof useTeamEvolutionStatus> }) {
  const { shared, hasRoute, viaRoute, model, frequency } = state;
  const setShared = useTeam(s => s.setTeamUseSharedApi);
  const api = useTeam(s => s.teamApi);
  const update = useTeam(s => s.setTeamApi);
  const every = useTeam(s => s.settings.frequency);
  const setSettings = useTeam(s => s.setSettings);
  const hasLibrary = useSettings(s => !!s.apiLibrary.length);
  const source = viaRoute ? '优先路由' : shared ? '正文接口' : '单独配置';
  return (
    <div className="space-y-4 text-[13px] text-dim leading-relaxed">
      <section className="rounded-lg border border-edge bg-panel p-3 space-y-3">
        <div role="group" aria-label="冒险团演化方式" className="grid grid-cols-2 gap-2">
          {([true, false] as const).map(value => (
            <button key={String(value)} type="button" aria-pressed={shared === value} onClick={() => setShared(value)}
              className={`rounded-lg border p-2 text-sm ${shared === value ? 'bg-god/10 border-god/50 text-god' : 'border-edge text-dim hover:text-slate-200'}`}>
              {value ? '仅常规' : '独立 API'}
            </button>
          ))}
        </div>
        <p>{shared
          ? '只在常规模式自动演化。优先使用冒险团路由，未选路由时沿用正文接口。单机 MVU 可选「独立 API」开启演化。'
          : '常规和单机 MVU 都能自动演化。选了路由就只用路由，全部不可用时暂停请求。清空路由后只用下方单独配置。'}</p>
        <label className="flex items-center justify-between gap-2 border-t border-edge pt-3 text-sm text-slate-200">
          演化间隔（回合）
          <input type="number" min={1} step={1} value={every} onChange={e => setSettings({ frequency: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
            className="w-20 rounded border border-edge bg-void px-2 py-1 text-right outline-none focus:border-god" />
        </label>
        <p>与全局调度取较长间隔，{frequency}检查一次。单机 MVU 只检查正式剧情回合，世界结算卡、重算和单独重 Roll MVU 都不会触发。</p>
        <p className="text-amber-300">开启后，即使尚未建团，也会按间隔额外发送正文、主角姓名、在场 NPC 和团队资料，可能产生费用。</p>
      </section>
      <section className="rounded-lg border border-edge bg-panel p-3 space-y-2">
        <h3 className="text-sm text-slate-200">冒险团演化与 NPC 入团</h3>
        <p>通过 NPC 加入其他冒险团时，也会使用这里的接口生成团队档案。</p>
        <p role="status" className={model ? 'text-god break-all' : 'text-amber-300'}>
          {model ? `${source} · ${model}` : hasRoute ? '暂时没有可用接口，请检查路由。'
            : shared ? '请配置正文接口或选择冒险团路由。' : '请补全接口地址、API Key 和模型 ID。'}
        </p>
        {(hasLibrary || hasRoute) && <ApiRoutePicker routeKey="team" independentTeam={!shared}
          fallbackHint={shared ? '未选路由，沿用正文接口。' : '未选路由，使用下方单独配置。'} />}
        {!shared && !hasRoute && <ApiEndpointEditor api={api} update={update}
          parameterNote="冒险团演化和通过 NPC 入团时使用这些参数。"/>}
      </section>
    </div>
  );
}

function DispatchSettings() {
  const auto = useTeam(s => s.dispatchReportAuto);
  const setAuto = useTeam(s => s.setDispatchReportAuto);
  const shared = useTeam(s => s.dispatchUseSharedApi);
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-dim leading-relaxed">
        派遣战报和 AI 委托单独使用以下路由。评级、伤亡、战利品和收入由游戏结算，未生成战报时可查看系统纪要。
      </p>
      <ApiRoutePicker routeKey="dispatch" fallbackHint={shared ? '未选路由，沿用正文接口。' : '未选路由，使用已保存的派遣接口。'} />
      <label className="flex items-center justify-between gap-3 rounded-lg border border-edge bg-panel px-3 py-2.5">
        <div>
          <div className="text-sm text-slate-200">归来时自动生成战报</div>
          <div className="text-[13px] text-dim mt-0.5">关闭后可在「冒险团 → 派遣」手动生成战报。</div>
        </div>
        <Toggle label="归来时自动生成战报" checked={auto} onChange={() => setAuto(!auto)} />
      </label>
    </div>
  );
}

const tabs = [['api', 'API 设置'], ['settings', '演化规则'], ['dispatch', '派遣战报']] as const;
export default function AdventureTeamManager() {
  const enabled = useTeam(s => s.settings.enabled);
  const setSettings = useTeam(s => s.setSettings);
  const state = useTeamEvolutionStatus();
  const [tab, setTab] = useState<typeof tabs[number][0]>('api');
  return (
    <div className="space-y-4 max-w-2xl">
      <div className="flex items-start justify-between gap-4 border-b border-edge pb-4">
        <div>
          <h2 className="text-base font-bold text-slate-100">冒险团演化</h2>
          <p role="status">{state.mode} · {state.status}</p>
        </div>
        <label className="flex items-center gap-2 shrink-0 py-1">
          <span className="text-sm text-dim">{enabled ? '已启用' : '已停用'}</span>
          <Toggle label="启用冒险团演化" checked={enabled} onChange={() => setSettings({ enabled: !enabled })} />
        </label>
      </div>
      <div className="flex gap-1 p-1 bg-panel rounded-lg border border-edge">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}
            className={`flex-1 rounded text-sm ${tab === key ? 'bg-god/10 text-god border border-god/30' : 'text-dim hover:text-slate-200'}`}>{label}</button>
        ))}
      </div>
      {tab === 'api' && <ApiSection state={state} />}
      {tab === 'settings' && <SettingsSection />}
      {tab === 'dispatch' && <DispatchSettings />}
    </div>
  );
}
