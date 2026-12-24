import { useImageGen } from '../store/imageGenStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { realmFromLevel, normalizeTier, lvFromRealm } from './derivedStats';
import { equippedForPrompt } from './imageGen';
import { portraitDnaLocks } from './imageDnaProfile';
import type { EquipImageJob, PortraitJob } from './imagePhases';
import { isEquippable } from './stateParser';

const MAX_PER_PHASE = 6;

export function portraitJobs(ig = useImageGen.getState()) {
  if (!ig.autoPortrait) return [];
  // 目标：在场存活、无 avatar、且有外观线索的 NPC + 无立绘的主角
  const jobs: PortraitJob[] = [];

  const refresh = ig.refreshOnLook;   // 外观(imageTags)变化时刷新已有立绘
  const pf = usePlayer.getState().profile;
  const pfApp = (pf.appearance || '').trim();
  const playerLocks = portraitDnaLocks('B1');
  const playerTags = playerLocks.imageTags ?? pf.imageTags;
  const pfTagsChanged = !!playerTags && playerTags !== pf.avatarTags;
  const pfLookChanged = playerLocks.appearance === undefined && !!pfApp && pfApp !== (pf.avatarAppearance ?? '').trim();
  const pfNeedNew = !pf.avatar && (playerTags || playerLocks.appearance || pf.appearance || pf.profession);
  const pfNeedRefresh = refresh && !!pf.avatar && (pfTagsChanged || pfLookChanged);   // 标签或外观任一变化即刷新立绘
  if (pfNeedNew || pfNeedRefresh) {
    jobs.push({
      kind: 'player', id: 'B1', name: pf.name || '主角', avatar: pf.avatar,
      fields: { gender: pf.gender, race: pf.race, appearance: pf.appearance, baseAppearance: pf.baseAppearance, bodyType: pf.bodyType, equipment: equippedForPrompt(useItems.getState().items), profession: pf.profession, tier: realmFromLevel(pf.level) },
      descForTags: [pf.gender, pf.race, playerLocks.appearance ?? pf.baseAppearance, playerLocks.appearance === undefined && pf.appearance, equippedForPrompt(useItems.getState().items), pf.profession, realmFromLevel(pf.level), pf.background].filter(Boolean).join('，'),
      imageTags: pf.imageTags,
      forceRetag: !!pf.avatar && pfLookChanged && !pfTagsChanged,   // 仅外观文字变(标签没跟着变)→ 重新翻译标签，让新图真的不同
      appSig: pfApp,
    });
  }
  for (const r of Object.values(useNpc.getState().npcs)) {
    if (r.isDead || !r.onScene || r.frozenAt || r.archived) continue;
    const needNew = !r.avatar;
    const locks = portraitDnaLocks(r.id);
    const effectiveTags = locks.imageTags ?? r.imageTags;
    const needRefresh = refresh && !!r.avatar && !!effectiveTags && effectiveTags !== r.avatarTags;
    if (!needNew && !needRefresh) continue;
    const seg = (r.appearance5 || '').split('|');
    const appearance = [seg[4], seg[3], seg[1], r.appearanceDetail].map((x) => (x || '').trim()).filter(Boolean).join('，');
    // 只跳过"只有物品没档案"的空壳（名字=ID）；真实在场 NPC 即使外观稀疏也生成（genPortraitTags 会按 名字/性别/阶位 翻译）
    if ((!appearance && !r.imageTags) && (!r.name || r.name === r.id)) continue;
    const head = (r.realm || '').split('|')[0];
    const lv = /Lv\.?\s*\d+/i.test(r.realm || '') ? lvFromRealm(r.realm) : null;
    const tier = normalizeTier(head || '') || (lv != null ? realmFromLevel(lv) : '');
    jobs.push({
      kind: 'npc', id: r.id, name: r.name, avatar: r.avatar, npcLook: r.appearance5 ?? '',
      fields: { gender: r.gender, age: r.age, appearance, baseAppearance: r.baseAppearance, bodyType: r.bodyType, equipment: equippedForPrompt(r.items), profession: r.profession, tier, npcTag: r.npcTag,
        action: seg[0], attire: seg[1], location: seg[2], figure: seg[3], appearanceDetails: r.appearanceDetail },
      descForTags: [locks.appearance ?? r.baseAppearance, r.name, r.gender, locks.appearance === undefined && appearance, equippedForPrompt(r.items), r.profession, tier, r.npcTag].filter(Boolean).join('，'),
      imageTags: r.imageTags,
    });
  }
  return jobs.slice(0, MAX_PER_PHASE);   // 本回合限量，余下下回合继续
}

export function equipmentJobs(ig = useImageGen.getState()) {
  const jobs: EquipImageJob[] = [];

  // 只给「装备类」补设定图（武器/防具/饰品/特殊/法宝/功法）；不再要求 appearance（AI 常不填→以前几乎都被跳过）。
  // 已穿戴的优先，且每回合限量（其余下回合继续补），避免一次打爆生图接口。
  if (ig.autoEquipPlayer) {
    const items = useItems.getState();
    for (const it of [...items.items].sort((a, b) => (b.equipped ? 1 : 0) - (a.equipped ? 1 : 0))) {
      if (it.image || !isEquippable(it.category)) continue;
      jobs.push({
        name: it.name,
        fields: { name: it.name, category: it.category, gradeDesc: it.gradeDesc, appearance: it.appearance, effect: it.effect },
        descForTags: [it.name, it.category, it.gradeDesc, it.appearance, it.effect].filter(Boolean).join('，'),
        id: it.id, addedAt: it.addedAt,
      });
    }
  }
  if (ig.autoEquipNpc) {
    const npcState = useNpc.getState();
    for (const r of Object.values(npcState.npcs)) {
      if (r.isDead || r.frozenAt || r.archived) continue;
      for (const it of [...(r.items ?? [])].sort((a, b) => (b.equipped ? 1 : 0) - (a.equipped ? 1 : 0))) {
        if (it.image || !isEquippable(it.category)) continue;
        jobs.push({
          name: `${r.name}·${it.name}`,
          fields: { name: it.name, category: it.category, gradeDesc: it.gradeDesc, appearance: it.appearance, effect: it.effect, ownerGender: r.gender },
          descForTags: [it.name, it.category, it.gradeDesc, it.appearance, it.effect].filter(Boolean).join('，'),
          id: it.id, addedAt: it.addedAt, npcId: r.id,
        });
      }
    }
  }
  return jobs.slice(0, MAX_PER_PHASE);
}
