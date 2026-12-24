import { useState } from 'react';
import { twConverterSync } from '../i18n/opencc';
import { convert } from '../i18n/translate';
import { resolveApiChain, useSettings } from '../store/settingsStore';
import { promptCatalog, resolvePromptProfile, type PromptProfile } from '../systems/modelPrompts';
import Icon from './SettingsIcon';

const modes = {
  auto: '自动匹配',
  gemini: 'Gemini 版',
  deepseek: 'DeepSeek 版',
  off: '原样发送',
} satisfies Record<PromptProfile, string>;
const tasks = Object.entries(promptCatalog);

function ModelPromptPreview() {
  const language = useSettings(s => s.language);
  const [query, setQuery] = useState('');
  const [task, setTask] = useState('narrative');
  const filter = query.trim().toLowerCase();
  const matches = !filter ? tasks : tasks.filter(([key, { title }]) =>
    key.toLowerCase().includes(filter) || title.toLowerCase().includes(filter) ||
    (language !== 'zh-Hans' && convert(title, language, twConverterSync()).toLowerCase().includes(filter)));
  const selected = matches.find(([key]) => key === task) ?? matches[0];
  return (
    <details>
      <summary>对比两版提示词</summary>
      <div className="pref-model-columns">
        <input type="search" placeholder="筛选功能" aria-label="筛选功能" value={query} onChange={e => setQuery(e.target.value)} />
        <select aria-label="预览功能" value={selected?.[0] ?? ''} onChange={e => setTask(e.target.value)} disabled={!selected}>
          {!selected && <option value="">没有匹配的功能</option>}
          {matches.map(([key, { title }]) => <option key={key} value={key}>{title}</option>)}
        </select>
      </div>
      {selected && <>
        <div className="pref-model-columns" aria-live="polite">
          <article>
            <strong>Gemini 3.8 Flash</strong>
            <code>gemini-3.8-flash</code>
            <div>先提供资料，在末尾明确本次任务和输出要求。</div>
            <p data-no-i18n>{selected[1].gemini}</p>
          </article>
          <article>
            <strong>DeepSeek V4.1 Flash</strong>
            <code>deepseek-flash</code>
            <div>开头固定判定规则和输出格式，后面补充本轮资料。</div>
            <p data-no-i18n>{selected[1].deepseek}</p>
          </article>
        </div>
        <p>这里只展示各功能的模型适配规则。预览不会发送请求，也不会修改已有预设。</p>
      </>}
    </details>
  );
}

export default function ModelPromptSettings() {
  const profile = useSettings(s => s.promptProfile);
  const setProfile = useSettings(s => s.setPromptProfile);
  const modelId = useSettings(s => {
    const first = resolveApiChain('text', s.textUseSharedApi ? s.api : s.textApi)[0];
    return first?.baseUrl && first.apiKey ? first.modelId : '';
  });

  return (
    <section className="pref-card pref-model">
      <h3><Icon name="preset" />模型适配</h3>
      <div className="pref-sizes" role="group" aria-label="模型适配">
        {(Object.keys(modes) as PromptProfile[]).map(mode => (
          <button key={mode} type="button" aria-pressed={profile === mode} onClick={() => setProfile(mode)}>{modes[mode]}</button>
        ))}
      </div>
      <p>{profile === 'auto'
        ? '各功能按实际模型匹配，切换备用接口时重新判断。其他模型沿用原提示词。'
        : profile === 'off' ? '停用模型适配，保留原预设和自定义内容。'
        : '各功能固定使用所选版本的提示词，接口和模型保持不变。'}</p>
      <div className="pref-model-current" role="status">
        {modelId ? <>
          <span>正文首选</span><code data-no-i18n>{modelId}</code>
          <Icon name="arrow" size={15} /><strong>{modes[resolvePromptProfile(profile, modelId)]}</strong>
        </> : <span>尚未配置正文模型</span>}
      </div>
      <ModelPromptPreview />
    </section>
  );
}
