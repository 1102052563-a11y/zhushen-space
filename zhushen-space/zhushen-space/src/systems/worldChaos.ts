import { generationScope } from './generationDiagnostics';
import { CHAOS_RECORD_PROMPT, CHAOS_WORLD_GEN_PROMPT } from '../promptRules';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { lenientJsonParse } from './stateParser';
import { realmFromLevel } from './derivedStats';
import { usePlayer } from '../store/playerStore';
import { type WorldSummary } from '../store/worldRecordStore';
import { useChaosWorld } from '../store/chaosWorldStore';
import { computeOffset, canonWorldName, chaosFeed, type ChaosRecordDraft, type ChaosOffsetNode } from './chaosWorld';
import { getPrompt } from '../store/promptOverrideStore';
import type { WorldOption } from '../components/WorldSelector';
import type { WorldRequest } from './worldRequests';
import { evolutionReply } from './evolutionRequest';

export function createChaosActions(setRawResponse: (raw: string) => void) {
  // ☄️ 混沌记录：离世时额外生成「主角对这个世界做了什么 / 造成了什么影响 / 原有剧情偏移到何种程度」。
  //   偏移度不由 AI 直接给分——AI 只逐个列偏移点 + 严重度(有正文证据)，前端按严重度归一到 0-100。生成后弹 opt-in 上传窗。
  async function runChaosRecordPhase(rec: { id: string; name: string; tier?: string }, narrative: string, summary: WorldSummary | null, current: WorldRequest) {
    if (!current()) return;
    try {
      const chain = resolveApiChain('world', useSettings.getState().api).filter((a) => a.baseUrl && a.apiKey);
      if (chain.length === 0) return;   // 没配 API 静默跳过（离世总结那步已提示过）
      const sm = (summary || {}) as any;
      const summaryBrief = [
        sm.世界线偏转 && `世界线偏转：${sm.世界线偏转}`,
        Array.isArray(sm.经历概述) && sm.经历概述.length ? `经历概述：\n${sm.经历概述.map((x: any) => `· ${x}`).join('\n')}` : '',
        Array.isArray(sm.关键事件) && sm.关键事件.length ? `关键事件：\n${sm.关键事件.map((e: any) => `· ${e?.事件 || ''}｜${e?.结果 || ''}｜${e?.影响 || ''}`).join('\n')}` : '',
        Array.isArray(sm.人物结局) && sm.人物结局.length ? `人物结局：\n${sm.人物结局.map((p: any) => `· ${p?.名称 || ''}：${p?.结局 || ''}`).join('\n')}` : '',
      ].filter(Boolean).join('\n');
      const userMsg = [
        `【世界】${rec.name}${rec.tier ? `（${rec.tier}）` : ''}`,
        summaryBrief ? `【离世总结（既成事实·可直接采信）】\n${summaryBrief}` : '',
        `【本世界正文经历（主要依据·主角的所作所为都在这里）】\n${narrative || '（无正文记录）'}`,
        `请据以上，先核对【${rec.name}】原著/同人的既定剧情，再判断主角对这个世界造成了什么影响、原有剧情被偏移到何种程度，输出混沌记录 JSON（只输出 JSON）。`,
      ].filter(Boolean).join('\n\n');

      const useWeb = useChaosWorld.getState().webSearch;
      const sys = { role: 'system' as const, content: getPrompt('CHAOS_RECORD_PROMPT', CHAOS_RECORD_PROMPT) };
      const usr = { role: 'user' as const, content: userMsg };
      let content = '';
      const responseCheck = generationScope();
      try {
        content = (responseCheck.watch(await apiChatFallback(chain, [sys, usr], { promptTask: 'chaosRecord', timeoutMs: 180000, signal: current.signal, label: 'chaosRecord', extra: useWeb ? { tools: [{ google_search: {} }] } : undefined }))).content;
      } catch (e) {
        responseCheck.fail(e);
        if (!current()) return;
        if (!useWeb) throw e;
        content = (responseCheck.watch(await apiChatFallback(chain, [sys, usr], { promptTask: 'chaosRecord', timeoutMs: 180000, signal: current.signal, label: 'chaosRecord-nows' }))).content;   // 联网检索不被该接口支持 → 退回不检索重试
      }
      if (!current()) return;
      if (!useChaosWorld.getState().enabled) return;
      setRawResponse(content || '');
      const jsonText = evolutionReply(content, '混沌记录', false).match(/\{[\s\S]*\}/)?.[0] ?? content;
      const parsed = lenientJsonParse(jsonText) as any;
      if (!parsed || typeof parsed !== 'object' || !parsed.影响概述) return;
      const nodes: ChaosOffsetNode[] = Array.isArray(parsed.偏移点)
        ? parsed.偏移点.map((n: any) => ({ 原著节点: String(n?.原著节点 ?? ''), 主角改动: String(n?.主角改动 ?? ''), 严重度: Math.max(0, Math.min(3, Math.round(Number(n?.严重度) || 0))) }))
        : [];
      const { offset, band } = computeOffset(nodes);
      const draft: ChaosRecordDraft = {
        world: canonWorldName(String(parsed.世界名 || rec.name)),
        worldRaw: String(parsed.世界名 || rec.name),
        title: String(parsed.标题 || '').slice(0, 60) || `${rec.name}·契约者足迹`,
        body: String(parsed.影响概述 || ''),
        offset, band, nodes,
        hooks: Array.isArray(parsed.留给后人的钩子) ? parsed.留给后人的钩子.map((x: any) => String(x)).slice(0, 12) : [],
        tier: rec.tier || '',
        worldRecordId: rec.id,
      };
      return draft;
    } catch (e) {
      if (current()) console.warn('[混沌记录] 生成失败', e);
    }
  }

  // ☄️ 混沌世界卡：据玩家勾选的多个世界，拉取云端影响记录 + 额外提示词 → 生成一张「被前人影响过」的世界卡（与世界选择同一条 'world' 路由）。
  //   落地到 WorldCardView（可编辑、可「进入此世界」注入正文），与普通世界卡一致；额外含 priorLegacy/plotDrift 两栏。
  async function generateChaosWorld(worldKeys: string[], extraPrompt: string, current: WorldRequest) {
    if (!worldKeys.length) return;
    try {
      const chain = resolveApiChain('world', useSettings.getState().api).filter((a) => a.baseUrl && a.apiKey);
      if (chain.length === 0) { alert('请先配置 API（世界选择的接口路由或全局 API），再生成混沌世界卡'); return; }
      let records: Awaited<ReturnType<typeof chaosFeed>> = [];
      try { records = await chaosFeed(worldKeys, 8); } catch (e: any) { if (current()) alert('拉取混沌记录失败：' + (e?.message ?? String(e))); return; }
      if (!current()) return;
      if (records.length === 0) { alert('所选世界暂无可用记录（可能后端未部署或该世界还没人上传）'); return; }

      // 按世界聚合前人记录，拼成 prior 影响块
      const byWorld = new Map<string, typeof records>();
      for (const r of records) { const arr = byWorld.get(r.world) || []; arr.push(r); byWorld.set(r.world, arr); }
      const priorBlock = [...byWorld.entries()].map(([w, rs]) => {
        const items = rs.map((r) => {
          const nodes = (r.meta?.nodes || []).map((n) => `　- [严重度${n.严重度}] ${n.原著节点} → ${n.主角改动}`).join('\n');
          const hooks = (r.meta?.hooks || []).map((h) => `　- ${h}`).join('\n');
          return [`· 契约者「${r.uploaderName}」（偏移度 ${r.offset}·${r.band || ''}）：${r.title || ''}`, r.body, nodes && `　偏移点：\n${nodes}`, hooks && `　留下的钩子：\n${hooks}`].filter(Boolean).join('\n');
        }).join('\n\n');
        return `【世界：${w}｜${rs.length} 条前人记录】\n${items}`;
      }).join('\n\n');

      const prof = usePlayer.getState().profile;
      const tier = prof.tier || realmFromLevel(prof.level ?? 1);
      const playerBlock = ['【主角档案（世界强度/剧情烈度与之相称）】', `阶位：${tier}　等级：Lv.${prof.level ?? 1}`, prof.homeParadise && `所属乐园：${prof.homeParadise}`, prof.profession && `职业：${prof.profession}`].filter(Boolean).join('\n');
      const userMsg = [
        playerBlock,
        '【切入点】按前人记录造成的现状锁定一个时点和一处现场，核实当时在场的人物、可到达的区域及身份。只安排本阶可介入且结果未定的事件，不拼接互斥篇章，不替玩家做出选择。',
        `【被选中的世界 + 前任契约者留下的影响记录（据此让世界被他们改写、让主角撞见他们的遗产与后果）】\n${priorBlock}`,
        extraPrompt.trim() ? `【契约者的额外要求】\n${extraPrompt.trim()}` : '',
        `请编织出这些影响叠加后、这个世界「如今」的样子，生成一张混沌世界卡 JSON（只输出 JSON）。核心叙事字段每项不少于 300 字。`,
      ].filter(Boolean).join('\n\n');

      const useWeb = useChaosWorld.getState().webSearch;
      const sys = { role: 'system' as const, content: getPrompt('CHAOS_WORLD_GEN_PROMPT', CHAOS_WORLD_GEN_PROMPT) };
      const usr = { role: 'user' as const, content: userMsg };
      let content = '';
      const responseCheck = generationScope();
      try {
        content = (responseCheck.watch(await apiChatFallback(chain, [sys, usr], { promptTask: 'chaosWorld', timeoutMs: 240000, signal: current.signal, label: 'chaosWorldCard', extra: useWeb ? { tools: [{ google_search: {} }] } : undefined }))).content;
      } catch (e) {
        responseCheck.fail(e);
        if (!current()) return;
        if (!useWeb) throw e;
        content = (responseCheck.watch(await apiChatFallback(chain, [sys, usr], { promptTask: 'chaosWorld', timeoutMs: 240000, signal: current.signal, label: 'chaosWorldCard-nows' }))).content;
      }
      if (!current()) return;
      setRawResponse(content || '');
      const jsonText = evolutionReply(content, '混沌世界卡', false).match(/\{[\s\S]*\}/)?.[0] ?? content;
      const c = lenientJsonParse(jsonText) as any;
      if (!c || typeof c !== 'object' || !c.name) { alert('混沌世界卡生成失败：返回的不是有效 JSON（可点「查看返回」排查）'); return; }
      const card: WorldOption = {
        name: String(c.name || '混沌世界'), tier: String(c.tier || tier), worldType: String(c.worldType || '混沌'),
        desc: String(c.desc || ''), dangerLevel: String(c.dangerLevel || ''), entryPoint: String(c.entryPoint || ''),
        mainMission: String(c.mainMission || ''), sideMission: String(c.sideMission || ''), warning: String(c.warning || ''),
        reward: String(c.reward || ''), peakPower: String(c.peakPower || ''), contractorDist: String(c.contractorDist || ''),
        region: String(c.region || ''), identity: String(c.identity || ''),
        priorLegacy: String(c.priorLegacy || ''), plotDrift: String(c.plotDrift || ''),
        entryComment: '', entryContent: '', entryKeys: [],
      };
      return card;
    } catch (error) {
      if (current()) alert('混沌世界卡生成失败：' + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { runChaosRecordPhase, generateChaosWorld };
}
