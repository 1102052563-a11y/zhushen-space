import { useId } from 'react';
import { readPromptPostProcessing, type PromptPostProcessing } from '../systems/promptPostProcessing';

const modes = {
  auto: ['自动适配（默认）', '按模型和接口协议整理消息。'],
  none: ['原始格式', '不额外合并消息或转换角色，仍保留模型适配和协议要求。'],
  merge: ['合并连续消息', '将相邻的同角色消息合并为一条。'],
  semi: ['半严格', '只在开头保留系统消息。中途的系统消息转为用户消息，再合并相邻的同角色消息。'],
  strict: ['严格', '采用半严格规则，并确保第一条对话消息来自用户。'],
  single: ['单条用户消息', '将系统提示、对话历史和本轮输入合成一条用户消息。'],
} satisfies Record<PromptPostProcessing, [string, string]>;

interface Props {
  value?: PromptPostProcessing;
  onChange: (mode: PromptPostProcessing) => void;
  className?: string;
}

export default function PromptPostProcessingField({ value, onChange, className = 'api-field' }: Props) {
  const id = useId();
  const mode = readPromptPostProcessing(value);
  return <div className={className}>
    <label htmlFor={id}>提示词后处理</label>
    <select id={id} value={mode} aria-describedby={id + '-note'}
      onChange={e => onChange(readPromptPostProcessing(e.currentTarget.value))}>
      {Object.entries(modes).map(([key, [title]]) => <option key={key} value={key}>{title}</option>)}
    </select>
    <p className="api-note" id={id + '-note'}>
      <span>{modes[mode][1]}</span>{' '}<span>前端按功能需要自动决定是否调用工具。</span>
    </p>
  </div>;
}
