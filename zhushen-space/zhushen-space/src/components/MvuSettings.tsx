import { useEffect, useId, useRef, useState } from 'react';
import { useMp } from '../store/multiplayerStore';
import { activeApiRoute, useSettings, type ApiConfig } from '../store/settingsStore';
import { supportsVariableMode } from '../store/variableMode';
import { requestModels } from '../systems/requestModels';
import ApiQuickPick from './ApiQuickPick';
import ApiRoutePicker from './ApiRoutePicker';
import MvuBreakSettings from './MvuBreakSettings';
import MvuContextSettings from './MvuContextSettings';
import MvuGuardSettings from './MvuGuardSettings';
import VariableModeSettings, { type VariableModeSettingsProps } from './VariableModeSettings';

function MvuEndpoint() {
  const api = useSettings(s => s.mvuApi);
  const update = useSettings(s => s.setMvuApi);
  const library = useSettings(s => s.apiLibrary);
  const [models, setModels] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController>();
  const list = useId();
  useEffect(() => {
    setModels([]);
    setError('');
    setLoading(false);
    return () => { active.current?.abort(); active.current = undefined; };
  }, [api.baseUrl, api.apiKey, api.protocol]);

  async function fetchModels() {
    if (!api.baseUrl.trim() || !api.apiKey.trim()) {
      setError('请先填写接口地址和 API Key。');
      return;
    }
    const ctrl = new AbortController();
    active.current = ctrl;
    setLoading(true);
    setError('');
    const timeout = setTimeout(() => ctrl.abort(), 60_000);
    try {
      const res = await requestModels(api, ctrl.signal);
      if (active.current !== ctrl) return;
      if (!res.ok) { setError('获取模型失败（HTTP ' + res.status + '），可手动填写模型 ID。'); return; }
      const json = await res.json();
      if (active.current !== ctrl) return;
      const rows = json.data ?? json.models;
      const ids = Array.isArray(rows) ? rows.map(row => row?.id ?? row?.name)
        .filter((id): id is string => typeof id === 'string' && !!id) : [];
      setModels([...new Set(ids)].sort());
      if (!ids.length) setError('该接口没有返回模型列表，可手动填写模型 ID。');
    } catch {
      if (active.current === ctrl) setError('未能读取模型列表。请检查接口配置，或手动填写模型 ID。');
    } finally {
      clearTimeout(timeout);
      if (active.current === ctrl) { setLoading(false); active.current = undefined; }
    }
  }
  return <div className="api-library">
    <div className="api-editor">
      {library.length > 0 && <ApiQuickPick onPick={cfg => update({
        protocol: 'openai', reasoningEffort: '', omitParams: [], ...cfg,
      })}/>}
      <div className="api-pair">
        <label className="api-field">接口地址<input type="url" placeholder="https://api.openai.com/v1"
          autoComplete="off" value={api.baseUrl} onChange={e => update({ baseUrl: e.target.value.trim() })}/></label>
        <label className="api-field">协议<select value={api.protocol ?? 'openai'}
          onChange={e => update({ protocol: e.target.value as ApiConfig['protocol'] })}>
          <option value="openai">OpenAI 兼容</option>
          <option value="anthropic">Anthropic</option>
          <option value="gemini">Gemini</option>
        </select></label>
      </div>
      <div className="api-pair">
        <label className="api-field">API Key<input type="password" autoComplete="off" value={api.apiKey}
          onChange={e => update({ apiKey: e.target.value.trim() })}/></label>
        <div className="api-field">
          <label htmlFor={list + '-input'}>模型 ID</label>
          <div className="api-inline">
            <input list={list} id={list + '-input'} value={api.modelId} placeholder="输入或选择模型"
              onChange={e => update({ modelId: e.target.value })}/>
            <datalist id={list}>{models.map(id => <option key={id} value={id}/>)}</datalist>
            <button type="button" className="api-button" disabled={loading} onClick={fetchModels}>
              {loading ? '读取中…' : '刷新模型'}
            </button>
          </div>
          {error ? <p className="api-result" data-ok="false" role="alert">{error}</p>
            : !!models.length && <p className="api-note" role="status">已读取 {models.length} 个模型，可清空输入框查看全部。</p>}
        </div>
      </div>
      <details>
        <summary>生成参数</summary>
        <p className="api-note">独立更新和重 Roll 使用这里的参数。一起生成时沿用正文预设的采样参数和输出上限。</p>
        <div className="api-params">
          <label className="api-field">温度<input type="number" min={0} max={2} step={0.05} value={api.temperature}
            onChange={e => update({ temperature: Math.min(2, Math.max(0, Number(e.target.value))) })}/></label>
          <label className="api-field">Top-P<input type="number" min={0} max={1} step={0.05} value={api.topP}
            onChange={e => update({ topP: Math.min(1, Math.max(0, Number(e.target.value))) })}/></label>
          <label className="api-field">Max Tokens<input type="number" min={1} value={api.maxTokens}
            onChange={e => update({ maxTokens: Math.max(1, Math.floor(Number(e.target.value))) })}/></label>
          <label className="api-field">思考强度<select value={api.reasoningEffort ?? ''}
            onChange={e => update({ reasoningEffort: e.target.value as ApiConfig['reasoningEffort'] })}>
            <option value="">不发送（默认）</option><option value="none">关闭</option><option value="low">低</option>
            <option value="medium">中</option><option value="high">高</option><option value="max">最大</option>
          </select></label>
        </div>
        {!!api.omitParams?.length && <p className="api-note">沿用接口库的排除项 {api.omitParams.join('、')}。
          <button type="button" className="api-link" onClick={() => update({ omitParams: [] })}>清空排除项</button>
        </p>}
      </details>
    </div>
  </div>;
}

