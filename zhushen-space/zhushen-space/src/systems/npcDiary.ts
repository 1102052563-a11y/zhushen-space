/* 📔 NPC 日记（借鉴 Abstract外置手机 diary 思想·代码全自写）：
   偷看离场/在场 NPC 的私人日记——第一人称真心话（"日记不会被人看到"），
   富文本演出走轻量标记（⚠与 NPC_DIARY_RULE 同口径，别单改一边）：
   ~~划掉~~ / ██涂黑██（点开显形·2~5字） / 【【着重】】；稀缺配额在提示词侧约束（合计≤3处·每种≤1次——借鉴其"频次配额"设计）。
   存 npc.extra['日记']（单一真相源·cap 3 篇）。 */
import { hasRealNpcName, useNpc, type NpcRecord } from '../store/npcStore';
import { isPetLike } from './petEvolution';

export interface NpcDiaryEntry {
  date: string;       // 世界时间写法
  weather?: string;   // emoji 天气（如 ☁️ 多云）
  content: string;    // 正文（含轻量标记）
  collection?: string; // 纪念品（可选：名称——描述）
  at: number;         // 生成时刻（排序用）
}

export const NPC_DIARY_CAP = 3;

/* 解析：行协议头（日期/天气/纪念品·全半角冒号）+ 其余行=正文；没有头也认（整段当正文，日期由调用方补）*/
export function parseDiary(raw: string): { date?: string; weather?: string; collection?: string; content: string } {
  const text = String(raw || '').replace(/```[a-z]*\n?|```/gi, '').trim();
  let date: string | undefined, weather: string | undefined, collection: string | undefined;
  const body: string[] = [];
  for (const line of text.split('\n')) {
    const m = /^(日期|天气|纪念品)\s*[:：]\s*(.*)$/.exec(line.trim());
    if (m) {
      const v = m[2].trim();
      if (m[1] === '日期') date = v.slice(0, 40);
      else if (m[1] === '天气') weather = v.slice(0, 20);
      else if (v) collection = v.slice(0, 80);
      continue;
    }
    body.push(line);
  }
  return { date, weather, collection, content: body.join('\n').trim().slice(0, 2000) };
}

/* 标记切分（渲染层用）：~~划掉~~ / ██涂黑██ / 【【着重】】 → 分段；未闭合标记按纯文本处理 */
export type DiarySeg = { type: 'text' | 'strike' | 'censored' | 'mark'; text: string };
export function tokenizeDiary(content: string): DiarySeg[] {
  const out: DiarySeg[] = [];
  const re = /~~([^~]{1,40})~~|██([^█]{1,10})██|【【([^【】]{1,40})】】/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const s = String(content || '');
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) out.push({ type: 'text', text: s.slice(last, m.index) });
    if (m[1] != null) out.push({ type: 'strike', text: m[1] });
    else if (m[2] != null) out.push({ type: 'censored', text: m[2] });
    else out.push({ type: 'mark', text: m[3] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ type: 'text', text: s.slice(last) });
  return out.length ? out : [{ type: 'text', text: s }];
}

/* 读/写 npc.extra['日记']（单一真相源；写=去头部插入+cap）*/
export function diariesOf(extra: Record<string, unknown> | undefined): NpcDiaryEntry[] {
  const v = extra?.['日记'];
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is NpcDiaryEntry => !!x && typeof x === 'object' && typeof (x as any).content === 'string');
}
export function pushDiary(extra: Record<string, unknown> | undefined, entry: NpcDiaryEntry): Record<string, unknown> {
  const prev = diariesOf(extra);
  return { ...(extra ?? {}), 日记: [entry, ...prev].slice(0, NPC_DIARY_CAP) };
}

function canWriteDiary(npc: NpcRecord): boolean {
  return hasRealNpcName(npc) && !npc.isDead && !isPetLike(npc) && npc.npcTag !== '竞技对手';
}

// 角色去世或身份改变后，旧日记在名册和角色档案中仍可查阅。
export type NpcDiaryBook = { npc: NpcRecord; entries: NpcDiaryEntry[]; writable: boolean };
export function npcDiaryBook(npc: NpcRecord): NpcDiaryBook | null {
  const entries = diariesOf(npc.extra);
  const writable = canWriteDiary(npc);
  return writable || entries.length ? { npc, entries, writable } : null;
}

/* ── 生成（内聚在本模块·NpcDetail 零 props 穿线，所有渲染点自动获得）──
   仅在手动生成时使用日记专用接口；
   认知边界=eventsKnownTo；污染检测拒收不落盘。 */
