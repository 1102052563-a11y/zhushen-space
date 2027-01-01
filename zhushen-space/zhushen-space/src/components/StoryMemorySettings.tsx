import { useId, useState } from 'react';
import { useSettings } from '../store/settingsStore';
import { resolveIndexApi } from '../systems/storyMemory/indexApi';
import { storyLimits, type StoryConfig } from '../systems/storyMemory/types';
import ApiQuickPick from './ApiQuickPick';
import VertexAccountFields, { ApiProtocolSelect } from './VertexAccountFields';
import PromptPostProcessingField from './PromptPostProcessingField';
import ApiRoutePicker from './ApiRoutePicker';
import Icon from './SettingsIcon';
import './StoryMemory.css';

const modes = {
  auto: ['智能按需', '优先本地匹配。已配置索引 AI 时，遇到指代不明等情况才请求一次。'],
  local: ['仅本地', '使用本地匹配，索引不调用 AI。总结仍按上方设置运行。'],
  always: ['完整 AI', '有候选资料且已配置索引 AI 时，每回合请求一次。未配置时立即本地匹配，失败时也转本地。'],
  off: ['关闭', '不追加索引资料。自动总结与索引分开控制。'],
} as const;

type NumericOption = keyof typeof storyLimits;

function Amount({ field, label, unit }: { field: NumericOption; label: string; unit: string }) {
  const value = useSettings(s => s.storyConfig[field]);
  const set = useSettings(s => s.setStoryConfig);
  const [min, max] = storyLimits[field];
  const [draft, setDraft] = useState<string>();
  const id = useId();
  const step = field === 'budget' ? 500 : field === 'largeLength' ? 100 : field === 'smallLength' ? 10 : 1;
  function commit(n: number) {
    if (Number.isFinite(n)) set({ [field]: Math.min(max, Math.max(min, Math.round(n))) });
    setDraft(undefined);
  }
  return <div className="sm-amount">
    <label htmlFor={id}>{label} <small>{unit}</small></label>
    <div>
      <button type="button" aria-label={'减少' + label} disabled={value <= min} onClick={() => commit(value - step)}>−</button>
      <input id={id} type="number" inputMode="numeric" min={min} max={max} title={min + '–' + max + ' ' + unit} value={draft ?? value}
        onChange={e => setDraft(e.currentTarget.value)}
        onBlur={e => commit(e.currentTarget.valueAsNumber)}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>
      <button type="button" aria-label={'增加' + label} disabled={value >= max} onClick={() => commit(value + step)}>+</button>
    </div>
  </div>;
}

