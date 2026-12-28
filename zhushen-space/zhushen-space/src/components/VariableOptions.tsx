import { useSettings, variableTemperatureOf } from '../store/settingsStore';

export default function VariableOptions({ disabled }: { disabled: boolean }) {
  const temperature = useSettings(s => s.variableTemperature);
  const automatic = useSettings(s => s.variableAutoRepair);
  const json = useSettings(s => s.variableJson);
  const endpoint = useSettings(s => s.variableRepairEndpoint);
  const library = useSettings(s => s.apiLibrary);
  const set = useSettings(s => s.setVariableOptions);
  const usable = library.filter(e => e.enabled && e.apiKey && e.baseUrl && e.modelId);
  const missing = endpoint && !usable.some(e => e.id === endpoint);
  return <fieldset className="pref-card mvc-panel" disabled={disabled}>
    <h3>变量生成与纠错</h3>
    <label className="api-field">变量温度 · {temperature.toFixed(2)}
      <input type="range" min="0" max="2" step="0.05" value={temperature}
        onChange={e => set({ variableTemperature: variableTemperatureOf(e.target.valueAsNumber) })}/>
    </label>
    <p className="text-dim">用于主角、物品、NPC 和宠物演化，也用于 NPC 初始物资及跟随正文接口的独立 MVU。指定的 MVU 接口沿用自己的参数。正文温度和字数保持原设置。</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={json}
      onChange={e => set({ variableJson: e.target.checked })}/>结构化输出 · JSON 模式</label>
    <p className="text-dim">用于主角、物品及正文后单独更新的 MVU。兼容原有指令。接口不支持 JSON 模式时可关闭。</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={automatic}
      onChange={e => set({ variableAutoRepair: e.target.checked })}/>AI 自动纠错与截断续写</label>
    <p className="text-dim">先在本地修复。格式错误、截断或接口正常结束却没有正式内容时，MVU、主角、物品每阶段最多追加一次请求，可能产生费用。常规自动演化计入回合调用上限。超时、拒答和回合冲突不补算。</p>
    {automatic && <label className="api-field">纠错接口
      <select value={endpoint} onChange={e => set({ variableRepairEndpoint: e.target.value })}>
        <option value="">跟随本次变量接口</option>
        {missing && <option value={endpoint}>原接口不可用，暂停纠错</option>}
        {usable.map(e => <option key={e.id} value={e.id}>{e.name} · {e.modelId}</option>)}
      </select>
      <small>纠错时会将本轮正文、相关变量和待修复的返回交给所选接口。</small>
    </label>}
  </fieldset>;
}
