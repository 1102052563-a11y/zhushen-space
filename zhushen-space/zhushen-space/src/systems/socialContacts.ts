import { generationScope } from './generationDiagnostics';
import { resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { flattenAiText } from './flattenAiText';
import { runStateTransaction } from './stateTransaction';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { useChannel } from '../store/channelStore';
import { useDm, isDmableTag } from '../store/dmStore';
import { parseEntryJson } from './evolutionRequest';
import { refreshNpcPreferredOwners } from './npcEvolution';
import type { ChannelMessage } from '../store/channelStore';
import { getChannelApi, samePost } from './socialChannel';
import { dmChain } from './socialMessages';
import { socialRequest, threadRequest } from './socialRequest';

function canJoin(m: ChannelMessage) {
  if (!samePost(m) || !m.authorName.trim()) return false;
  if (m.kind === 'recruit' && useChannel.getState().messages.find(post => post.id === m.id)?.traded) return false;
  const name = m.authorName.trim().slice(0, 24);
  return !Object.values(useNpc.getState().npcs).some(n => n.partyMember && n.name === name);
}

function recruit(m: ChannelMessage, role: string, description: string) {
  const M = useMisc.getState();
  const id = runStateTransaction('临时组队', () => {
    const cid = useNpc.getState().createPartyMember({
      name: m.authorName, tier: m.authorTier, job: m.authorJob, persona: m.authorPersona,
      strength: m.authorStrength, role, world: M.worldName || '',
    });
    if (m.kind === 'recruit') useChannel.getState().markTraded(m.id);
    useNpc.getState().appendDeed(cid, { time: M.worldTime || M.paradiseTime || '', location: M.worldName || '', description });
    return cid;
  });
  refreshNpcPreferredOwners();
  return id;
}

export function joinPartyFromPost(m: ChannelMessage): string {
  if (m.kind !== 'recruit' || !canJoin(m)) return '';
  return recruit(m, m.recruit?.role || m.authorJob || '队友', '加入主角的临时队伍（来自组队帖）');
}

/* 邀请同世界契约者入队：AI 据【主角面板 + 该契约者自身性格/处境/目的】判定答应或拒绝；拒绝可再邀 */
export async function inviteToParty(m: ChannelMessage, inviteText: string): Promise<{ accept: boolean; reason: string }> {
  const request = socialRequest(() => canJoin(m));
  if (!request.current()) return { accept: false, reason: '帖子已失效或对方已入队。' };
  const chain = resolveApiChain('channel', getChannelApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return { accept: false, reason: '（频道 API 未配置）' };
  const prof = usePlayer.getState().profile;
  const M = useMisc.getState();
  const playerCard = [
    `姓名:${prof.name || '主角'}`, `阶位:${prof.tier || '一阶'} Lv.${prof.level ?? 1}`,
    prof.homeParadise && `所属乐园:${prof.homeParadise}`, prof.profession && `职业:${prof.profession}`,
    prof.identity && `身份:${prof.identity}`, prof.arenaRank && `竞技场:${prof.arenaRank}`,
    prof.title && `称号:${prof.title}`, prof.bioStrength && `生物强度:${prof.bioStrength}`,
  ].filter(Boolean).join('，');
  const sys = `你扮演公共频道里的契约者「${m.authorName}」（${m.authorTier || ''}，职业「${m.authorJob || '未知'}」，性格「${m.authorPersona || '未知'}」，生物强度「${m.authorStrength || '未知'}」）。
主角想邀请你加入他的【临时队伍】（当前世界：${M.worldName || '轮回乐园'}）。主角的邀请词：「${inviteText || '（没多说，只是向你发出了邀请）'}」。
请**结合主角的实力/身份/态度 与 你本人的性格、处境和目的**，自行决定是否答应——可爽快答应、可条件答应、也可拒绝（嫌弃实力、另有图谋、性格使然等都行，别一律答应）。
**只输出一个 JSON 对象**：{"accept":true或false,"reason":"你答应或拒绝的理由，用你本人的口吻，1~2句","role":"若答应，你在队里的职责(坦克/治疗/输出/侦察/法术等)"}。不要任何多余文字。
【主角面板】${playerCard}`;
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: '只输出 JSON 对象。' }], { promptTask: 'partyInvite', timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return { accept: false, reason: '邀请已失效或对方已入队。' };
    const j: any = parseEntryJson(content) || {};
    const accept = j.accept === true || j.accept === 'true' || j.accept === 1;
    const reason = String(j.reason || (accept ? '（答应了）' : '（婉拒了）')).slice(0, 240);
    if (accept) recruit(m, String(j.role || m.authorJob || '队友'), `应主角之邀加入临时队伍：${reason}`);
    return { accept, reason };
  } catch (e: any) {
    responseCheck.fail(e); return { accept: false, reason: `（判定失败：${(e?.message ?? '').slice(0, 40)}）` }; }
}

