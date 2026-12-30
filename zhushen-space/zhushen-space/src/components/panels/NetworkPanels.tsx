import { lazy } from 'react';
import { isDmableTag } from '../../store/dmStore';
import { useMp } from '../../store/multiplayerStore';
import type { createSocialActions } from '../../systems/socialActions';
import { solicitQuotes } from '../../systems/marketActions';
import { focusCodexTarget } from '../../systems/codexFocus';
import type { PanelControls } from '../../systems/useGamePanels';
import PanelBoundary from '../PanelBoundary';
import GiftPrompt from '../GiftPrompt';

const ChannelPanel = lazy(() => import('../ChannelPanel'));
const DmPanel = lazy(() => import('../DmPanel'));
const MultiplayerPanel = lazy(() => import('../MultiplayerPanel'));
const ChatRoomPanel = lazy(() => import('../ChatRoomPanel'));
const TradePanel = lazy(() => import('../TradePanel'));
const AssistPanel = lazy(() => import('../AssistPanel'));
const PlaytimePanel = lazy(() => import('../PlaytimePanel'));
const OutfitWorkshop = lazy(() => import('../OutfitWorkshop'));
const MonumentPanel = lazy(() => import('../MonumentPanel'));
const AccountVaultPanel = lazy(() => import('../AccountVaultPanel'));
const RaidLootModal = lazy(() => import('../RaidLootModal'));

type Props = {
  nav: PanelControls;
  fullChat: boolean;
  social: ReturnType<typeof createSocialActions>;
  dmFocusThread?: string;
};

export function NetworkPanels({ nav: { panels, closePanel, openPanel }, fullChat, social, dmFocusThread }: Props) {
  const {
    refreshChannel, refreshWorldNews, genWorldPaper, paradiseSearch, replyToChannelPost, moreChannelReplies,
    joinPartyFromPost, inviteToParty, openDmFor, addFriendFromChannel, dmHandlers,
  } = social;
  const mpIncomingGift = useMp(s => s.incomingGift);
  const mpRaidLoot = useMp(s => s.raidLoot);
  const closeMessages = () => { closePanel('dm'); closePanel('groupChat'); };
  return (
    <>
      {panels.channel && (
        <ChannelPanel onClose={() => closePanel('channel')} onRefresh={refreshChannel} onNewsRefresh={refreshWorldNews} onPaper={genWorldPaper} onSearch={paradiseSearch} onSolicit={solicitQuotes} onPost={replyToChannelPost} onMoreReplies={moreChannelReplies} onOpenShop={() => openPanel('shop')} onJoin={joinPartyFromPost} onInvite={inviteToParty}
          onDm={(m) => { if (!isDmableTag(m.authorTag)) return; openDmFor({ targetName: m.authorName, targetTier: m.authorTier, targetJob: m.authorJob, targetPersona: m.authorPersona, targetStrength: m.authorStrength, targetTag: m.authorTag, sourceContent: String(m.content) }); }}
          onDmQuote={(q) => { if (q.fromTag && !isDmableTag(q.fromTag)) return; openDmFor({ targetName: q.fromName, targetTier: q.fromTier, targetTag: q.fromTag || '契约者', sourceContent: q.note ? String(q.note) : undefined }); }}
          onOpenCosmos={id => { focusCodexTarget('cosmos', id); closePanel('channel'); openPanel('cosmos'); }}
          onAddFriend={addFriendFromChannel} />
      )}
      {(panels.dm || panels.groupChat) && <DmPanel key={panels.groupChat ? 'group' : 'dm'}
        initialTab={panels.groupChat ? 'group' : 'dm'} onClose={closeMessages}
        onOpenChannel={() => { closeMessages(); openPanel('channel'); }}
        focusThreadId={dmFocusThread} h={dmHandlers} />}
      {panels.mp && fullChat && <MultiplayerPanel onClose={() => closePanel('mp')} />}
      {panels.chatRoom && <ChatRoomPanel onClose={() => closePanel('chatRoom')} />}
      {panels.trade && <TradePanel onClose={() => closePanel('trade')} />}
      {panels.assist && <AssistPanel onClose={() => closePanel('assist')} />}
      {panels.playtime && <PlaytimePanel onClose={() => closePanel('playtime')} />}
      {panels.outfitWorkshop && <OutfitWorkshop onClose={() => closePanel('outfitWorkshop')} />}
      {panels.monument && <MonumentPanel onClose={() => closePanel('monument')} />}
      {panels.vault && <AccountVaultPanel onClose={() => closePanel('vault')} />}
      {mpIncomingGift && <PanelBoundary label="联机赠礼"><GiftPrompt gift={mpIncomingGift} onClose={() => useMp.getState()._set({ incomingGift: null })} /></PanelBoundary>}
      {mpRaidLoot && <PanelBoundary label="副本分配"><RaidLootModal onClose={() => useMp.getState()._set({ raidLoot: null })} /></PanelBoundary>}
    </>
  );
}
