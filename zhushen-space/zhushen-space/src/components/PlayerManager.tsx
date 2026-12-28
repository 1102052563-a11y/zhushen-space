import { useRef, useState } from 'react';
import { usePlayer, extractPlayerPresetFromJson } from '../store/playerStore';
import ApiRoutePicker from './ApiRoutePicker';
import Toggle from './Toggle';
import PresetEntryList from './PresetEntryList';

/* ── 预设设置面板 ── */
function PresetSettings() {
  const toggleEntry = usePlayer((s) => s.togglePresetEntry);
  const updateEntry = usePlayer((s) => s.updatePresetEntry);
  const settings          = usePlayer((s) => s.settings);
  const setSettings       = usePlayer((s) => s.setSettings);
  const setEntries        = usePlayer((s) => s.setPresetEntries);
  const clearPreset       = usePlayer((s) => s.clearPreset);
  const deleteDisabled    = usePlayer((s) => s.deleteDisabledEntries);
  const smartFilter       = usePlayer((s) => s.smartFilterEntries);
  const fileRef           = useRef<HTMLInputElement>(null);
  const [msg, setMsg]     = useState('');
  const [confirmDel, setConfirmDel] = useState(false);

  const disabledCount = (settings.entries ?? []).filter((e) => !e.enabled).length;

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const raw = ev.target?.result as string;
      const result = extractPlayerPresetFromJson(raw);
      if (!result) {
        setMsg('❌ 未识别到有效条目，请确认文件格式');
      } else {
        setEntries(result.entries, result.name, result.version);
        setMsg(
          `✓ 已导入「${result.name}」${result.version ? ` v${result.version}` : ''}，共 ${result.entries.length} 条`
        );
      }
      setTimeout(() => setMsg(''), 5000);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  }

  function handleExport() {
    const entries = settings.entries ?? [];
    const payload = {
      name: settings.presetName || '主角演化预设',
      version: settings.presetVersion,
      entrySharedRules: entries.map((e) => ({
        id:      e.identifier,
        name:    e.name,
        content: e.content,
        enabled: e.enabled,
        role:    e.role,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `${settings.presetName || 'player-preset'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleDeleteDisabled() {
    if (!confirmDel) { setConfirmDel(true); return; }
    const removed = deleteDisabled();
    setConfirmDel(false);
    setMsg(`✓ 已删除 ${removed} 条未开启条目`);
    setTimeout(() => setMsg(''), 4000);
  }

  return (
    <div className="space-y-5">

      {/* 更新频率 */}
      <div className="p-4 bg-panel border border-edge rounded-xl space-y-3">
        <div className="text-sm font-mono text-god/70 uppercase tracking-widest">更新频率</div>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              checked={settings.frequency === 1}
              onChange={() => setSettings({ frequency: 1 })}
              className="accent-god"
            />
            <span className="text-sm text-slate-300">每回合</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="radio"
              checked={settings.frequency > 1}
              onChange={() => setSettings({ frequency: settings.frequency === 1 ? 3 : settings.frequency })}
              className="accent-god"
            />
            <span className="text-sm text-slate-300">每</span>
            <input
              type="number" min={2} max={99}
              value={settings.frequency > 1 ? settings.frequency : 3}
              onChange={(e) => setSettings({ frequency: Math.max(2, parseInt(e.target.value) || 2) })}
              className="w-16 bg-void border border-edge rounded px-2 py-0.5 text-sm font-mono text-slate-200 outline-none focus:border-god text-center"
            />
            <span className="text-sm text-slate-300">回合</span>
          </label>
        </div>
        <div className="text-sm font-mono px-3 py-2 rounded border border-god/30 text-god/80 bg-god/5">
          {settings.frequency === 1
            ? '● 每次 AI 回复完成后处理主角演化'
            : `● 每隔 ${settings.frequency} 回合处理一次主角演化`}
        </div>
      </div>

      {/* 预设文件 */}
      <div className="p-4 bg-panel border border-edge rounded-xl space-y-3">
        <div className="text-sm font-mono text-god/70 uppercase tracking-widest">预设文件</div>

        {settings.presetName ? (
          <div className="flex items-center justify-between p-3 bg-god/5 border border-god/20 rounded-lg">
            <div>
              <div className="text-sm font-semibold text-god">{settings.presetName}</div>
              {settings.presetVersion && (
                <div className="text-[13px] text-dim font-mono">v{settings.presetVersion}</div>
              )}
              <div className="text-[13px] text-dim mt-0.5">
                {(settings.entries ?? []).length} 条 · 已启用{' '}
                {(settings.entries ?? []).filter((e) => e.enabled).length} 条
              </div>
            </div>
            <button
              onClick={clearPreset}
              className="text-sm text-dim hover:text-blood font-mono transition-colors"
            >
              清除
            </button>
          </div>
        ) : (
          <div className="text-sm text-dim font-mono py-3 text-center border border-dashed border-edge rounded-lg">
            未加载预设，导入 JSON 后可逐条启用/禁用规则
          </div>
        )}

        {/* 操作按钮行 */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => fileRef.current?.click()}
            className="px-4 py-2 border border-god/40 text-god text-sm rounded-lg hover:bg-god/10 transition-colors font-mono"
          >
            导入预设 JSON
          </button>
          <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleFile} />

          {(settings.entries ?? []).length > 0 && (
            <button
              onClick={handleExport}
              className="px-4 py-2 border border-sky-600/50 text-sky-400 text-sm rounded-lg hover:bg-sky-900/20 transition-colors font-mono"
            >
              导出预设 JSON
            </button>
          )}

          {settings.entries.length > 0 && (
            <button
              onClick={() => {
                const kept = smartFilter();
                setMsg(`✓ 智能筛选完成：保留 ${kept} 条主角演化相关条目，其余已禁用`);
                setTimeout(() => setMsg(''), 5000);
              }}
              className="px-3 py-2 border border-amber-600/50 text-amber-400 text-sm rounded-lg hover:bg-amber-900/20 transition-colors font-mono"
              title="只保留主角演化所需条目，禁用 NPC、物品等无关内容"
            >
              ⚡ 智能筛选
            </button>
          )}

          {disabledCount > 0 && (
            <button
              onClick={handleDeleteDisabled}
              onBlur={() => setConfirmDel(false)}
              className={`px-4 py-2 text-sm rounded-lg transition-colors font-mono border ${
                confirmDel
                  ? 'border-blood/60 text-blood bg-blood/10'
                  : 'border-edge text-dim hover:border-blood/40 hover:text-blood'
              }`}
            >
              {confirmDel ? `确认删除 ${disabledCount} 条？` : `删除未开启 (${disabledCount})`}
            </button>
          )}

          {msg && (
            <span className={`text-sm font-mono ${msg.startsWith('❌') ? 'text-blood' : 'text-god'}`}>
              {msg}
            </span>
          )}
        </div>
      </div>

      {/* 条目列表 */}
      {(settings.entries ?? []).length > 0 && (
        <PresetEntryList entries={settings.entries} toggleEntry={toggleEntry} updateEntry={updateEntry} filterTitle="只显示已启用条目" />
      )}
    </div>
  );
}

/* ── API 设置 ── */
function PlayerApiSection() {
  return (
    <div className="space-y-6">
      <div className="border-b border-edge pb-3">
        <h2 className="text-base font-bold text-slate-100">主角演化 API</h2>
        <p className="text-sm text-dim mt-0.5">
          用于主角演化阶段的语言模型接口——从下方接口路由勾选（在「综合设置 → API 接口库」新增 / 编辑接口）
        </p>
      </div>

      <ApiRoutePicker routeKey="player" />
    </div>
  );
}

/* ════════════════════════════════════════════
   主组件
════════════════════════════════════════════ */
type PlayerTab = 'settings' | 'api';

export default function PlayerManager() {
  const enabled     = usePlayer((s) => s.settings.enabled);
  const setSettings = usePlayer((s) => s.setSettings);
  const [tab, setTab] = useState<PlayerTab>('settings');

  const tabs: { key: PlayerTab; label: string; icon: string }[] = [
    { key: 'settings', label: '预设设置', icon: '📋' },
    { key: 'api',      label: 'API 设置', icon: '⚡' },
  ];

  return (
    <div className="space-y-4 max-w-2xl">

      {/* 页头 */}
      <div className="flex items-start justify-between gap-4 border-b border-edge pb-4">
        <div>
          <h2 className="text-base font-bold text-slate-100">主角演化</h2>
          <p className="text-sm text-dim mt-0.5">
            AI 正文完成后独立运行，解析并更新主角属性、状态、技能等数据
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-sm text-dim font-mono">
            {enabled ? '已启用' : '已停用'}
          </span>
          <Toggle checked={enabled} onChange={() => setSettings({ enabled: !enabled })} />
        </div>
      </div>

      {/* Tab 导航 */}
      <div className="flex gap-1 p-1 bg-panel rounded-lg border border-edge">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-sm font-mono transition-colors ${
              tab === t.key
                ? 'bg-god/10 text-god border border-god/30'
                : 'text-dim hover:text-slate-200'
            }`}
          >
            <span>{t.icon}</span>
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 内容 */}
      {tab === 'settings' && <PresetSettings />}
      {tab === 'api'      && <PlayerApiSection />}
    </div>
  );
}
