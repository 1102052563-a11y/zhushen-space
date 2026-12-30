import { useRef, useState } from 'react';
import { useTerritory, extractTerritoryPresetFromJson, type TerritoryPresetEntry } from '../store/territoryStore';
import ApiRoutePicker from './ApiRoutePicker';
import ApiEndpointEditor from './ApiEndpointEditor';
import { useSettings } from '../store/settingsStore';
import { landApiChain } from '../systems/landEvolution';
import { legacyLandPreset } from '../systems/landContext';
import { evolutionInterval } from '../systems/evolutionSchedule';

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={onChange}
    className={'shrink-0 w-10 h-6 rounded-full border ' + (checked ? 'bg-god/30 border-god/50' : 'bg-void border-edge')}>
    <div className="w-3 h-3 rounded-full bg-white mx-1 transition-transform" style={{ transform: checked ? 'translateX(18px)' : 'none' }} />
  </button>;
}

/* ── 单条预设规则行（开关 + 编辑）── */
function EntryRow({ entry }: { entry: TerritoryPresetEntry }) {
  const toggle = useTerritory((s) => s.togglePresetEntry);
  const update = useTerritory((s) => s.updatePresetEntry);
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState(entry.content);
  return (
    <div className={`px-3 py-2 ${!entry.enabled ? 'opacity-40' : ''}`}>
      <div className="flex items-center gap-2">
        <Toggle label={entry.name} checked={entry.enabled} onChange={() => toggle(entry.identifier)} />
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
  const settings = useTerritory((s) => s.settings);
  const setSettings = useTerritory((s) => s.setSettings);
  const setPresetEntries = useTerritory((s) => s.setPresetEntries);
  const resetPreset = useTerritory((s) => s.resetPreset);
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');

  const entries = settings.entries ?? [];
  const schedule = useSettings(s => s.phaseSched?.territory);
  const frequency = evolutionInterval(schedule, settings.frequency);

  function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const result = extractTerritoryPresetFromJson(ev.target?.result as string);
      if (!result) setMsg('❌ 未识别到有效条目，请确认文件格式');
      else { setPresetEntries(result.entries, result.name, result.version); setMsg(`✓ 已导入「${result.name}」，共 ${result.entries.length} 条`); }
      setTimeout(() => setMsg(''), 5000);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  }
  function handleExport() {
    const payload = {
      name: settings.presetName || '领地演化预设',
      version: settings.presetVersion,
      entrySharedRules: entries.map((x) => ({ id: x.identifier, name: x.name, content: x.content, enabled: x.enabled, role: x.role })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${settings.presetName || 'territory-preset'}.json`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="rounded-lg border border-edge bg-panel px-3 py-3 text-[13px] leading-relaxed text-dim space-y-2">
        <label className="flex items-center justify-between gap-2 text-sm text-slate-200">
          <span>检查间隔（回合）</span>
          <input type="number" min={1} step={1} value={settings.frequency}
            onChange={e => setSettings({ frequency: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
            className="w-20 bg-void border border-edge rounded px-2 py-1 text-sm text-slate-200 outline-none focus:border-god text-right" />
        </label>
        <p>与全局调度取较长间隔。每{frequency === 1 ? '' : ' ' + frequency + ' 个'}回合在本地检查未处理的正文，涉及开辟、建设或回归时才请求 AI。</p>
        <p>适用于常规和单机 MVU。联机和世界清算暂停自动演化。重算沿用原楼提案，不再请求。关闭后仍能主动命名或规划。</p>
        <p className="text-amber-300">请求会向所选接口发送相关正文或要求、领地资料和角色专长、经历、在场人物与物资摘要，可能产生费用。</p>
      </div>
      {legacyLandPreset(settings) && <p className="text-sm text-amber-300">当前保存的是旧版指令预设。领地演化现使用新版提案规则，点击「恢复默认」即可查看和编辑新版。</p>}

      {/* 预设：导入 / 导出 / 恢复默认 + 条目列表 */}
      <div className="rounded-lg border border-edge bg-panel">
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 border-b border-edge">
          <div className="flex-1 min-w-[108px]">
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
          {entries.length === 0
            ? <div className="px-3 py-8 text-center text-sm text-dim/40 font-mono">无条目，点「导入 JSON」或「恢复默认」</div>
            : entries.map((e) => <EntryRow key={e.identifier} entry={e} />)}
        </div>
        <div className="px-3 py-2 text-[12px] text-dim/50 leading-relaxed border-t border-edge break-all">
          仅支持 JSON 提案。可用占位符为 <code className="text-god/60">{'${story_text} ${territory_snapshot} ${player_snapshot} ${onscreen_npcs} ${player_name}'}</code>
        </div>
      </div>
    </div>
  );
}

/* ── API 设置 ── */
function ApiSection() {
  const shared = useTerritory(s => s.territoryUseSharedApi);
  const setShared = useTerritory(s => s.setTerritoryUseSharedApi);
  const api = useTerritory(s => s.territoryApi);
  const update = useTerritory(s => s.setTerritoryApi);
  const hasRoute = useSettings(s => !!s.apiRoutes?.territory?.length);
  const model = useSettings(s => landApiChain({ territoryApi: api, territoryUseSharedApi: shared }, s)[0]?.modelId);
  return (
    <div className="space-y-4 max-w-xl text-[13px] leading-relaxed text-dim">
      <section className="rounded-lg border border-edge bg-panel p-3 space-y-3">
        <h3 className="text-sm text-slate-200">领地演化、命名和蓝图共用接口</h3>
        <p role="status" className={model ? 'text-god break-all' : 'text-amber-300'}>
          {model ? (hasRoute ? '领地路由' : shared ? '沿用正文' : '独立接口') + ' · ' + model
            : hasRoute ? '所选路由不可用。请启用并补全接口，或移除全部路由后重新选择。'
              : '请配置接口地址、密钥及模型，或选择可用路由。'}
        </p>
        <ApiRoutePicker routeKey="territory" fallbackHint="未选择领地路由，使用下方配置。" />
        <p>选定领地路由后，只按该列表顺序尝试。全部不可用时暂停请求。</p>
        {!hasRoute && <>
          <div role="group" aria-label="领地接口来源" className="grid grid-cols-2 gap-2">
            {[true, false].map(value => <button key={String(value)} type="button" aria-pressed={shared === value}
              onClick={() => setShared(value)}
              className={'rounded-lg border p-2 text-sm ' + (shared === value ? 'bg-god/10 border-god/50 text-god' : 'border-edge text-dim')}>
              {value ? '沿用正文接口' : '单独配置'}
            </button>)}
          </div>
          {!shared && <ApiEndpointEditor api={api} update={update} parameterNote="只用于领地提案，与其他演化互相独立。" />}
        </>}
      </section>
    </div>
  );
}

type TerritoryTab = 'settings' | 'api';

export default function TerritoryManager() {
  const enabled = useTerritory((s) => s.settings.enabled);
  const setSettings = useTerritory((s) => s.setSettings);
  const [tab, setTab] = useState<TerritoryTab>('settings');
  const tabs: { key: TerritoryTab; label: string; icon: string }[] = [
    { key: 'settings', label: '演化设置', icon: '🏯' },
    { key: 'api', label: 'API 设置', icon: '⚡' },
  ];

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="flex items-start justify-between gap-4 border-b border-edge pb-4">
        <div>
          <h2 className="text-base font-bold text-slate-100">领地自动演化</h2>
          <p className="text-[13px] text-dim mt-1 leading-relaxed">独立生成待确认提案。名称、形态和建筑由你决定，生成时不改动 MVU 或扣除物资。</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-sm text-dim font-mono">{enabled ? '已启用' : '已停用'}</span>
          <Toggle label="启用领地自动演化" checked={enabled} onChange={() => setSettings({ enabled: !enabled })} />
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
