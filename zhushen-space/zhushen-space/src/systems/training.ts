import {
  archiveField, canUsePrivateArchive, checkedArchiveValue, isArchiveUnknown, mergePrivateArchive, readPrivateArchive,
} from './privateArchive';
import { TRAINING_FIELDS_RULE, trainingAppellation, trainingFieldKind, trainingNumber } from './trainingFields';
import { isLockedKey, lkNpcField } from '../store/lockStore';
import { generationScope } from './generationDiagnostics';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { useTraining } from '../store/trainingStore';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { useBioCycle } from '../store/bioCycleStore';
import { useMisc } from '../store/miscStore';
import { useJoy } from '../store/joyStore';
import { apiChatFallback } from './apiChat';
import { serializeNpcSnapshot } from './npcEvolutionHelpers';
import { clampDispositionDelta, DISP_AXES, type DispAxis } from './dispositionGuard';
import { worldDayIndex, cycleStateOf, pregnancyStateOf, dailyMood } from './bioCycle';
import { loadJoyPlays, buildPlayGuideBlock } from './joyPlays';
import { buildJoyWbInjection } from './joyWorldBook';
import { getPrompt } from '../store/promptOverrideStore';
import { TRAINING_CHAT_RULE, NSFW_WRITING_RULE } from '../promptRules';

const DISP_MAP: Record<string, DispAxis> = { 信任: 'trust', 尊重: 'respect', 情欲: 'lust', 沉沦: 'corruption' };

export interface TrainPatch {
  extra: Record<string, string>;  // 兼容旧调教协议，暂存字段和运算符，不直接写 NPC 附加信息
  disp: Partial<Record<DispAxis, number>>;
  pregHint: boolean;                             // AI 提示可能受孕
}

export interface TrainReply { dialogue: string; scene: string; patch: TrainPatch }

/* ── 解析回复 → 对白/交互/调教块 ── */
export function parseTrainingReply(raw: string): TrainReply {
  const text = String(raw ?? '');
  const dM = text.match(/<对白>([\s\S]*?)<\/对白>/);
  const sM = text.match(/<交互>([\s\S]*?)<\/交互>/);
  const tM = text.match(/<调教>([\s\S]*?)<\/调教>/);
  const scene = sM ? sM[1].trim() : '';
  let dialogue: string;
  if (dM) dialogue = dM[1].trim();
  else dialogue = text.replace(/<交互>[\s\S]*?<\/交互>/g, '').replace(/<调教>[\s\S]*?<\/调教>/g, '').replace(/<\/?对白>/g, '').trim();
  return { dialogue, scene, patch: parseTrainingBlock(tM ? tM[1] : '') };
}

