import type { ApiConfig } from '../store/settingsStore';
import { talentSupplement } from './playerTalentReview';
import { useSettings } from '../store/settingsStore';
import { apiChatFallback, currentApiSignal } from './apiChat';
import { blockedOutput, isModelServiceError, lengthLimit, serviceErrorReason, variableTiming } from './completionStatus';
import { completeEvolutionCommands, evolutionReply, evolutionSampling, type EvolutionGuard } from './evolutionRequest';
import type { EvolutionContext } from './evolutionSchedule';
import { generationLog, generationScope } from './generationDiagnostics';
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
  const fields = '档案变更请直接对 character.B1 的字段赋值。身份用 identity.role，外观用 appearance，生图标签用 imageTags。不要把阶位、等级和身份拼在 add 的数字列 2 里。主角没有战斗开关，勿写第 31 列、battleState 或 inCombat。地点只写一次。主角天赋的首次登记和已确认的同名成长分别用 addTalent，首个参数为 "B1"，第二个参数为含 name、level、rarity、source、effect 的对象。只使用技能或天赋不算升级。';
  const contract = json ? variableFormat(stage) + (player ? fields : '') : player
    ? '按原协议逐行输出主角指令。位置赋值格式为 character.B1.location = "正文已确认的具体地点"。赋值写入 <state>，角色函数写入 <upstore>。禁止用冒号摘要和物品清单代替指令。没有变化时交空块。' + fields
    : '只在 <upstore> 内逐行输出合法物品函数，参数使用双引号 JSON。逐件检查新到手的实物、已有库存数量增减、消耗和转交。确认全部已入账或没有变化时才交空块。';
  let sent = [{ role: 'system', content: system }, { role: 'user', content: user + '\n' + contract }];
  const first = scope.watch(await apiChatFallback(chain, sent, {
    label, promptTask: json ? undefined : player ? 'playerEvolution' : 'itemEvolution',
    reviewTask: player ? 'playerEvolution' : 'itemEvolution',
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

/** 首答已经通过校验。补漏只接受点名的天赋，不能让补漏失败撤销首答或重放其它变化。 */
export async function requestTalentSupplement(chain: ApiConfig[], system: string, user: string, names: string[],
  signal?: AbortSignal) {
  const json = useSettings.getState().variableJson;
  const scope = generationScope('主角天赋补漏');
  const format = json ? variableFormat('主角') : '只在一个 <upstore> 块内逐行写函数，参数用双引号 JSON。';
  const review = '本次只复核主角天赋 ' + JSON.stringify(names) +
    '。仅对正文已确认的觉醒、进阶或开局选定天赋的缺项提交同名 addTalent("B1", {...})。' +
    '保留原有效果和加成，分别写清 level、rarity、effect 和 source。无依据时交空结果。不得提交其它变化。';
  try {
    const reply = scope.watch(await apiChatFallback(chain, [
      { role: 'system', content: system }, { role: 'user', content: user + '\n' + format + '\n' + review },
    ], { label: '主角天赋补漏', reviewTask: 'talentRepair', singleAttempt: true, requireContent: true, extra: evolutionSampling(), signal,
      firstByteTimeoutMs: variableTiming.firstByteTimeoutMs, timeoutMs: variableTiming.timeoutMs, ...(json ? { extraForApi: jsonMode } : {}) }));
    if (signal?.aborted) return;
    if (blockedOutput(reply.finish) || lengthLimit(reply.finish)) throw Error('未收到完整的天赋补漏结果');
    const valid = completeEvolutionCommands(standardBatch(reply.content, '主角'), '主角天赋补漏', false, scope.repairs);
    return talentSupplement(valid, names);
  } catch (error) {
    if (!signal?.aborted) scope.fail(error);
  }
}