function Models() {
  const cfg = useSettings(s => s.storyConfig);
  const set = useSettings(s => s.setStoryConfig);
  const shared = useSettings(s => s.nmUseSharedApi);
  const setShared = useSettings(s => s.setNmUseSharedApi);
  const api = useSettings(s => s.nmApi);
  const setApi = useSettings(s => s.setNmApi);
  const textApi = useSettings(s => s.textUseSharedApi ? s.api : s.textApi);
  const models = useSettings(s => s.textUseSharedApi ? s.availableModels : s.textAvailableModels);
  const library = useSettings(s => s.apiLibrary);
  const nmModels = useSettings(s => s.nmAvailableModels);
  const loading = useSettings(s => s.nmModelsLoading);
  const error = useSettings(s => s.nmModelsError);
  const fetchModels = useSettings(s => s.fetchNmModels);
  const route = useSettings(s => s.apiRoutes?.nm);
  const indexModel = useSettings(s => resolveIndexApi(s)?.modelId);
  const first = route?.map(id => library.find(x => x.id === id)).find(x => x?.enabled && x.apiKey && x.baseUrl);
  const textRoute = useSettings(s => s.apiRoutes?.text);
  const textFirst = shared && textRoute?.map(id => library.find(x => x.id === id)).find(x => x?.enabled && x.apiKey && x.baseUrl);
  const base = first || textFirst || (shared ? textApi : api);
  const options = [...new Set([base.modelId, ...nmModels, ...models, ...library.map(x => x.modelId)].filter(Boolean))];
  const list = useId();
  return <section className="sm-card">
    <h3><Icon name="api"/>模型配置</h3>
    <p>{indexModel ? '索引 AI 可用模型 · ' + indexModel : '未配置可用的索引 AI，回合前直接本地匹配。'}</p>
    <p>总结模型留空时使用{first ? '剧情记忆路由' : textFirst ? '正文路由' : shared ? '正文接口' : '独立接口'}的默认模型{base.modelId && ' · ' + base.modelId}。</p>
    <div className="sm-grid">
      <label className="sm-field">索引模型<input list={list} value={cfg.indexModel}
        placeholder={shared && !route?.length ? '留空使用本地匹配' : '跟随默认'} onChange={e => set({ indexModel: e.target.value })}/></label>
      <label className="sm-field">总结模型<input list={list} value={cfg.summaryModel}
        placeholder="跟随默认" onChange={e => set({ summaryModel: e.target.value })}/></label>
    </div>
    <p>{!cfg.summaryModel.trim() && shared && !route?.length
      ? '小总结可随杂项演化一起生成。指定总结模型、独立接口或路由后会单独请求。'
      : '已指定总结模型、独立接口或路由，小总结会单独请求。'}</p>
    <datalist id={list}>{options.map(model => <option key={model} value={model}/>)}</datalist>
    <details className="sm-more">
      <summary>接口与路由</summary>
      <div className="sm-stack">
        <p>索引只用剧情记忆路由中的首个可用接口。已选路由均不可用时直接本地匹配。独立总结可依次尝试多个接口。</p>
        {library.length > 0 && <ApiRoutePicker routeKey="nm" fallbackHint="未指定剧情记忆路由，使用下方接口设置。"/>}
        <p>未指定剧情记忆路由时，共用正文接口需填写索引模型才会请求 AI。关闭共用时，索引使用下方独立接口。</p>
        <label className="sm-toggle"><span>共用正文接口</span>
          <input type="checkbox" role="switch" checked={shared} onChange={e => setShared(e.target.checked)}/>
        </label>
        {!shared && <>
          {library.length > 0 && <ApiQuickPick onPick={setApi}/>}
          {api.protocol !== 'vertex' && <>
          <label className="sm-field">接口地址<input type="url" autoComplete="off" value={api.baseUrl}
            onChange={e => setApi({ baseUrl: e.target.value })}/></label>
          <label className="sm-field">密钥<input type="password" autoComplete="off" value={api.apiKey}
            onChange={e => setApi({ apiKey: e.target.value })}/></label>
          </>}
          <div className="sm-grid">
            {api.protocol !== 'vertex' && <label className="sm-field">默认模型<input list={list} value={api.modelId}
              onChange={e => setApi({ modelId: e.target.value })}/></label>}
            <label className="sm-field">协议<ApiProtocolSelect api={api} update={setApi}/></label>
          </div>
          {api.protocol === 'vertex' && <div className="api-library"><div className="api-editor">
            <VertexAccountFields api={api} update={setApi}/>
          </div></div>}
          <PromptPostProcessingField className="sm-field" value={api.promptPostProcessing}
            onChange={promptPostProcessing => setApi({ promptPostProcessing })} />
        </>}
        {!first && base.protocol !== 'vertex' && (shared || api.protocol !== 'vertex') && <><button type="button" className="sm-btn" disabled={loading} onClick={fetchModels}>
          {loading ? '正在读取模型…' : '读取可用模型'}
        </button>
        {error && <p role="alert">{error}</p>}</>}
      </div>
    </details>
  </section>;
}

export function ThreadSettings({ expanded = false }: { expanded?: boolean }) {
  const cfg = useSettings(s => s.storyConfig);
  const set = useSettings(s => s.setStoryConfig);
  const strip = useSettings(s => s.storyStrip);
  const setStrip = useSettings(s => s.setStoryStrip);
  return <details className="sm-card sm-more sm-thread-options" open={expanded || undefined}>
    <summary><Icon name="general" size={17}/>伏笔设置</summary>
    <div className="sm-stack">
      <label className="sm-toggle">
        <span>小总结自动跟踪伏笔<small>提取新线索，并根据剧情更新状态。关闭后保留已有记录。</small></span>
        <input type="checkbox" role="switch" aria-label="小总结自动跟踪伏笔" checked={cfg.trackThreads}
          onChange={e => set({ trackThreads: e.target.checked })}/>
      </label>
      <label className="sm-toggle">
        <span>正文下方显示伏笔<small>在楼层信息条展示当前世界的未了线索，最多 6 条。</small></span>
        <input type="checkbox" role="switch" aria-label="正文下方显示伏笔" checked={strip.on && strip.thread}
          onChange={e => setStrip(e.target.checked ? { on: true, thread: true } : { thread: false })}/>
      </label>
      <label className="sm-toggle">
        <span>提醒 AI 跟进久未推进的线索<small>适用于手动添加、参谋写入和旧档中的线索。小总结里的伏笔随相关记忆调用。</small></span>
        <input type="checkbox" role="switch" aria-label="提醒 AI 跟进久未推进的线索" checked={cfg.remindThreads}
          onChange={e => set({ remindThreads: e.target.checked })}/>
      </label>
      {cfg.remindThreads && <div className="sm-grid">
        <Amount field="reminderAge" label="无进展满" unit="回合"/>
        <Amount field="reminderLimit" label="每回合最多提醒" unit="条"/>
      </div>}
    </div>
  </details>;
}