/* 去掉 AI 误写进身份/阶位的"已阵亡/死亡"等字样（离场≠死亡）*/
export function stripDeadWords(s: any): string {
  return flattenAiText(s)
    .replace(/[（(][^）)]*(?:阵亡|死亡|已故|身亡|去世|战死|殒命)[^）)]*[）)]/g, '')
    .replace(/(?:已)?(?:阵亡|死亡|已故|身亡|去世|战死|殒命)/g, '')
    .replace(/[|｜]\s*$/, '').replace(/\s{2,}/g, ' ').trim();
}

/* 据已知信息为某契约者档案(cid)补全完整资料（AI 填 阶位/性格/背景/外观/动机/关系/六维/好感 + 随身物品/装备）*/
async function fleshOutContractor(cid: string, info: { name: string; tier?: string; job?: string; persona?: string; strength?: string; source?: string }): Promise<boolean> {
  const rec = useNpc.getState().npcs[cid];
  if (!rec || rec.archived || rec.isDead) return false;
  const request = socialRequest(() => useNpc.getState().npcs[cid] === rec);
  const chain = dmChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return false;
  const M = useMisc.getState();
  const sys = `据以下公共频道契约者的已知信息，生成一份完整 NPC 档案（轮回乐园风格），须与其已展现的发言/职业/性格一致并合理补全。
**重要**：该角色当前只是【离场/不在主角身边/在别处活动】，但**活着、健康、状态正常**——身份与阶位里**绝对不要**出现"已阵亡/死亡/已故/身亡"等字样，favor 也按正常关系给。
已知：名号「${info.name}」；${info.tier ? `阶位 ${info.tier}；` : ''}${info.job ? `职业 ${info.job}；` : ''}${info.strength ? `生物强度 ${info.strength}；` : ''}${info.persona ? `性格 ${info.persona}；` : ''}${info.source ? `频道发言：「${info.source}」；` : ''}当前世界：${M.worldName || '轮回乐园'}。
**只输出一个 JSON 对象**：{"realm":"阶位·Lv.X|身份(活人身份,勿写已阵亡)","personality":"性格","background":"背景经历","appearance":"外观","motiveNow":"当前动机/目的","relations":"主要人际关系","attrs":{"str":数,"agi":数,"con":数,"int":数,"cha":数,"luck":数},"favor":对主角好感(-100~100整数),"items":[{"name":"物品名","category":"武器/防具/饰品/消耗品/材料/特殊物品","gradeDesc":"白色/绿色/蓝色/紫色/暗紫色/淡金/金色/暗金/传说级/史诗级/圣灵级/不朽级/起源级/永恒级/创世(按阶位选合适档)","effect":"含数值的效果(攻防/加成)","equipped":true或false,"appearance":"外观"}]}。
- 六维按阶位与职业合理分配（宁低勿高、禁五项全满）。
- items：给 **3~6 件**符合其阶位/职业的随身物品，其中 **1~3 件 equipped:true**（武器≤1、防具1~2、饰品≤1），其余放储存空间；武器/防具的 effect 要写具体攻防数值。`;
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [{ role: 'system', content: sys }], { promptTask: 'contractorProfile', timeoutMs: 60000, signal: request.signal }));
    if (!request.current()) return false;
    const j = parseEntryJson(content);
    if (!j) return false;
    const a = (v: any) => Math.max(1, Math.min(60, parseInt(String(v), 10) || 5));
    const patch: Partial<typeof rec> = {};
    if (j.realm) patch.realm = stripDeadWords(j.realm).slice(0, 60);
    if (j.personality) patch.personality = flattenAiText(j.personality).slice(0, 300);
    if (j.background) patch.background = flattenAiText(j.background).slice(0, 500);
    if (j.appearance) patch.appearance5 = flattenAiText(j.appearance).slice(0, 300);
    if (j.motiveNow) patch.motiveNow = flattenAiText(j.motiveNow).slice(0, 200);
    if (j.relations) patch.relations = flattenAiText(j.relations).slice(0, 300);
    if (j.attrs && typeof j.attrs === 'object') patch.attrs = { str: a(j.attrs.str), agi: a(j.attrs.agi), con: a(j.attrs.con), int: a(j.attrs.int), cha: a(j.attrs.cha), luck: a(j.attrs.luck) };
    if (j.favor != null) patch.favor = Math.max(-100, Math.min(100, parseInt(String(j.favor), 10) || 0));
    useNpc.getState().upsertNpc(cid, patch);

    // 随身物品/装备 → 写入该 NPC 的储存空间（部分 equipped 进装备面板）
    if (Array.isArray(j.items) && (useNpc.getState().npcs[cid]?.items?.length ?? 0) === 0) {
      const armorParts = ['armor:upper', 'armor:inner', 'armor:head', 'armor:lower', 'armor:feet', 'armor:hands', 'armor:arms', 'armor:shoulder', 'armor:belt'];
      let wN = 0, aN = 0, cN = 0;
      j.items.slice(0, 8).forEach((it: any, idx: number) => {
        if (!it || !it.name) return;
        const cat = String(it.category || '其他物品');
        let equipSlot: string | undefined;
        if (it.equipped) {
          if (/武器/.test(cat) && wN < 4) { equipSlot = wN === 0 ? 'weapon:main' : `weapon:off${wN}`; wN++; }
          else if (/防具|护甲|衣|甲/.test(cat)) { equipSlot = armorParts[Math.min(aN, armorParts.length - 1)]; aN++; }
          else if (/饰品|戒指|项链|护符/.test(cat) && cN < 6) { equipSlot = `accessory:#${++cN}`; }
        }
        useNpc.getState().addNpcItem(cid, {
          id: `I_${cid}_${(idx + 1).toString().padStart(2, '0')}`,
          name: flattenAiText(it.name).slice(0, 40), category: cat,
          gradeDesc: flattenAiText(it.gradeDesc || it.grade) || '白色', effect: flattenAiText(it.effect),
          quantity: Math.max(1, parseInt(String(it.qty ?? 1), 10) || 1), equipped: !!equipSlot, equipSlot,
          appearance: flattenAiText(it.appearance) || undefined,
          combatStat: flattenAiText(it.combatStat || it.attack || it.defense) || undefined,
          acquisition: '建档时初始携带', tags: ['初始'], addedAt: Date.now(),
        });
      });
    }
    return true;
  } catch (error) {
    responseCheck.fail(error); return false; }
}

