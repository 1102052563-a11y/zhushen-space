import { useMp } from '../store/multiplayerStore';
import { activeApiRoute, useSettings } from '../store/settingsStore';
import { supportsVariableMode } from '../store/variableMode';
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
    parameterNote="独立更新和重 Roll 使用这里的参数。一起生成时沿用正文预设的采样参数和输出上限。"/>;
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
      <p>「补全档案」无需回退点。一次请求补全主角和 NPC 的文字资料，并为每名可补全的在场 NPC 补足 3 件装备、3 个技能、2 个天赋。未穿戴的装备也计入。已有条目保留，锁定项跳过。返回通过校验后，剩余缺口按职业在本地补齐。</p>
      <p>NPC 的每条装备效果至少 30 字，技能效果至少 40 字，天赋效果至少 30 字。原有短效果可追加独立说明，原文与数值保留。回执会列出字数不足的字段和未补充的旧条目。</p>
      <p>只想给一人追加内容时，展开「补录 NPC 技能与装备」选择在场人物。已达标也可追加，确认后单独请求一次。</p>
    </fieldset>
    <MvuBreakSettings disabled={props.busy || !singlePlayer}/>
  </>;
}