export default function StoryMemorySettings() {
  const lazyHint = useId();
  const cfg = useSettings(s => s.storyConfig);
  const set = useSettings(s => s.setStoryConfig);
  return <div className="sm-theme sm-settings sm-stack">
    <section className="sm-card">
      <div className="sm-row">
        <h3><Icon name="book"/>剧情总结</h3>
        <label className="sm-toggle"><span>自动总结</span>
          <input type="checkbox" role="switch" checked={cfg.autoSummary}
            onChange={e => set({ autoSummary: e.target.checked })}/>
        </label>
      </div>
      <p>{cfg.autoSummary
        ? '每 ' + cfg.smallEvery + ' 个已结算回合生成小总结，每 ' + cfg.largeEvery + ' 条小总结归入一条大总结。'
        : '自动总结已暂停。可在剧情档案中手动总结最近 ' + cfg.smallEvery + ' 个回合。'}</p>
      <div className="sm-grid">
        <Amount field="smallEvery" label="小总结周期" unit="回合"/>
        <Amount field="largeEvery" label="大总结周期" unit="条"/>
        <Amount field="smallLength" label="小总结目标" unit="字"/>
        <Amount field="largeLength" label="大总结目标" unit="字"/>
      </div>
    </section>
    <ThreadSettings/>
    <section className="sm-card">
      <h3><Icon name="search"/>回合前索引</h3>
      <div className="sm-modes" role="group" aria-label="索引模式">
        {(Object.keys(modes) as StoryConfig['mode'][]).map(mode =>
          <button type="button" key={mode} aria-pressed={cfg.mode === mode} onClick={() => set({ mode })}>{modes[mode][0]}</button>)}
      </div>
      <p role="status">{modes[cfg.mode][1]}</p>
      <div className="sm-rule"/>
      <label className="sm-toggle"><span>长档连续性</span>
        <input type="checkbox" role="switch" checked={cfg.continuity !== false}
          onChange={e => set({ continuity: e.target.checked })}/>
      </label>
      <p>按人物、地点、物品和事件核对旧事，优先保留当前关系、未了线索和本场战况。在剧情档案展开总结可标记核心记忆，随存档保留，相关时优先取用。沿用下方预算，不另发请求。关闭后沿用原索引。</p>
      {cfg.continuity !== false && cfg.mode !== 'off' && <>
        <label className="sm-toggle"><span>纯回忆降低推理强度</span>
          <input type="checkbox" role="switch" checked={cfg.lightRecall !== false}
            onChange={e => set({ lightRecall: e.target.checked })}/>
        </label>
        <p>仅限已验证的 Gemini 4 Hydrogen 兼容接口。明确只回忆旧事时请求低推理强度，保留完整资料和正文上限。接口手动设置优先，战斗、结算与变量更新沿用原设置。</p>
      </>}
      <h4>每回合追加上限</h4>
      <p>0 表示关闭该类。允许少选或不选，主角基础状态不占名额。</p>
      <div className="sm-grid">
        <Amount field="maxLarge" label="大总结" unit="条"/>
        <Amount field="maxSmall" label="小总结" unit="条"/>
        <Amount field="maxNpcs" label="人物" unit="人"/>
        <Amount field="maxItems" label="物品" unit="件"/>
        <Amount field="maxPlayer" label="主角资料" unit="条"/>
      </div>
    </section>
    <section className="sm-card">
      <label className="sm-toggle sm-row"><span>系统提示词按需加载</span>
        <input type="checkbox" role="switch" aria-describedby={lazyHint} checked={cfg.lazySystemPrompt !== false}
          onChange={e => set({ lazySystemPrompt: e.target.checked })}/>
      </label>
      <p id={lazyHint}>独立更新变量时，纯回忆和安静日常按需加载内置规则，无关物品只列索引。保留剧情记忆、人物资料和伏笔。原始模式和前期完整回合也生效，不改变独立变量更新。关闭后恢复原有提示词。</p>
    </section>
    <Models/>
    <details className="sm-card sm-more">
      <summary>高级设置</summary>
      <div className="sm-stack">
        <div className="sm-grid">
          <Amount field="budget" label="资料总预算" unit="字符"/>
          <Amount field="indexWait" label="索引最多等待" unit="秒"/>
          <Amount field="requestTimeout" label="接口空闲超时" unit="秒"/>
          <Amount field="summaryFirstByteTimeout" label="总结首包等待" unit="秒"/>
        </div>
        <p>剧情索引超过等待时间会自动改用本地匹配，直接继续生成正文。此限制不影响剧情总结。空闲超时按连续未收到新数据的时间计算。</p>
        <label className="sm-field">索引附加提示词<textarea rows={3} value={cfg.indexPrompt}
          placeholder="例如，优先选择与当前约定相关的资料" onChange={e => set({ indexPrompt: e.target.value })}/></label>
        <label className="sm-field">总结附加提示词<textarea rows={3} value={cfg.summaryPrompt}
          placeholder="例如，保留人物间的称呼变化" onChange={e => set({ summaryPrompt: e.target.value })}/></label>
      </div>
    </details>
  </div>;
}
