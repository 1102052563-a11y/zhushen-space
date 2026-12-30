import { useMemo } from 'react';
import type { ChatMessage } from '../systems/chatMessage';
import { type diagnosisSummary, operationDiff, relatedLine, reviewText } from './mvuDiagnosis';

type Props = {
  result: NonNullable<ChatMessage['mvu']>;
  info: ReturnType<typeof diagnosisSummary>;
  story: string[];
  latest: boolean;
  refused: boolean;
  failed: boolean;
  grouped: boolean;
};

export function Evidence({ message, story }: { message: string; story: string[] }) {
  const quote = relatedLine(message, story);
  return quote ? <div className="mvu-evidence">
    <span>相关正文</span><q data-no-i18n="" translate="no">{quote}</q>
  </div> : null;
}

function ChangeComparison({ result }: Pick<Props, 'result'>) {
  const changes = useMemo(() => operationDiff(result), [result]);
  if (!changes.length) return null;
  return <details className="mvu-change-comparison">
    <summary>对比修复前后的指令 · {changes.length} 条</summary>
    <p>以下按原序号对比。实际入账和扣除请看「结算报告」。</p>
    {changes.slice(0, 12).map(change => <div key={change.ordinal}>
      <strong>第 {change.ordinal} 条</strong>
      <dl className="mvu-review-fields">
        <div><dt>修复前</dt><dd translate="no" data-no-i18n="">{change.before}</dd></div>
        <div><dt>修复后</dt><dd translate="no" data-no-i18n="">{change.after}</dd></div>
      </dl>
    </div>)}
    {changes.length > 12 && <p>这里只列前 12 条，展开「MVU 代码」可查看完整记录。</p>}
  </details>;
}

function heading({ info, result, failed, refused, latest, grouped }: Props) {
  if (failed) return '上次重算未完成，请先核对下方返回结果。';
  if (refused) return '正文未生成有效情节，请先处理本轮正文。';
  if (!latest) return '这是历史回合的结算记录。只有最新回合可以重新处理。';
  if (result.pending && !info.hasCode) return '正文已保留。重新请求变量即可，无需重写剧情。';
  if (grouped) return '先看下方异常。选择「AI 修复此组」只改这一组，或用「定位并修改」自己调整。';
  if (result.pending) return '这批变量尚未写入。先核对下方原因，再选择修复或手动修改。';
  if (info.issues) return '请核对未写入的项目。展开「MVU 代码」可查原回复。';
  if (info.review) return '请对照正文和结算记录。核对提示不会自动改变存档。';
  if (info.gaps) return '档案有空缺，可先看结算报告，再用「细化」预览补充内容。';
  if (info.hasRepair) return info.hasReceipt || info.local ? '本轮已处理。展开「结算报告」查看具体变化。' : '已处理本轮修正，可核对变更记录。';
  if (!info.hasCode) return '没有可查看的变量代码，请检查本轮返回。';
  if (!info.hasReceipt) return '本轮没有单独的结算报告，可展开「MVU 代码」查看返回内容。';
  return '本轮未记录异常，可以继续行动。';
}

export default function MvuDiagnosisPanel(props: Props) {
  const { result, info, story, latest, refused, failed } = props;
  const warning = !!(info.issues || info.review || failed || refused || info.gaps || !info.hasCode);
  const state = failed ? '重算失败' : info.issues || refused ? '需要处理'
    : warning ? '待核对' : info.automatic || info.local ? '已自动修复'
    : info.hasRepair ? '已修复' : info.hasReceipt ? '正常' : '无结算报告';
  return <section className="mvu-diagnosis" aria-label="本轮诊断" data-attention={warning || undefined}>
    <div className="mvu-diagnosis-title">
      <span aria-hidden="true">{warning ? '!' : '✓'}</span>
      <h3>本轮诊断</h3>
      <strong>{state}</strong>
      <span>{result.separate ? '独立请求' : '随正文生成'}</span>
    </div>
    <p>{heading(props)}</p>
    <div className="mvu-diagnosis-counts">
      <span data-warn={!!info.issues || undefined}>异常 <b>{info.issues}</b></span>
      <span data-warn={!!info.review || undefined}>待核对 <b>{info.review}</b></span>
      <span>本地修正 <b>{info.local}</b></span>
      {info.gaps > 0 && <span>档案空缺 <b>{info.gaps}</b></span>}
      {info.automatic && <span>AI {result.correction?.kind}已采纳</span>}
    </div>
    {!!info.review && <div className="mvu-checks">
      {info.checks.slice(0, 8).map((message, index) => {
        const topic = /^(任务核对|背包核对) · /.exec(message)?.[1];
        return <article key={index}>
          <h4>{topic || '核对提示'} · {index + 1}</h4>
          <p>{topic ? reviewText(message) : message}</p>
          <Evidence message={message} story={story} />
        </article>;
      })}
      {info.review > 8 && <p>这里列出前 8 条，另有 {info.review - 8} 项提示。</p>}
      {!info.issues && latest && !refused && <p>先查「结算报告」和对应面板。确认有误后，可重算本轮变量或粘贴核对过的代码。</p>}
    </div>}
    <ChangeComparison result={result} />
    {latest && !refused && <details className="mvu-methods">
      <summary>如何选择修复方式？</summary>
      <dl>
        <dt>只修一组</dt><dd>针对有报错的指令使用「AI 修复此组」。要重新生成这组内容，可选分组重算。</dd>
        <dt>自行修正</dt><dd>点「定位并修改」，按提示修改后校验。手动编辑不调用模型。</dd>
        <dt>重新结算</dt><dd>「重 Roll MVU」保留正文，重新生成本轮整份变量。重算与 AI 修复会请求模型，可能产生费用。</dd>
      </dl>
      <p>重放会从本轮行动前开始，之后的手动调整可能回退。重要进度请先另存。</p>
    </details>}
  </section>;
}
