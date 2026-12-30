import { mvuGuardOptions } from './guardMode';
import { paymentDirection, paymentPurpose } from './tradePayment';
import { currencyOf } from './tradeEvidence';
import { publicMvuPath } from './publicPaths';
import { useSettings, type ApiConfig } from '../../store/settingsStore';
import { blockedOutput, isModelServiceError, lengthLimit } from '../completionStatus';
import { correctionTrace, noteMvuFailure, reportMvuSettlement } from './settlementDiagnostics';
import { displayNarrative } from '../narrativeOutput';
import { repairEndpoint, repairVariableOutput } from '../variableRepair';
import { variableFormat } from '../variableBatch';
import { captureContext, projectMvuContext } from './context';
import { readMvuEnvelope } from './envelope';
import { changedOutcome, retrySelection } from './moduleRetry';
import { prepareMvuSettlement, type MvuSource } from './narrative';
import { mvuCode, stripMvuUpdates } from './protocol';
import { repairDiagnosis } from './repairDiagnosis';
import { responseEndpoint } from './request';
import { isMvuStoryRefusal } from './refusal';

type Row = Record<string, unknown>;
function object(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
}

// 仅限把缺少商品的购买改为实际支付的服务。普通服务事件仍由交易模块校验。
function paidService(event: Row, story: string, local: string) {
  const purpose = paymentPurpose(String(event.类型), typeof event.用途 === 'string' ? event.用途 : undefined);
  const currency = currencyOf(String(event.货币), local);
  const unit = currency === '当地货币' ? local : currency === '灵魂钱币' ? '(?:灵魂钱币|魂币)' : currency;
  if (!purpose || !paymentPurpose(purpose) || !unit || !/^[1-9]\d{0,15}$/.test(String(event.金额))) return false;
  const fee = purpose.endsWith('费') ? purpose : purpose + '费?';
  const money = '(?<![\\d.])' + event.金额 + '(?:枚|点|个)?' +
    (currency === '当地货币' ? unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : unit);
  const receipt = new RegExp(money + fee + '|' + fee + '[:为]?' + money);
  return story.normalize('NFKC').replace(/[ \t]/g, '').split(/(?<=[。!?;,\n])/).some(line =>
    !/[?]|未|没|不|拒绝|取消|若|如果|预计|打算|计划|准备|报价|询价|请付|请支付|应付|要付|待付|需支付|已结算|面板/.test(line) &&
    /已付|支付|付清|付了|付出|交了|缴纳|扣除/.test(line) && receipt.test(line));
}

// 手动重算由用户确认。自动纠错还须保留已知款项、交接对象和已有库存增减，不能靠改价凑平余额。
function sameLedger(previous: string, separate: boolean, rows: unknown[], story: string, local: string) {
  const raw = readMvuEnvelope(previous, separate ? 'separate' : 'joint').patch;
  if (!Array.isArray(raw) || raw.length !== rows.length) return false;
  return raw.every((old, i) => {
    const next = object(rows[i]);
    const path = publicMvuPath(String(old?.path ?? ''));
    if (/^\/(?:主角\/(?:乐园币|灵魂钱币|世界之源|主神奖励点)|世界\/(?:当地|本地)货币名?)$|\/数量$/.test(path))
      return next.op === old.op && String(next.value) === String(old.value);
    if (/^\/(?:物品|装备)\/[^/]+$/.test(path)) {
      const a = object(old.value), b = object(next.value);
      return old.op === next.op && (a.名称 === undefined || a.名称 === b.名称) &&
        (a.数量 === undefined || String(a.数量) === String(b.数量));
    }
    if (path !== '/交易事件/-') return true;
    const a = object(old.value), b = object(next.value);
    if (old.op !== next.op || typeof a.类型 !== 'string' || typeof b.类型 !== 'string') return false;
    if (a.类型 !== b.类型 && !(a.类型 === '购买' && paymentDirection(b.类型) === '服务支出' && !a.收到 &&
      a.金额 !== undefined && a.货币 !== undefined && paidService(b, story, local))) return false;
    for (const key of ['金额', '货币', '对方', '用途']) {
      if (a[key] !== undefined && String(a[key]) !== String(b[key])) return false;
    }
    for (const key of ['交出', '收到']) {
      const lines = a[key], fixed = b[key];
      if (!Array.isArray(lines) || lines.length === 0) continue;
      if (!Array.isArray(fixed) || lines.length !== fixed.length || lines.some((line, j) =>
        ['编号', '数量'].some(field => object(line)[field] !== undefined &&
          String(object(line)[field]) !== String(object(fixed[j])[field])))) return false;
    }
    return true;
  });
}