export default function MvuSettings(props: VariableModeSettingsProps) {
  const singlePlayer = useMp(s => supportsVariableMode(s.status));
  const separate = useSettings(s => s.mvuSeparate);
  const setSeparate = useSettings(s => s.setMvuSeparate);
  const shared = useSettings(s => s.mvuUseSharedApi);
  const setShared = useSettings(s => s.setMvuUseSharedApi);
  const hasLibrary = useSettings(s => s.apiLibrary.length > 0);
  const route = useSettings(s => activeApiRoute(s, s.mvuUseSharedApi ? 'text' : 'mvu')[0]);
  const base = useSettings(s => s.mvuUseSharedApi ? (s.textUseSharedApi ? s.api : s.textApi) : s.mvuApi);
  const first = route ?? base;
  const ready = first.baseUrl.trim() && first.apiKey.trim() && first.modelId.trim();
  return <>
    <VariableModeSettings {...props}/>
    <MvuGuardSettings disabled={props.busy || !singlePlayer}/>
    <MvuContextSettings disabled={props.busy || !singlePlayer} forNewGame={props.forNewGame} />
    <fieldset className="pref-card pref-variable-mode pref-mvu-api" disabled={props.busy || !singlePlayer}>
      <h3>MVU API 接口</h3>
      <p>以下设置对本机所有启用 MVU 的单机存档生效，修改后自动保存。</p>
      <div className="pref-history-controls">
        <div role="group" aria-label="MVU 生成方式">
          <button type="button" aria-pressed={!separate} onClick={() => setSeparate(false)}>正文与变量一起生成</button>
          <button type="button" aria-pressed={separate} onClick={() => setSeparate(true)}>正文后单独更新</button>
        </div>
      </div>
      <p>{separate ? '先用正文接口写剧情，再用下方接口请求一次变量更新。即使跟随正文接口，也会多调用一次。'
        : '每轮用下方接口一次生成正文和变量。指定 MVU 接口后，该接口也会收到正文提示词与对话历史。'}</p>
      <div className="pref-history-controls">
        <div role="group" aria-label="MVU 接口来源">
          <button type="button" aria-pressed={shared} onClick={() => setShared(true)}>跟随正文接口</button>
          <button type="button" aria-pressed={!shared} onClick={() => setShared(false)}>指定 MVU 接口</button>
        </div>
      </div>
      {shared && <p>沿用正文的接口和路由顺序。指定的 MVU 接口与路由会保留，跟随期间不使用。</p>}
      <p role="status">{route ? '优先使用路由中的「' + route.name + '」' : shared ? '使用正文接口' : '使用下方单独配置'}
        {ready ? ' · ' + first.modelId : ' · 请补全接口地址、API Key 和模型 ID'}</p>
      {!shared && <>
        {hasLibrary && <ApiRoutePicker routeKey="mvu" className="mt-3"/>}
        {route ? <p>有可用路由时，按路由顺序调用。移除全部路由后可在此单独配置。</p> : <MvuEndpoint/>}
      </>}
      <p className="pref-mvu-reroll">最新回复的重算快照会随存档保存。读档或重启后，快照与本轮匹配即可「重 Roll MVU」。保留原正文，另请求一次变量更新。本轮之后的手动修改会回退。</p>
      <p>「补全档案」无需回退点。一次请求补全主角和 NPC 的文字资料，并为每名可补全的在场 NPC 补足 3 件装备、3 个技能、2 个天赋。未穿戴的装备也计入。已有条目保留，锁定项跳过。返回通过校验后，剩余缺口按职业在本地补齐。</p>
      <p>NPC 的每条装备效果至少 30 字，技能效果至少 40 字，天赋效果至少 30 字。原有短效果可追加独立说明，原文与数值保留。回执会列出字数不足的字段和未补充的旧条目。</p>
      <p>只想给一人追加内容时，展开「补录 NPC 技能与装备」选择在场人物。已达标也可追加，确认后单独请求一次。</p>
    </fieldset>
    <MvuBreakSettings disabled={props.busy || !singlePlayer}/>
  </>;
}
