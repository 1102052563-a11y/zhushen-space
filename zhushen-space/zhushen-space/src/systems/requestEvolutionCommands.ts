import type { ApiConfig } from '../store/settingsStore';
import { useSettings } from '../store/settingsStore';
import { apiChatFallback, currentApiSignal } from './apiChat';
import { blockedOutput, isModelServiceError, lengthLimit, serviceErrorReason, variableTiming } from './completionStatus';
import { completeEvolutionCommands, evolutionReply, evolutionSampling, type EvolutionGuard } from './evolutionRequest';
import type { EvolutionContext } from './evolutionSchedule';
import { generationLog, type generationScope } from './generationDiagnostics';
import { emptyVariableResponse, repairEndpoint, repairVariableOutput } from './variableRepair';
import { jsonMode, standardBatch, variableFormat } from './variableBatch';
import { isVariableRefusal, variableRefusalReason } from './mvu/refusal';

export async function requestEvolutionCommands(stage: '主角' | '物品', chain: ApiConfig[], system: string,
  user: string, guard: Pick<EvolutionGuard, 'signal' | 'current'> & { settledPoints?: readonly string[] },
  scope: ReturnType<typeof generationScope>, schedule?: EvolutionContext) {
  const stop = currentApiSignal();
  const current = () => guard.current() && !stop.aborted && !guard.signal?.aborted;
  const player = stage === '主角';
  const json = useSettings.getState().variableJson;
  const extra = evolutionSampling();
  const label = stage + '演化';
  const fields = '档案变更请直接对 character.B1 的字段赋值。身份用 identity.role，外观用 appearance，生图标签用 imageTags。不要把阶位、等级和身份拼在 add 的数字列 2 里。主角没有战斗开关，勿写第 31 列、battleState 或 inCombat。地点只写一次。';
  const contract = json ? variableFormat(stage) + (player ? fields : '') : player
    ? '按原协议逐行输出主角指令。位置赋值格式为 character.B1.location = "正文已确认的具体地点"。赋值写入 <state>，角色函数写入 <upstore>。禁止用冒号摘要和物品清单代替指令。没有变化时交空块。' + fields
    : '只在 <upstore> 内逐行输出合法物品函数，参数使用双引号 JSON。无变化时交空块。';
  let sent = [{ role: 'system', content: system }, { role: 'user', content: user + '\n' + contract }];
  const first = scope.watch(await apiChatFallback(chain, sent, {
    label, promptTask: json ? undefined : player ? 'playerEvolution' : 'itemEvolution',
    requireContent: true, extra, timeoutMs: variableTiming.timeoutMs, firstByteTimeoutMs: variableTiming.firstByteTimeoutMs, signal: guard.signal,
    onPrepared: actual => { sent = [...actual]; }, ...(json ? { extraForApi: jsonMode } : {}),
  }).catch(error => emptyVariableResponse(error, chain)));
  if (!current()) return;
  // 服务故障没有可修正或续写的指令，保留原响应供调用方记录。
  if (isModelServiceError(first.content)) throw Error(serviceErrorReason.variable);
  const parse = (reply: string) => {
    let partial: string | undefined;
    let batch = standardBatch(reply, stage);
    const skipped = new Set<string>();
    // 只移除本楼已发放的同值复述。保留原回包、其他指令及所有冲突值，主角阶段仍无属性点写入权。
    const paid = guard.settledPoints;
    if (player && paid?.length) {
      batch = evolutionReply(batch, stage, false).replace(/<state\s*>([\s\S]*?)<\/state>/gi, (_block, body: string) =>
        '<state>' + body.replace(/^[ \t]*character\.B1\.(?:realAttrPoints|attrPoints)[ \t]*\+=[ \t]*[1-9]\d*[ \t]*$/gm, line => {
          const key = line.replace(/[ \t]/g, '');
          if (!paid.includes(key) || skipped.has(key)) return line;
          skipped.add(key);
          return '';
        }) + '</state>');
    }
    const cleanReply = completeEvolutionCommands(batch, stage, false, scope.repairs,
      note => { partial = note; });
    if (skipped.size) scope.repairs(['世界结算已入账，忽略主角演化重复的属性点指令 ' + [...skipped].join('、')]);
    return { cleanReply, ...(partial ? { partial } : {}) };
  };
  try {
    // 某些接口会把短拒答也标成截断，此时没有可续写的指令前缀。
    if ((blockedOutput(first.finish) || lengthLimit(first.finish)) && isVariableRefusal(first.content))
      throw Error(variableRefusalReason);
    if (blockedOutput(first.finish)) throw Error('模型未返回可执行的正式更新');
    if (lengthLimit(first.finish)) throw Error('接口报告已达到输出上限，未执行可能截断的' + label + '指令');
    return { ...parse(first.content), reply: first.content, corrected: false };
  } catch (error) {
    if (error instanceof Error && /拒答|示例|混用|跨协议|重复字段|字段重复|受保护/.test(error.message)) throw error;
    const endpoint = repairEndpoint(first.api);
    if (!endpoint || !current() || blockedOutput(first.finish) || (!first.content.trim() && !('empty' in first)) ||
      (schedule && !schedule.take(player ? 'player' : 'item', label + '纠错'))) throw error;
    const failed = scope.fail(error);
    const continuation = lengthLimit(first.finish);
    const repair = player && !continuation
      ? contract + '修正时将旧列改为命名字段，保留其他有效指令。禁止凭身份描述推断升级。按报错逐行改写，不可原样重复错误行。'
      : contract;
    const fixed = scope.watch(await repairVariableOutput({
      endpoint, messages: sent, stage: label, previous: first.content, instruction: repair,
      error: error instanceof Error ? error.message : '格式错误', json, continuation,
      maxTokens: typeof extra.max_tokens === 'number' ? extra.max_tokens : undefined, signal: guard.signal,
    }));
    if (!current()) return;
    const parsed = parse(fixed.content);
    if (failed) generationLog.recovered([failed]);
    return { ...parsed, reply: fixed.content, corrected: true };
  }
}