// 纠错是正式发表前的纯预检。实际写入仍由原事务执行一次；手动重算、补档、回放不走这里。
export async function repairMvuTurn(text: string, source: MvuSource, input: string, grants: readonly string[],
  storyApi: ApiConfig | undefined, signal: AbortSignal, current: () => boolean, phase: (text: string) => void) {
  const original = { text, source };
  if (mvuGuardOptions().native || isModelServiceError(source.update ?? text)) return original;
  const separate = source.update !== undefined;
  const api = separate ? responseEndpoint.get(source) : storyApi;
  const endpoint = api && repairEndpoint(api);
  const code = source.update ?? mvuCode(text);
  const story = displayNarrative(stripMvuUpdates(text), t => t);
  const limit = lengthLimit(source.finish);
  const active = () => current() && !signal.aborted;
  if (!active() || !endpoint || !source.prompt || source.reroll || blockedOutput(source.finish) ||
      (source.pending && !limit) || isMvuStoryRefusal(story) || (code && isMvuStoryRefusal(code)) ||
      (limit && !code.trim())) return original;
  let started = false, traceId: number | undefined;
  let failure = '未取得完整有效的接口回复';
  let kind: '续写' | '纠错' = '纠错';
  try {
    if (limit) {
      // 结束标记与肉眼可见的末尾形状都不能决定 JSON 数组的边界。绝不重写已经收到的前缀。
      try {
        readMvuEnvelope(separate ? code : text, separate ? 'separate' : 'joint');
        return original;
      } catch (e) {
        if (!(e instanceof Error) || /多个更新块|重复字段|操作示例|无法将正文|拒答/.test(e.message)) return original;
      }
    }
    const policy = mvuGuardOptions();
    const first = prepareMvuSettlement(text, source, input, grants, policy);
    const issues = first.issues ?? [];
    const reason = first.plan.pending ?? issues[0]?.reason;
    // 首建资料必须来自本轮原始回复，不能由自动纠错再请求一次生成。
    if (reason?.includes('私密档案首建') || issues.some(e => e.reason.includes('私密档案首建'))) return original;
    if (reason?.includes('行动核对未通过') || issues.some(e => e.reason.includes('行动核对未通过'))) return original;
    if (reason?.includes('交易核对失败') || issues.some(e => e.reason.includes('交易核对失败'))) return original;
    if (!reason || !first.before || issues.some(e => /MVU-(120|130|610)/.test(e.code) ||
      /生成期间|请求期间|只读|已锁定|锁定字段|未获授权|无法将正文|只给出了操作示例|多个更新块|重复字段|拒答/.test(e.reason))) return original;
    const index = issues.findIndex(item => item.indices?.length);
    const retry = !limit && index >= 0 ? retrySelection({ code, separate, issues }, index) : undefined;
    // 已解析的操作只能按原组、原序号修正。无法确定影响范围的业务错误留给人工核对。
    if (!limit && !retry && issues.some(e => e.code !== 'MVU-100')) return original;
    const continuation = limit;
    if (continuation) kind = '续写';
    const json = useSettings.getState().variableJson && separate && !retry;
    // 已经发生结构错误或截断时使用原回合的完整模板，避免再次遗漏关键字段。
    const view = projectMvuContext(first.before, input, story, '独立更新', source.context, { json, restoreRules: true });
    const rows = [
      { role: 'system', content: [source.world, view.prompt].filter(Boolean).join('\n') },
      { role: 'user', content: JSON.stringify({ 玩家行动: input, 本轮正文: story,
        本地诊断: retry && repairDiagnosis(view.data, code, retry.target.indices, retry.paths) }) },
    ];
    const messages = retry ? retry.constrain(rows) : rows;
    if (!active()) return original;
    phase(continuation ? '正在续写截断的 MVU 更新…' : '正在核对 MVU 指令…');
    reportMvuSettlement(source, first);
    started = true;
    const fixed = await repairVariableOutput({
      endpoint, messages, stage: 'MVU', previous: retry ? '仅处理以上指定组，其他指令保持原样。' : code,
      error: retry ? issues[index].reason : reason, continuation, json, signal, foreground: true,
      instruction: json ? variableFormat('MVU') : '只交一个完整的 <UpdateVariable><Analysis>本轮事实</Analysis><JSONPatch>操作数组</JSONPatch></UpdateVariable>。已有的金额、币种、编号和数量须逐项核对。缺少商品的购买仅在正文明确为服务时改为服务支出，写明用途。证据不足不要猜测。',
    });
    traceId = fixed.traceId;
    if (!active()) return original;
    failure = '更新块格式或操作未通过校验';
    const combined = retry?.combine(fixed.content, first.before.data, policy);
    const replacement = combined?.code ?? fixed.content;
    const envelope = readMvuEnvelope(replacement, separate ? 'separate' : 'joint');
    if (!Array.isArray(envelope.patch) || !envelope.patch.length || (!separate && mvuCode(replacement.trim()) !== replacement.trim()))
      throw Error('纠错内容缺少有效的更新块');
    if (combined && !sameLedger(code, separate, envelope.patch, story, String(object(first.before.data.世界).当地货币名 ?? ''))) {
      failure = '款项、商品或库存变化与原操作不符';
      throw Error(failure);
    }
    const next = { ...source, pending: undefined, ...(separate ? { update: replacement } : {}),
      ...(!continuation ? { correctedView: view.data } : {}) };
    // 联合楼的纠错请求实际读过正文。只有它生成的操作可使用正文唤醒的条目，截断续写不放宽原前缀。
    if (!separate && !continuation) next.context = {
      ...(source.context ?? captureContext(first.before.data)),
      storyIndices: combined?.selection.indices ?? envelope.patch.map((_, i) => i),
    };
    const candidate = separate ? text : stripMvuUpdates(text) + '\n' + replacement;
    failure = '修复后仍有校验错误或影响了其他组';
    const checked = prepareMvuSettlement(candidate, next, input, grants, policy);
    if (checked.plan.pending || (combined ? changedOutcome(combined.selection, checked.issues) : checked.issues?.length))
      throw Error('纠错未通过完整预检，保留原结果');
    // 预检通过后仍可能遇到写入冲突。只有正文事务成功提交后才确认原请求已恢复。
    if (traceId) correctionTrace.set(next, traceId);
    next.correction = { original: code, kind, accepted: true, reason };
    return { text: candidate, source: next };
  } catch (error) {
    // 不保存服务端异常、密钥或请求体。纠错失败后按原始代码执行原有的局部隔离或人工核对。
    if (!started || !active()) return original;
    if (error instanceof Error && error.message.includes('超出所选范围'))
      failure = '操作数量、顺序、路径或对象超出原组';
    const reason = '自动' + kind + '未通过，已保留原返回。' + failure + '。';
    noteMvuFailure(traceId, reason);
    source.correction = { original: '', kind, accepted: false, reason };
    return original;
  }
}
