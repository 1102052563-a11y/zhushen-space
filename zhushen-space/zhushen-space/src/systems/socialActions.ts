import { useTeam } from '../store/adventureTeamStore';
import { useNpc } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import type { DmHandlers } from '../components/DmPanel';
import { useDm } from '../store/dmStore';
import { refreshWorldNews, paradiseSearch, genWorldPaper } from './socialNews';
import { refreshChannel, replyToChannelPost, moreChannelReplies } from './socialChannel';
import { onJoyGreet, onJoySend } from './socialJoy';
import { dmAccept, dmHaggle, dmPropose } from './socialDeals';
import { dmReply, groupChatReply, eavesdropNpcs, runInlineCommPhase } from './socialMessages';
import { dmGenArchive, addFriendByInfo, addFriendFromChannel, inviteToParty, joinPartyFromPost } from './socialContacts';
import { threadRequest } from './socialRequest';
import { bindPreparedParty } from './partyRoster';

export { getChannelApi, postBattleReportToChannel } from './socialChannel';
export { stripDeadWords } from './socialContacts';

interface SocialContext {
  turnCountRef: { current: number };
  lastRawNarrativeRef: { current: string };
  setPromoteCandidates(ids: string[]): void;
  setDmFocusThread(id: string): void;
  setDmPanelOpen(open: boolean): void;
  setOnSceneDetailId(id: string): void;
  solicitQuotes(): Promise<void>;
}

export function createSocialActions(ctx: SocialContext) {
  const { setPromoteCandidates, setDmFocusThread, setDmPanelOpen, setOnSceneDetailId } = ctx;

  /* 临时队伍生命周期：世界切换/回归时，解散非当前世界的临时队友（离队+离场归档）；有冒险团则弹"转正" */
  function reconcilePartyLifecycle() {
    const world = useMisc.getState().worldName || '';
    bindPreparedParty(world);
    const disbanded = useNpc.getState().disbandPartyForWorld(world);
    if (disbanded.length) {
      const team = useTeam.getState();
      if (team.established && !team.disbanded) setPromoteCandidates(disbanded);   // 有冒险团才弹转正询问
    }
  }

  function openDmFor(info: { targetId?: string; targetName: string; targetTier?: string; targetJob?: string; targetPersona?: string; targetStrength?: string; targetTag?: string; sourceContent?: string }) {
    const id = useDm.getState().openThread(info);
    setDmFocusThread(id);
    setDmPanelOpen(true);
  }

  const dmHandlers: DmHandlers = {
    onReply: dmReply, onPropose: dmPropose, onHaggle: dmHaggle, onAccept: dmAccept, onGenArchive: dmGenArchive,
    onGroupReply: groupChatReply,   // 👥 群聊：发言/潜水两模式
    onEavesdrop: eavesdropNpcs,     // 🕳 窃听：两离场角色私谈（花乐园币·有风险）
    onOpenNpc: (cid: string) => { setDmPanelOpen(false); setOnSceneDetailId(cid); },
    onAddFriend: async (threadId: string) => {
      const dm = useDm.getState(); const th = dm.threads[threadId]; if (!th) return;
      const request = threadRequest(th);
      const r = await addFriendByInfo({ targetId: th.targetId, name: th.targetName, tier: th.targetTier, job: th.targetJob, persona: th.targetPersona, strength: th.targetStrength, tag: th.targetTag, source: th.sourceContent });
      if (!request.current()) return;
      if (r.ok && r.cid && !th.targetId) dm.patchThread(threadId, { targetId: r.cid, archived: true });
      dm.addMsg(threadId, { from: 'system', text: r.ok ? `⭐ ${r.msg}` : r.msg });
    },
  };

  return {
    refreshWorldNews, paradiseSearch, genWorldPaper,
    refreshChannel: (force = false) => refreshChannel(ctx.turnCountRef, ctx.solicitQuotes, force),
    replyToChannelPost, moreChannelReplies, joinPartyFromPost, inviteToParty, reconcilePartyLifecycle,
    openDmFor, addFriendFromChannel, dmHandlers, onJoyGreet, onJoySend,
    runInlineCommPhase: () => runInlineCommPhase(ctx.lastRawNarrativeRef),
  };
}
