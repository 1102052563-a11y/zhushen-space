import type { OpenAIImgConfig } from '../store/imageGenStore';
import { advancedGptImage, GOOGLE_MODELS, googleRatios, googleSizes, nativeGoogle, OPENAI_MODELS } from '../systems/imageModels';

const input = 'block mt-1 w-full min-w-0 bg-void border border-edge rounded-md px-2 py-2 text-[13px] font-mono text-slate-200 outline-none focus:border-god';
type ModelOptions = readonly (readonly [string, string])[];

export function ImageModelPicker({ value, choices, onChange }: {
  value: string; choices: ModelOptions; onChange: (model: string) => void;
}) {
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-1.5">
      {choices.map(([id, label]) => <button type="button" key={id} title={id} onClick={() => onChange(id)}
        aria-pressed={value === id}
        className={'border rounded-md px-2 py-1.5 text-[12px] ' + (value === id ? 'border-god/60 bg-god/10 text-god' : 'border-edge text-slate-300 hover:border-god/50')}>
        {label}
      </button>)}
    </div>
    <label className="block text-xs text-dim">模型 ID · 支持手动填写
      <input value={value} onChange={e => onChange(e.target.value)} spellCheck={false} className={input} />
    </label>
  </div>;
}

export type ImageApiService = 'openai' | 'gemini' | 'custom' | 'chatimg';

export default function ImageModelFields({ service, cfg, set }: {
  service: ImageApiService; cfg: OpenAIImgConfig; set: (patch: Partial<OpenAIImgConfig>) => void;
}) {
  const google = service === 'gemini' && nativeGoogle(cfg);
  const chat = service === 'chatimg';
  const choices = (chat || service === 'gemini') ? GOOGLE_MODELS : OPENAI_MODELS;
  const modern = !google && !chat && advancedGptImage(cfg.model);
  const sizes = googleSizes(cfg.model);
  const canRef = google || (service === 'openai' && /^gpt-image-/i.test(cfg.model.trim()));
  function pick(model: string) {
    const change: Partial<OpenAIImgConfig> = { model };
    if (!advancedGptImage(model) && ['xhigh', 'max'].includes(cfg.quality)) change.quality = 'high';
    if (service === 'gemini' && nativeGoogle({ ...cfg, model })) {
      if (!googleSizes(model).includes(cfg.resolution || '')) change.resolution = '1K';
      if (cfg.size.includes(':') && !googleRatios(model).includes(cfg.size)) change.size = '1:1';
    }
    set(change);
  }
  return <div className="space-y-3">
    {service === 'gemini' && <label className="block text-xs text-dim">请求协议
      <select className={input} value={cfg.protocol || 'auto'} onChange={e => set({ protocol: e.target.value as OpenAIImgConfig['protocol'] })}>
        <option value="auto">自动识别 · 当前使用{google ? ' Gemini 原生' : ' Images 兼容'}</option>
        <option value="google">Gemini 原生 · generateContent</option>
        <option value="images">Images 兼容 · images/generations</option>
      </select>
      <span className="block mt-1 leading-5">{google ? '使用 Google 原生地址或兼容网关，支持带参考图。' : '第三方地址默认沿用 Images 接口。若网关提供 Gemini 原生接口，请切换协议。'}</span>
    </label>}
    <ImageModelPicker value={cfg.model} choices={choices} onChange={pick} />
    {/^(gpt-image-1|imagen-3)/i.test(cfg.model) && <p className="text-xs text-amber-300">当前为旧版模型。若接口已停用，请从上方选择可用模型。</p>}
    {google ? <div className="grid grid-cols-2 gap-2">
      <label className="text-xs text-dim">画面比例
        <select className={input} value={cfg.size} onChange={e => set({ size: e.target.value })}>
          {!['auto', ...googleRatios(cfg.model)].includes(cfg.size) && <option value={cfg.size}>{cfg.size} · 取比例</option>}
          <option value="auto">自动</option>
          {googleRatios(cfg.model).map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <label className="text-xs text-dim">分辨率
        <select className={input} disabled={!sizes.length} value={sizes.includes(cfg.resolution || '') ? cfg.resolution : sizes[0] || '1K'} onChange={e => set({ resolution: e.target.value })}>
          {(sizes.length ? sizes : ['1K']).map(size => <option key={size}>{size}</option>)}
        </select>
      </label>
    </div> : !chat && <div className={'grid gap-2 grid-cols-2 ' + (modern ? 'sm:grid-cols-3' : '')}>
      <label className="text-xs text-dim">尺寸
        <input className={input} value={service === 'gemini' && /^\d+:\d+$/.test(cfg.size) ? '1024x1024' : cfg.size} placeholder="1024x1024" onChange={e => set({ size: e.target.value })} />
      </label>
      <label className="text-xs text-dim">渲染质量
        {modern ? <select className={input} value={cfg.quality} onChange={e => set({ quality: e.target.value })}>
          {['auto','low','medium','high','xhigh','max'].map(q => <option key={q}>{q}</option>)}
        </select> : <input className={input} value={cfg.quality} onChange={e => set({ quality: e.target.value })} />}
      </label>
      {modern && <label className="text-xs text-dim">构图复杂度
        <select className={input} value={cfg.complexity || ''} onChange={e => set({ complexity: e.target.value as OpenAIImgConfig['complexity'] })}>
          <option value="">模型默认</option>
          {['low','medium','high'].map(q => <option key={q}>{q}</option>)}
        </select>
      </label>}
    </div>}
    {canRef && <label className="flex items-start gap-2 text-xs leading-5 text-slate-300">
      <input type="checkbox" checked={!!cfg.sendRefs} onChange={e => set({ sendRefs: e.target.checked })} className="mt-1 accent-teal-400" />
      <span>允许发送参考图。肖像、试衣和漫画可把相关立绘或服装图发给此接口和配置的代理。{google ? '' : '有图时将调用 images/edits。'}可能增加费用。</span>
    </label>}
  </div>;
}
