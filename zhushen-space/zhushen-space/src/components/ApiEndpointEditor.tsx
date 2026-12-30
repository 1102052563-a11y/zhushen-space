import { useEffect, useId, useRef, useState } from 'react';
import { useSettings, type ApiConfig } from '../store/settingsStore';
import { requestModels } from '../systems/requestModels';
import ApiQuickPick from './ApiQuickPick';
import PromptPostProcessingField from './PromptPostProcessingField';

interface ApiEndpointEditorProps {
  api: ApiConfig;
  update: (patch: Partial<ApiConfig>) => void;
  parameterNote: string;
  quickPick?: boolean;
}

export default function ApiEndpointEditor({ api, update, parameterNote, quickPick = true }: ApiEndpointEditorProps) {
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
      {quickPick && library.length > 0 && <ApiQuickPick onPick={update}/>}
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
      <PromptPostProcessingField value={api.promptPostProcessing}
        onChange={promptPostProcessing => update({ promptPostProcessing })} />
      <details>
        <summary>生成参数</summary>
        <p className="api-note">{parameterNote}</p>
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
