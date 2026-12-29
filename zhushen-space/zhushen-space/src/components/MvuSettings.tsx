import { useMp } from '../store/multiplayerStore';
import { activeApiRoute, useSettings } from '../store/settingsStore';
import { supportsVariableMode } from '../store/variableMode';
import { DEFAULT_MVU_REFINE_PROMPT, mvuRefineOverride } from '../systems/mvu/refinePreset';
import ApiEndpointEditor from './ApiEndpointEditor';
import ApiRoutePicker from './ApiRoutePicker';
import MvuBreakSettings from './MvuBreakSettings';
import MvuContextSettings from './MvuContextSettings';
import VariableOptions from './VariableOptions';
import MvuGuardSettings from './MvuGuardSettings';
import VariableModeSettings, { type VariableModeSettingsProps } from './VariableModeSettings';

function MvuEndpoint() {
  const api = useSettings(s => s.mvuApi);
  const update = useSettings(s => s.setMvuApi);
  return <ApiEndpointEditor api={api} update={update}
    parameterNote="独立更新、重 Roll 和细化使用这里的参数。一起生成时沿用正文预设的采样参数和输出上限。"/>;
}

function MvuRefineSettings({ disabled }: { disabled: boolean }) {
  const prompt = useSettings(s => s.mvuRefinePrompt);
  const update = useSettings(s => s.setMvuRefinePrompt);
  const custom = !!mvuRefineOverride(prompt);
  return <fieldset className="pref-card pref-variable-mode" disabled={disabled}>
    <h3>MVU 细化预设</h3>
    <p>在最新回复的「MVU 结算」中点「细化」，可丰富技能、装备、人物等描述，也可补充未登场的原著人物关系。已有关系会保留。共用 MVU API，变量较多时会分批请求，可能产生额外费用。</p>
    <details>
      <summary>编辑细化提示词 · {custom ? '已自定义' : '内置默认'}</summary>
      <p>修改后自动保存，仅用于细化。只需说明希望补充的细节，系统会保留原文并指定输出格式。留空恢复默认。</p>
      <textarea aria-label="MVU 细化提示词" rows={9} value={prompt} translate="no" data-no-i18n
        onChange={e => update(e.target.value)}
        onBlur={e => { if (!e.target.value.trim()) update(DEFAULT_MVU_REFINE_PROMPT); }}
        className="mt-2 w-full resize-y rounded-lg border border-edge bg-void px-3 py-2 text-base leading-relaxed text-slate-200 focus:border-god/50 sm:text-sm" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>正文和变量结算预设保持不变</span>
        <button type="button" className="rounded border border-edge px-3 py-2 text-god hover:border-god/50"
          disabled={prompt === DEFAULT_MVU_REFINE_PROMPT} onClick={() => update(DEFAULT_MVU_REFINE_PROMPT)}>恢复默认</button>
      </div>
    </details>
  </fieldset>;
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
    <VariableOptions disabled={props.busy || !singlePlayer}/>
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
      <p>两种生成方式都要求 MVU 在首轮写全主角和登场 NPC 的档案，包括主角的天赋详情。若首轮建档不完整，系统会保留正文，可在最新回复下点「重 Roll MVU」重新生成变量。</p>
    </fieldset>
    <MvuRefineSettings disabled={props.busy || !singlePlayer}/>
    <MvuBreakSettings disabled={props.busy || !singlePlayer}/>
  </>;
}
