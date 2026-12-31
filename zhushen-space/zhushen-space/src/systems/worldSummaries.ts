import { generationScope } from './generationDiagnostics';
import { historyText } from './settlementHistory';
import { WORLD_SUMMARY_PROMPT } from '../promptRules';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { stripStateBlocks, lenientJsonParse } from './stateParser';
import { realmFromLevel } from './derivedStats';
import { useWorldRecord, formatWorldviewForInjection, normWorldName, type WorldSummary } from '../store/worldRecordStore';
import { useChaosWorld } from '../store/chaosWorldStore';
import { getPrompt } from '../store/promptOverrideStore';
import type { ChatMessage } from './chatMessage';
import type { WorldRecord } from '../store/worldRecordStore';
import type { Departure } from './worldEntry';
import type { WorldRequest } from './worldRequests';
import { evolutionReply } from './evolutionRequest';

/** 只取目标这一次旅行。旧进度按同名入场的倒序匹配，缺失的早期楼层不能用下一趟经历填补。 */
export function worldNarrative(rows: ChatMessage[], rec: WorldRecord, records: WorldRecord[]) {
  const markers: { index: number; name: string }[] = [];
  rows.forEach((row, index) => {
    if (row.role !== 'user') return;
    const m = /^\s*【进入世界[:：]\s*([^\]】]+)[\]】]/.exec(row.raw || row.content || '');
    if (m) markers.push({ index, name: normWorldName(m[1]) });
  });
  const name = normWorldName(rec.name);
  let start = rec.entryMessageId == null ? -1 : markers.find(m => rows[m.index].id === rec.entryMessageId && m.name === name)?.index ?? -1;
  if (start === -1 && rec.entryMessageId == null) {
    const visits = records.filter(r => r.status !== 'draft' && normWorldName(r.name) === name);
    const from = visits.findIndex(r => r.id === rec.id);
    if (from >= 0) start = markers.filter(m => m.name === name).at(from - visits.length)?.index ?? -1;
    if (start < 0 && !markers.length && visits.length <= 1 && rec.status === 'active') start = 0;
  }
  const departure = rec.departureMessageId == null ? -1 :
    rows.findIndex(row => row.id === rec.departureMessageId && row.role === 'assistant' && row.content.includes('<世界结算>'));
  // MVU 按正文入场时没有【进入世界】消息。只在能定位本次结算时使用前一个结算楼作为下界。
  if (start < 0 && departure >= 0 && rec.entryMessageId == null) {
    start = departure;
    while (start > 0 && !rows[start - 1].content.includes('<世界结算>')) start--;
  }
  if (start < 0) return '';
  const next = markers.find(m => m.index > start)?.index ?? rows.length;
  const end = departure >= start ? Math.min(departure + 1, next) : next;
  const lines: string[] = [];
  let size = 0;
  for (let i = end - 1; i >= start && size < 16000; i--) {
    const text = (rows[i].role === 'user' ? '▶ ' : '') + stripStateBlocks(historyText(rows[i]) || '');
    lines.push(text);
    size += text.length + 2;
  }
  return lines.reverse().join('\n\n').trim().slice(-16000);
}

export async function generateWorldSummary(recordId: string, current: WorldRequest, source: Departure,
  setRawResponse: (raw: string) => void, offset: (record: WorldRecord, text: string, summary: WorldSummary) => void) {
  const rec = useWorldRecord.getState().getById(recordId);
  if (!rec) return false;
  const chain = resolveApiChain('misc', useSettings.getState().api).filter((a) => a.baseUrl && a.apiKey);
  if (chain.length === 0) { alert('请先配置 API，再生成离世总结'); return false; }
  const M = source.misc;
  const prof = source.profile;
  const norm = normWorldName(rec.name);
  const narrative = worldNarrative(source.history, rec, useWorldRecord.getState().records);
  const local = !M.worldName || normWorldName(M.worldName) === norm;
  const inVisit = (time: number) => (rec.entryTimestamp == null || time >= rec.entryTimestamp)
    && (rec.departureTimestamp == null || time <= rec.departureTimestamp);
  // 2) 本世界已结算任务（archivedTasks 带 worldName）。
  const tasks = M.archivedTasks.filter((t) => normWorldName(t.worldName || '') === norm && inVisit(t.settledAt))
    .map((t) => `· ${t.name}｜${t.status || ''}｜奖:${t.reward || '—'}`).join('\n') || '（无）';
  // 3) 世界大事 + 本世界的剧情总结。
  const events = (local ? M.worldEvents : []).filter(w => !w.worldName || normWorldName(w.worldName) === norm)
    .slice(-12).map((w) => `· [${w.time || ''}${w.location ? '·' + w.location : ''}] ${w.desc}`).join('\n') || '（无）';
  const facts = (local ? M.storyMemory.small : []).filter(f => f.legacyFact ? inVisit(f.legacyFact.addedAt) : !!f.world && normWorldName(f.world) === norm)
    .slice(-20).map((f) => `· ${f.title}：${f.text}`).join('\n') || '（无）';
  // 4) 主角离世定格。
  const tier = prof.tier || realmFromLevel(prof.level ?? 1);
  const a = prof.attrs || ({} as any);
  const sixDim = `力${a.str ?? '?'}/敏${a.agi ?? '?'}/体${a.con ?? '?'}/智${a.int ?? '?'}/魅${a.cha ?? '?'}/幸${a.luck ?? '?'}`;

  const userMsg = [
    `【离开的世界】${rec.name}${rec.tier ? `（${rec.tier}）` : ''}`,
    rec.worldview ? `【本世界世界观骨架（背景参照）】\n${formatWorldviewForInjection(rec.worldview)}` : '',
    `【本世界经历·正文切片（主要依据·主角的所作所为都在这里）】\n${narrative || '（无正文记录）'}`,
    `【本世界已结算任务（奖励参考）】\n${tasks}`,
    `【世界大事】\n${events}`,
    `【长期事实 / 记忆】\n${facts}`,
    `【主角离世定格（据此填「离世定格」）】\n阶位:${tier} Lv.${prof.level ?? 1}｜六维:${sixDim}｜所属乐园:${prof.homeParadise || '—'}`,
    `请据以上，为主角总结这一趟离开【${rec.name}】的经历，输出 WorldSummary JSON（只输出 JSON）。`,
  ].filter(Boolean).join('\n\n');

  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: getPrompt('WORLD_SUMMARY_PROMPT', WORLD_SUMMARY_PROMPT) },
      { role: 'user', content: userMsg },
    ], { promptTask: 'worldSummary', timeoutMs: 180000, signal: current.signal }));
    if (!current() || useWorldRecord.getState().getById(recordId) !== rec) return false;
    setRawResponse(content || '');
    const jsonText = evolutionReply(content, '离世总结', false).match(/\{[\s\S]*\}/)?.[0] ?? content;
    const summary = lenientJsonParse(jsonText) as WorldSummary;
    if (!summary || typeof summary !== 'object' || Array.isArray(summary) || !Object.keys(summary).length) throw new Error('返回的不是有效总结 JSON（可点「查看返回」排查）');
    // 离世时已经由游戏折算的声誉优先于模型复述。
    const reputation = rec.summary?.继承要点?.主角名声;
    if (reputation) summary.继承要点 = { ...summary.继承要点, 主角名声: reputation };
    useWorldRecord.getState().setSummary(recordId, summary);
    if (useChaosWorld.getState().enabled) offset(rec, narrative, summary);
    return true;
  } catch (error) {
    responseCheck.fail(error);
    if (current()) alert('离世总结生成失败：' + (error instanceof Error ? error.message : String(error)));
    return false;
  }
}
