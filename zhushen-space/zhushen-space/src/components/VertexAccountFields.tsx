import { useEffect, useRef, useState } from 'react';
import type { ApiConfig } from '../store/settingsStore';
import { apiChatFallback } from '../systems/apiChat';
import { deleteVertexAccount, importVertexAccount, vertexAccountInfo } from '../systems/vertexAuth';
import { parseVertexBase, vertexBaseUrl } from '../systems/vertexUrl';

interface EditorProps {
  api: ApiConfig;
  update: (patch: Partial<ApiConfig>) => void;
}

/** 直连只接受本机凭据引用，切换协议时不能沿用其他提供商的 Key 或网关地址。 */
export function ApiProtocolSelect({ api, update, detailed }: EditorProps & { detailed?: boolean }) {
  return <select value={api.protocol ?? 'openai'} onChange={e => {
    const protocol = e.target.value as ApiConfig['protocol'];
    if (api.protocol !== 'vertex' && protocol !== 'vertex') return update({ protocol });
    update({
      protocol, apiKey: '', baseUrl: '',
      modelId: /^gemini-/i.test(api.modelId) ? api.modelId : '',
    });
  }}>
    <option value="openai">{detailed ? 'OpenAI 兼容（中转 / 聚合站默认）' : 'OpenAI 兼容'}</option>
    <option value="anthropic">{detailed ? 'Anthropic 原生（api.anthropic.com 直连）' : 'Anthropic'}</option>
    <option value="gemini">{detailed ? 'Google Gemini 原生（generativelanguage.googleapis.com 直连）' : 'Gemini'}</option>
    <option value="vertex">Vertex AI 直连（服务账号 JSON）</option>
  </select>;
}

function VertexTest({ api, ready }: { api: ApiConfig; ready: boolean }) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string }>();
  const active = useRef<AbortController>();
  useEffect(() => {
    setResult(undefined);
    setTesting(false);
    return () => active.current?.abort();
  }, [api.apiKey, api.baseUrl, api.modelId]);

  async function test() {
    const ctrl = new AbortController();
    active.current = ctrl;
    setTesting(true);
    setResult(undefined);
    try {
      await apiChatFallback([api], [{ role: 'user', content: '请只回复两个字：在的' }], {
        label: 'Vertex AI 连接测试', timeoutMs: 60_000, signal: ctrl.signal, extra: { max_tokens: 256 },
      });
      if (!ctrl.signal.aborted) setResult({ ok: true, msg: '连接成功' });
    } catch (error) {
      if (!ctrl.signal.aborted) setResult({ ok: false, msg: '测试失败 · ' + (error instanceof Error ? error.message.slice(0, 180) : '请检查直连配置') });
    } finally {
      if (!ctrl.signal.aborted) setTesting(false);
    }
  }

  return <div className="api-stack">
    <div className="api-actions">
      <button type="button" className="api-button api-primary" disabled={testing || !ready} onClick={test}>
        {testing ? '测试中…' : '测试连接'}
      </button>
      <span className="api-note">会向 Google 发送一条短消息，可能产生费用。</span>
    </div>
    {result && <p role="status" className="api-result" data-ok={result.ok}>{result.msg}</p>}
  </div>;
}

export default function VertexAccountFields({ api, update }: EditorProps) {
  const { projectId, location } = parseVertexBase(api.baseUrl);
  const [account, setAccount] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const current = useRef<AbortController>();
  useEffect(() => {
    const ctrl = new AbortController();
    current.current = ctrl;
    setAccount(undefined);
    setConfirm(false);
    setError('');
    setBusy(false);
    vertexAccountInfo(api.apiKey).then(info => {
      if (!ctrl.signal.aborted) setAccount(info ? info.email.slice(0, 2) + '***@***.gserviceaccount.com' : '');
    }).catch(() => {
      if (!ctrl.signal.aborted) {
        setAccount('');
        setError('无法读取本机凭据，请检查本地存储权限。');
      }
    });
    return () => ctrl.abort();
  }, [api.apiKey]);

  async function changeAccount(file?: File) {
    const signal = current.current?.signal;
    setError('');
    setBusy(true);
    setConfirm(false);
    try {
      if (!file) {
        await deleteVertexAccount(api.apiKey);
        if (!signal?.aborted) update({ apiKey: '' });
        return;
      }
      if (file.size > 64 * 1024) throw Error('文件超过 64 KB，请选择服务账号 JSON 文件。');
      const json = await file.text().catch(() => { throw Error('读取文件失败，请重新选择。'); });
      if (signal?.aborted) return;
      const imported = await importVertexAccount(json);
      // 导入期间可能已切换协议、账号或关闭编辑器，避免写入其他接口或留下无主凭据。
      if (signal?.aborted) return await deleteVertexAccount(imported.ref);
      update({ apiKey: imported.ref, baseUrl: vertexBaseUrl(imported.projectId, location || 'global') });
    } catch (error) {
      if (!signal?.aborted) setError(error instanceof Error ? error.message : '操作失败，请重试。');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  return <>
    <div className="api-field">
      <div className="api-actions">
        <span>服务账号</span>
        <label className="api-button">
          {busy ? '处理中…' : account ? '更换 JSON' : '导入服务账号 JSON'}
          <input type="file" className="sr-only" accept=".json,application/json" disabled={busy}
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) void changeAccount(file);
            }}/>
        </label>
        {account && <span className="api-result" role="status">已导入 · {account}</span>}
        {api.apiKey && !confirm && <button type="button" className="api-link" disabled={busy}
          onClick={() => setConfirm(true)}>移除凭据</button>}
      </div>
      {confirm && <div className="api-actions">
        <span className="api-result" data-ok="false" role="alert">移除本机凭据后，所有共用它的接口都需重新导入。</span>
        <button type="button" className="api-button" onClick={() => setConfirm(false)}>取消</button>
        <button type="button" className="api-button" onClick={() => void changeAccount()}>确认移除</button>
      </div>}
      {error ? <p role="alert" className="api-result" data-ok="false">{error}</p>
        : api.apiKey && account === '' && <p role="alert" className="api-result" data-ok="false">本机找不到凭据，请重新导入服务账号 JSON。</p>}
      <p className="api-note">私钥仅保存在本机，令牌按需自动续期。请使用专用低权限账号，仅在可信设备和脚本环境中导入。</p>
    </div>
    <div className="api-pair">
      <label className="api-field">项目 ID<input value={projectId} disabled={busy} placeholder="导入后自动填写，可修改"
        autoCapitalize="none" spellCheck={false} onChange={e => update({ baseUrl: vertexBaseUrl(e.target.value.trim(), location) })}/></label>
      <label className="api-field">区域<input value={location} disabled={busy} placeholder="global 或 us-central1"
        autoCapitalize="none" spellCheck={false} onChange={e => update({ baseUrl: vertexBaseUrl(projectId, e.target.value.trim()) })}/></label>
    </div>
    <label className="api-field">模型 ID<input value={api.modelId} placeholder="填写可用的 Gemini 模型 ID，如 gemini-2.5-flash"
      autoCapitalize="none" spellCheck={false} onChange={e => update({ modelId: e.target.value.trim() })}/></label>
    <VertexTest api={api} ready={!busy && !!account && !!projectId && !!location && !!api.modelId.trim()}/>
  </>;
}