/* <调教> 块 → 结构化 patch（纯函数·可单测）。识别 键=值 / 键+=N / 键-=N；未知键忽略。 */
export function parseTrainingBlock(block: string): TrainPatch {
  const patch: TrainPatch = { extra: {}, disp: {}, pregHint: false };
  for (const raw of String(block ?? '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([^=＝+\-＋－]+?)\s*([+\-＋－]?[=＝])\s*(.+)$/.exec(line);
    if (!m) continue;
    const key = m[1].trim();
    const op = m[2].replace('＋', '+').replace('－', '-').replace('＝', '=');
    const valRaw = m[3].trim();
    if (key === '受孕提示') { if (/^(真|是|yes|true|1)$/i.test(valRaw)) patch.pregHint = true; continue; }
    const dispM = /^disp\.(信任|尊重|情欲|沉沦)$/.exec(key);
    if (dispM) {
      const axis = DISP_MAP[dispM[1]];
      const value = trainingNumber(valRaw);
      if (value !== undefined) patch.disp[axis] = (patch.disp[axis] ?? 0) + (op === '-=' ? -Math.abs(value) : value);
      continue;
    }
    const field = archiveField(key);
    if (!field) continue;
    const kind = trainingFieldKind(field);
    if (kind === 'meter' || kind === 'progress' || kind === 'count') patch.extra[key] = op + valRaw;
    else if (op === '=' || (op === '+=' && (kind === 'append' || kind === 'log'))) patch.extra[key] = valRaw;
  }
  return patch;
}

function proposedValue(key: string, old: string | number | undefined, raw: string) {
  const [, op = '=', body] = /^(?:(\+=|-=|=))?([\s\S]*)$/.exec(raw.trim())!;
  const value = body.trim();
  if (isArchiveUnknown(value) || /^(无变化|未变化|不变|同前|保持原样)[。.]?$/.test(value)) return;
  const kind = trainingFieldKind(key);
  if (kind === 'meter' || kind === 'progress' || kind === 'count') {
    // 旧档既有明确的 0，也有未记录、带单位或无法量化的文字。没有可靠基数时不靠增量猜测。
    const base = old == null || old === '无' ? 0 : trainingNumber(old);
    if (base === undefined && (op !== '=' || (kind !== 'meter' && !isArchiveUnknown(old)))) return;
    const unit = kind === 'count' ? /^[+]?\d+[次人]?$/ : /^[+-]?\d+(?:\.\d+)?[%％]?$/;
    if (!unit.test(value)) return;
    const amount = trainingNumber(value);
    if (amount === undefined || (op !== '=' && amount < 0)) return;
    const result = op === '=' ? amount : (base ?? 0) + (op === '+=' ? amount : -amount);
    const next = kind === 'count' ? result : Math.min(100, Math.max(0, Math.round(result)));
    if (kind !== 'meter' && (op === '-=' || next < (base ?? 0))) return;
    if (next === base && (op !== '=' || (old != null && old !== '无'))) return;
    return next;
  }
  if (op === '-=') return;
  const previous = isArchiveUnknown(old) ? '' : String(old).trim();
  const recorded = previous && !/^(无|暂无|没有|尚未|尚未发生|未发生|未经历|保留|否)[。.]?$/.test(previous);
  if (kind === 'first' && key !== '处女' && recorded) return;
  if (kind === 'append' && recorded) {
    if (previous.includes(value)) return;
    return value.includes(previous) ? value : previous + '；' + value;
  }
  return value;
}

// 对话留在会话里。模型漏报时只记录真实发生的互动和已经通过校验的字段，不猜测数值或经历。
function turnRecord(previous: unknown, summary: string | undefined, changed: string[]) {
  const index = (String(previous ?? '').match(/^【调教 \d+】/gm)?.length ?? 0) + 1;
  const fallback = changed.length ? '本轮更新了' + changed.join('、') + '。' : '完成一次交流，未报告其他变化。';
  const text = summary?.replace(/^【调教 \d+】\s*/, '');
  const detail = !isArchiveUnknown(text) && text !== '本次互动的简短事实摘要' ? text : fallback;
  return '【调教 ' + index + '】' + detail;
}

// 每个字段独立走角色档案的已有校验，最后一次提交。某条无效不影响同一轮的有效变化。
export function applyTrainPatch(npcId: string, patch: TrainPatch, narrative: string, turnStart?: NpcRecord): string[] {
  const store = useNpc.getState();
  const npc = store.npcs[npcId];
  if (!npc || !canUsePrivateArchive(npc) || isLockedKey(lkNpcField(npcId, 'privateArchive'))) return [];
  const current = readPrivateArchive(npc);
  const before = turnStart && turnStart !== npc ? readPrivateArchive(turnStart) : current;
  const changes: Record<string, string | number> = {};
  const notes: string[] = [];
  const fields = new Map<string, string>();
  // 同一轮新旧名称并存时以正式字段为准，同一增量不能应用两次。
  for (const [raw, value] of Object.entries(patch.extra)) {
    const key = archiveField(raw);
    if (key && (raw === key || !fields.has(key))) fields.set(key, value);
  }

  function accept(key: string, value: string | number, silent = false) {
    try {
      // 旧状态附注也要验原文，防止标准化为“是/否”后丢失附注中的非法字符。
      if (key === '处女') checkedArchiveValue('贞操状态', value);
      const next = mergePrivateArchive(npc, { [key]: value })[key];
      if (next === undefined || String(next) === String(current[key])) return;
      if (key === '处女' && next === '是' && /已破|已失|非处|失贞|开苞|落红|不再是处/.test(String(current[key]))) return;
      changes[key] = next;
      notes.push(typeof next === 'number' ? key + ' ' + (current[key] ?? '未记录') + '→' + next : key + '已更新');
    } catch {
      if (!silent) notes.push(key + '未通过档案校验，已保留原值');
    }
  }
  for (const [key, raw] of fields) {
    if (key === '私密记录') continue;
    // 等待回复期间若该项已经被改过，增量仍按最新值算，绝对赋值不能覆盖新值。
    if (before[key] !== current[key] && !/^[+-]=/.test(raw) && trainingFieldKind(key) !== 'append') {
      notes.push(key + '已另行更新，保留最新值');
      continue;
    }
    const value = proposedValue(key, current[key], raw);
    if (value !== undefined) accept(key, value);
  }

  const log = fields.get('私密记录');
  if (turnStart) {
    const changed = Object.keys(changes);
    if (log) accept('私密记录', turnRecord(current.私密记录, log, changed), true);
    if (!changes.私密记录) accept('私密记录', turnRecord(current.私密记录, undefined, changed));
  } else if (log) {
    accept('私密记录', log);
  }

  if (Object.keys(changes).length) {
    const update: Partial<NpcRecord> = { privateArchive: { ...current, ...changes } };
    // 老协议允许在二元状态后附带说明。仅为已通过校验的旧列保留原文，正式字段仍为“是/否”。
    if (changes.处女 && patch.extra.贞操状态 && fields.get('处女') === patch.extra.贞操状态 && !patch.extra.处女) {
      update.extra = { ...npc.extra, 贞操状态: patch.extra.贞操状态 };
    }
    store.upsertNpc(npcId, update);
  }

  const dispPatch: Record<string, number> = {};
  const name = String(npc.name || npcId).split('|')[0].trim();
  for (const axis of DISP_AXES) {
    const delta = patch.disp[axis];
    if (!delta) continue;
    const capped = clampDispositionDelta(axis, delta, name, narrative);
    if (capped) dispPatch[axis + 'Delta'] = capped;
  }
  if (Object.keys(dispPatch).length) {
    store.applyDisposition(npcId, dispPatch);
    notes.push('态度四轴微调');
  }
  return notes;
}

/* ── 生理周期底色（单人·不要求在场·调教场景一般独处） ── */
function bioLine(npcId: string): string {
  try {
    const S = useBioCycle.getState();
    if (!S.enabled) return '';
    const prof = S.chars[npcId];
    if (!prof?.on) return '';
    const day = worldDayIndex(useMisc.getState().worldTime);
    if (day == null) return '';
    const preg = pregnancyStateOf(prof, day);
    if (preg) {
      if (preg.postpartumDay != null) return `【身体状态】产后第 ${preg.postpartumDay} 天·恢复期——需静养体谅`;
      const stage = preg.trimester === 1 ? '孕早期' : preg.trimester === 2 ? '孕中期' : '孕晚期';
      return `【身体状态】孕 ${preg.weeks} 周·${stage}（距预产约 ${Math.max(0, preg.dueInDays)} 天）`;
    }
    const c = cycleStateOf(prof, day);
    const mood = dailyMood(npcId, day, c.phase);
    const head = c.phase === '经期' ? `经期第 ${c.dayOfPeriod} 天` : c.phase;
    return `【身体状态】${head}·今日基调「${mood.base}${mood.extra ? '·' + mood.extra : ''}」${c.fertile ? '·当前处于易孕期' : ''}`;
  } catch { return ''; }
}

/* ── system 拼装 ── */
export async function buildTrainingSystem(npc: NpcRecord, appellation: string, selectedPlays: string[], userText: string): Promise<string> {
  const rule = getPrompt('TRAINING_CHAT_RULE', TRAINING_CHAT_RULE);
  const address = trainingAppellation(npc, appellation);
  const parts = [
    getPrompt('NSFW_WRITING_RULE', NSFW_WRITING_RULE),
    rule,
    // 自定义预设也须能识别新字段。保留自定义文本，在末尾补上变量协议。
    ...(!rule.includes(TRAINING_FIELDS_RULE) ? [TRAINING_FIELDS_RULE] : []),
    ...(!canUsePrivateArchive(npc) ? [] : ['【本人私密档案】' + JSON.stringify(Object.fromEntries(Object.entries(readPrivateArchive(npc)).filter(([, v]) => !isArchiveUnknown(v))))]),
    `【你要扮演的 NPC 档案（含私密累积档·据此保持一致、只增不重置）】\n${serializeNpcSnapshot(npc)}`,
  ];
  const bl = bioLine(npc.id);
  if (bl) parts.push(bl);
  if (address) parts.push(`【她对主角(主人)的当前称呼】${address}`);
  // 已选玩法按选注入（每轮现场展开 {{random}} 宏）
  if (selectedPlays.length) {
    try { const lib = await loadJoyPlays(); const blk = buildPlayGuideBlock(selectedPlays, lib); if (blk) parts.push(blk); } catch { /* 玩法库缺失不阻断 */ }
  }
  // BDSM/姿势世界书关键词命中（复用欢愉宫世界书）
  try {
    const wb = buildJoyWbInjection(useJoy.getState().worldBooks, userText);
    if (wb) parts.push(wb);
  } catch { /* 无世界书跳过 */ }
  return parts.join('\n\n');
}

/* ── 主流程：发一条 → 落库 → 记对话 ── */
export async function runTrainingTurn(npcId: string, userText: string): Promise<{ ok: boolean; error?: string; notes?: string[] }> {
  const npc = useNpc.getState().npcs[npcId];
  if (!npc) return { ok: false, error: '角色不存在' };
  if (!userText.trim()) return { ok: false, error: '请输入调教内容' };
  const T = useTraining.getState();
  const sess = T.sessions[npcId] ?? { msgs: [], selectedPlays: [], appellation: '' };
  T.appendMsg(npcId, { role: 'user', text: userText });
  // 清空对话、移出名册或读档后，上一段会话的迟到回复不能再结算。
  const pending = useTraining.getState().sessions[npcId].msgs;
  const isCurrent = () => {
    const live = useNpc.getState().npcs[npcId];
    return !!live && live.mvuUid === npc.mvuUid && useTraining.getState().sessions[npcId]?.msgs === pending;
  };
  const locked = () => isLockedKey(lkNpcField(npcId, 'privateArchive'));
  const wasLocked = locked();

  const ss = useSettings.getState();
  const legacy = ss.textUseSharedApi ? ss.api : ss.textApi;
  const chain = resolveApiChain('training', legacy);   // featureKey 'training'·未配则回退正文 API
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
    T.appendMsg(npcId, { role: 'npc', text: '（调教系统的 AI 接口还没配置…到 设置→综合设置 配好正文接口即可）' });
    return { ok: false, error: '未配置 AI 接口' };
  }
  const system = await buildTrainingSystem(npc, sess.appellation, sess.selectedPlays, userText);
  if (!isCurrent()) return { ok: false, error: '会话已切换' };
  const history = sess.msgs.slice(-12).map((m) => ({ role: m.role === 'user' ? 'user' as const : 'assistant' as const, content: m.role === 'npc' ? [m.text, m.scene].filter(Boolean).join('\n') : m.text }));
  const messages = [{ role: 'system' as const, content: system }, ...history, { role: 'user' as const, content: userText }];

  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, messages, {
      promptTask: 'training', label: '调教', timeoutMs: 120000, requireContent: true,
    }));
    if (!isCurrent()) return { ok: false, error: '会话已切换' };
    if (!content?.trim()) throw Error('调教回复为空');
    if (content.includes('<调教>') && !content.includes('</调教>')) throw Error('调教变量未完整返回');
    const reply = parseTrainingReply(content);
    if (!reply.dialogue && !reply.scene && !Object.keys(reply.patch.extra).length &&
      !Object.keys(reply.patch.disp).length && !reply.patch.pregHint) throw Error('调教回复为空');
    const current = useNpc.getState().npcs[npcId];
    const blocked = wasLocked || locked() ? '私密档案已锁定，本轮未写入'
      : !canUsePrivateArchive(current) ? '当前角色不适用私密档案' : '';
    const notes = blocked ? [blocked] : applyTrainPatch(npcId, reply.patch, `${userText}\n${reply.dialogue}\n${reply.scene}`, npc);
    if (!blocked && reply.patch.pregHint) T.setPregConfirm(npcId, true);
    T.appendMsg(npcId, { role: 'npc', text: reply.dialogue || '（她沉默着）', scene: reply.scene, notes });
    return { ok: true, notes };
  } catch (e: any) {
    responseCheck.fail(e);
    if (!isCurrent()) return { ok: false, error: '会话已切换' };
    T.appendMsg(npcId, { role: 'npc', text: `（接口异常：${e?.message ?? '请求失败'}）` });
    return { ok: false, error: e?.message ?? '请求失败' };
  }
}