export async function generateNpcDiary(npcId: string): Promise<{ ok: boolean; msg: string }> {
  const { useMisc } = await import('../store/miscStore');
  const { usePlayer } = await import('../store/playerStore');
  const { npcChatCompletion, npcObservationText, npcReplyCheck, DiaryApiConfigError } = await import('./npcEvolutionHelpers');
  const { socialRequest } = await import('./socialRequest');
  const { runStateTransaction } = await import('./stateTransaction');
  const { eventsKnownTo } = await import('./npcObserve');
  const { sameWorld } = await import('./worldScope');
  const { getPrompt } = await import('../store/promptOverrideStore');
  const { NPC_DIARY_RULE } = await import('../promptRules');
  const { diaryContext, diaryResult } = await import('./evolutionChecks');

  const rec = useNpc.getState().npcs[npcId];
  if (!rec) return { ok: false, msg: '找不到该角色' };
  if (!canWriteDiary(rec)) return { ok: false, msg: '该角色无法生成新日记。' };
  const M = useMisc.getState();
  const wn = M.worldName || '';
  const context = diaryContext(M.worldTime || M.paradiseTime || '', rec);
  const known = eventsKnownTo(M.worldEvents ?? [], rec.name || '', wn, sameWorld);
  const playerName = usePlayer.getState().profile.name || '主角';
  const lines = [
    `【你是谁】${rec.name}（${[rec.npcTag, rec.realm, rec.profession].filter(Boolean).join('·')}）`,
    rec.personality && `性格：${String(rec.personality).slice(0, 60)}`,
    rec.motiveNow && `当前动机：${String(rec.motiveNow).slice(0, 60)}`,
    rec.status && `近况：${String(rec.status).slice(0, 60)}`,
    rec.innerVoice && `此刻心绪：${String(rec.innerVoice).slice(0, 80)}`,
    `与${playerName}（主角）的关系：好感 ${rec.favor ?? 0}${rec.callPlayer ? `，你称呼TA「${rec.callPlayer}」` : ''}`,
    known.length && `你知道的时事：${known.slice(0, 3).join('；')}`,
    `【今天】世界：${wn || '轮回乐园'}；时间：${M.worldTime || M.paradiseTime || '（未设定）'}${M.weather ? `；天气：${M.weather}` : ''}`,
  ].filter(Boolean).join('\n');
  const request = socialRequest(() => {
    const live = useNpc.getState().npcs[npcId];
    return !!live && canWriteDiary(live) && live.name === rec.name && live.archived === rec.archived && live.frozenAt === rec.frozenAt;
  });
  const check = npcReplyCheck('NPC 日记');
  let writing = false;
  try {
    const content = check.watch(await npcChatCompletion(
      getPrompt('NPC_DIARY_RULE', NPC_DIARY_RULE) + '\n\n' + lines + '\n\n' + context.prompt,
      '写下今天的日记（按格式：日期/天气 头字段 + 第一人称正文；涂改标记宁缺毋滥）。', 'diary', request.signal, check.onTrace));
    if (!request.current()) return { ok: false, msg: '当前进度或角色已变更，日记未保存。' };
    const d = parseDiary(npcObservationText(content, '日记'));
    if (d.content.length < 30) throw Error('日记正文只有 ' + d.content.length + ' 字，去除日期、天气与纪念品后至少需要 30 字。');
    const reviewed = diaryResult(context, d);
    const entry: NpcDiaryEntry = {
      date: reviewed.date || M.worldTime || M.paradiseTime || '某日',
      weather: d.weather || M.weather || undefined,
      content: d.content, collection: reviewed.collection, at: Date.now(),
    };
    writing = true;
    runStateTransaction('NPC 日记', () => {
      const live = useNpc.getState().npcs[npcId];
      const extra = pushDiary(live.extra, entry);
      useNpc.getState().upsertNpc(npcId, { extra: extra as Record<string, string> });
    });
    check.review(reviewed.notes);
    return { ok: true, msg: '' };
  } catch (e) {
    if (!request.current()) return { ok: false, msg: '当前进度或角色已变更，日记未保存。' };
    if (e instanceof DiaryApiConfigError) return { ok: false, msg: e.message };
    check.fail(e, writing ? '写入' : '校验');
    return { ok: false, msg: writing ? '日记写入失败，详情见生成记录。' : '日记生成失败，详情见生成记录。' };
  }
}