/* 据频道发言/已知信息，为未建档的频道 NPC 生成完整档案（离场状态）*/
export async function dmGenArchive(threadId: string) {
  const dm = useDm.getState();
  const th = dm.threads[threadId]; if (!th || th.targetId || th.kind === 'group') return;
  if (!dmChain()[0]?.baseUrl || !dmChain()[0]?.apiKey) { dm.addMsg(threadId, { from: 'system', text: '（私信 API 未配置，无法生成档案）' }); return; }
  const cid = useNpc.getState().createArchivedContractor({ name: th.targetName, tier: th.targetTier, job: th.targetJob, persona: th.targetPersona, strength: th.targetStrength, tag: th.targetTag });
  dm.patchThread(threadId, { targetId: cid, archived: true });
  const request = threadRequest(useDm.getState().threads[threadId]);
  const ok = await fleshOutContractor(cid, { name: th.targetName, tier: th.targetTier, job: th.targetJob, persona: th.targetPersona, strength: th.targetStrength, source: th.sourceContent });
  if (!request.current()) return;
  dm.addMsg(threadId, { from: 'system', text: ok ? `已为 ${th.targetName} 生成完整档案（离场状态），可在右侧「📇 NPC」查看。` : '（资料补全失败，已建立简易离场档案）' });
  refreshNpcPreferredOwners();
}

/* ════════════ 好友 ════════════ */
function findNpcByName(name: string): import('../store/npcStore').NpcRecord | undefined {
  const q = (name || '').trim(); if (!q) return undefined;
  return Object.values(useNpc.getState().npcs).find((n) => !n.isDead && (n.name || '').trim() === q);
}
/* 加好友：已建档/重名→直接标记；频道未建档→建离场档案+标记+异步补全资料。返回提示与 cid */
export async function addFriendByInfo(info: { targetId?: string; name: string; tier?: string; job?: string; persona?: string; strength?: string; tag?: string; source?: string }): Promise<{ ok: boolean; msg: string; cid?: string }> {
  if (info.tag && !isDmableTag(info.tag)) return { ok: false, msg: '土著/召唤物不能加为好友' };
  const existing = info.targetId ? useNpc.getState().npcs[info.targetId] : findNpcByName(info.name);
  if ((info.targetId && !existing) || existing?.isDead || existing?.archived ||
      (existing?.name && existing.name !== info.name && existing.name !== info.name.trim().slice(0, 24))) {
    return { ok: false, msg: '好友目标已改变或离开' };
  }
  if (existing) { useNpc.getState().setFriend(existing.id, true); return { ok: true, msg: `已把 ${existing.name || info.name} 加为好友`, cid: existing.id }; }
  const cid = useNpc.getState().createArchivedContractor({ name: info.name, tier: info.tier, job: info.job, persona: info.persona, strength: info.strength, tag: info.tag });
  useNpc.getState().setFriend(cid, true);
  fleshOutContractor(cid, { name: info.name, tier: info.tier, job: info.job, persona: info.persona, strength: info.strength, source: info.source }).then(ok => { if (ok) refreshNpcPreferredOwners(); });
  return { ok: true, msg: `已把 ${info.name} 加为好友（生成离场档案中…）`, cid };
}
export async function addFriendFromChannel(m: ChannelMessage): Promise<{ ok: boolean; msg: string }> {
  if (!samePost(m)) return { ok: false, msg: '原帖子已失效。' };
  const r = await addFriendByInfo({ name: m.authorName, tier: m.authorTier, job: m.authorJob, persona: m.authorPersona, strength: m.authorStrength, tag: m.authorTag, source: String(m.content) });
  return { ok: r.ok, msg: r.msg };
}
