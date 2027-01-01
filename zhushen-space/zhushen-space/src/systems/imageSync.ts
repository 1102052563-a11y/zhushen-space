import { usePlayer } from '../store/playerStore';
import { useTerritory } from '../store/territoryStore';
import { useNpc } from '../store/npcStore';
import { useItems } from '../store/itemStore';
import { useOutfits } from '../store/outfitStore';
import { useJoy } from '../store/joyStore';
import { useEnhance } from '../store/enhanceStore';
import { useShop } from '../store/shopStore';
import * as imageDb from './imageDb';
import { allOutfitImgs, hydrateOutfitImgs, clearOutfitImgCache, outfitImageKey } from './outfitImages';
import { allTrainImgs, hydrateTrainImgs, clearTrainImgCache, trainImageKey } from './trainImages';
import { useTraining } from '../store/trainingStore';
import { logWarn } from '../utils/log';
import { isDesktop } from '../platform';
import type { Changes } from '../platform/sqlite';
import { portableResourceUrl, resourceUrl } from '../platform/resourceUrl';
import { editImages, registerImageFlush, suspendImageWrites } from '../platform/images';

/* ════════════════════════════════════════════
   图片同步：把各 store 内存里的图片镜像到本机图库（桌面原生库或 IndexedDB）；
   启动时反向回填到 store。localStorage 不再存图（见各 store 的 partialize）。
   快照域 key（snapshotImages 全量携带 → 读档「先清后回填」、新游戏清空，见 isSnapshotImageKey）：
     player / npc:<id> / item:<itemId> / npcitem:<ownerId>:<itemId>（store 镜像）
     + map:territory:panorama（个人领地全景） / outfit:<charId>:<outfitId>（内存缓存域，见 outfitImages）
   全局配置域 key（**不进快照**·读档/新游戏一律保留）：joy-girl:<id> / enhance-boss:<id> /
     shop-sign:|shop-good:|shop-girl:|shop-smith:<id>——名册/店铺定义不随档回滚也不随新游戏清，
     图与实体同生命周期；此前被 clearAllImg 无差别清光=「人还在图没了」（2026-08-11 修）。
════════════════════════════════════════════ */

// 已安装的桌面端按固定前缀筛选随档图片（storage/images.rs 的 snapshot）。
// 旧地图已停用，领地仅认这一个完整键，不读取其他地图条目。
const TERRITORY_PANORAMA = 'map:territory:panorama';
// 已安装客户端只接受 item: 前缀。以凭证编号独立存图，避免物品卖出后原编号被占用而串图。
const buybackKey = (id: string) => 'item:buyback:' + id;

// 随身与封箱物品共享唯一编号，移动时沿用同一张图。赎回凭证可能来自拆卖，需另行保存。
function inventoryItems() {
  const { items, personalVault = [] } = useItems.getState();
  return [...items, ...personalVault];
}
function bindStoredImages(read: (key: string) => string | undefined) {
  const { personalVault = [], shopBuybacks: receipts = [] } = useItems.getState();
  const vault = personalVault.map(item => {
    const image = read('item:' + item.id);
    return image && image !== item.image ? { ...item, image } : item;
  });
  if (vault.some((item, i) => item !== personalVault[i])) useItems.setState({ personalVault: vault });
  const restored = receipts.map(entry => {
    const image = read(buybackKey(entry.id));
    return image && image !== entry.item.image ? { ...entry, item: { ...entry.item, image } } : entry;
  });
  if (restored.some((row, i) => row !== receipts[i])) useItems.setState({ shopBuybacks: restored });
}

/** 扫描当前所有 store 的图片字段 → key→dataURL */
function collect(): Map<string, string> {
  const m = new Map<string, string>();
  const pf = usePlayer.getState().profile;
  const land = useTerritory.getState();
  if (land.unlocked && land.panorama) m.set(TERRITORY_PANORAMA, land.panorama);
  if (pf.avatar) m.set('player', portableResourceUrl(pf.avatar));
  for (const r of Object.values(useNpc.getState().npcs)) {
    if (r.avatar) m.set('npc:' + r.id, portableResourceUrl(r.avatar));
    for (const it of r.items ?? []) if ((it as any).image) m.set('npcitem:' + r.id + ':' + it.id, (it as any).image);
  }
  for (const it of inventoryItems()) if (it.image) m.set('item:' + it.id, it.image);
  for (const row of useItems.getState().shopBuybacks ?? []) if (row.item.image) m.set(buybackKey(row.id), row.item.image);
  // 👗 穿搭参考图（内存缓存镜像，见 systems/outfitImages）：并进快照 → 新游戏后再读旧档/跨设备导入衣柜图不丢
  for (const [k, v] of allOutfitImgs()) if (v) m.set(k, v);
  // 🔗 调教场景图（内存缓存镜像，见 systems/trainImages）：并进快照 → 随存档携带
  for (const [k, v] of allTrainImgs()) if (v) m.set(k, v);
  return m;
}

/** 当前各 store 图片快照（存档用，始终最新，不依赖防抖落库）*/
export function snapshotImages(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of collect()) out[k] = v;
  return out;
}

let last = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let suspended = false;
let hydrated = false;
let pending = Promise.resolve();
let synced = pending;

/** 等图库提交后再关闭编辑页。桌面写原生图集，网页和安卓等待 IndexedDB 事务完成。 */
export async function saveTerritoryPanorama(value?: string): Promise<void> {
  if (suspended) throw Error('正在切换进度，无法修改领地全景。');
  if (isDesktop()) {
    if (value) await imageDb.putImg(TERRITORY_PANORAMA, value);
    else await imageDb.delImg(TERRITORY_PANORAMA);
  } else {
    await imageDb.applyWebImages({ [TERRITORY_PANORAMA]: value || null });
  }
}

/** 关闭窗口或读档前立即提交尚未执行的防抖任务。仅成功时推进差异基线。 */
export async function flushImageSync(): Promise<void> {
  if (!isDesktop() || !hydrated || suspended) return;
  if (timer) clearTimeout(timer);
  timer = null;
  const task = pending.then(async () => {
    if (suspended) return;
    const cur = collect();
    const put = [...cur].filter(([key, value]) => last.get(key) !== value);
    const remove = [...last.keys()].filter(key => !cur.has(key));
    await editImages(put, remove);
    last = cur;
  });
  // 后续任务可以在失败后重试，只有成功的任务才能标记为已同步。
  const queued = task.catch(() => {});
  pending = queued;
  await task;
  synced = queued;
}

export function suspendImageSync(): void {
  suspended = true;
  suspendImageWrites(true);
  if (timer) clearTimeout(timer);
  timer = null;
}

export function resumeImageSync(): void {
  if (!suspended) return;
  suspended = false;
  suspendImageWrites(false);
  scheduleSync();
}

function syncNow(): void {
  const cur = collect();
  // 新增/变化 → put；消失 → del
  for (const [k, v] of cur) if (last.get(k) !== v) imageDb.putImg(k, v).catch((e) => logWarn('imageSync.putImg', e));   // 写失败(多为配额)→图没落库,出声方便排查
  for (const k of last.keys()) if (!cur.has(k)) imageDb.delImg(k).catch((e) => logWarn('imageSync.delImg', e));
  last = cur;
}
function scheduleSync(): void {
  if (suspended) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    if (isDesktop()) void flushImageSync().catch(e => logWarn('imageSync.flush', e));
    else if (!suspended) syncNow();
  }, 800);
}

/** 启动时：从 IndexedDB 回填图片到各 store（partialize 后 localStorage 已无图）；
    并把 store 里现有的图（可能来自旧版 localStorage）迁移进 IndexedDB，避免被 partialize 抹掉后丢失。*/
export async function hydrateImages(): Promise<void> {
  if (isDesktop()) registerImageFlush(flushImageSync,
    () => hydrated && !suspended && (timer !== null || synced !== pending));
  // 读取失败不能当成空库。让启动流程暂停，成功读回后再开始镜像。
  const all = await imageDb.getAllImg();
  useTerritory.setState({ panorama: useTerritory.getState().unlocked ? all[TERRITORY_PANORAMA] : undefined });
  try { hydrateOutfitImgs(all); } catch (e) { logWarn('imageSync.hydrateOutfit', e); }   // 👗 穿搭参考图回填进内存缓存（存档快照吃它；面板/生图线仍按需 getImg）
  try { hydrateTrainImgs(all); } catch (e) { logWarn('imageSync.hydrateTrain', e); }   // 🔗 调教场景图回填进内存缓存（面板缩略图墙 + 存档快照都吃它）
  if (!all || Object.keys(all).length === 0) {
    // IndexedDB 为空：把 store 现有图（旧 localStorage 迁移过来的）全量写入 IndexedDB
    last = new Map();
    if (isDesktop()) { hydrated = true; await flushImageSync(); }
    else syncNow();
    return;
  }

  // 主角
  if (all['player']) { try { usePlayer.getState().setProfile({ avatar: resourceUrl(all['player']) }); } catch { /* */ } }
  // NPC 头像 + 持有物图
  const npc = useNpc.getState();
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith('npc:')) {
      const id = k.slice(4);
      if (npc.npcs[id]) try { npc.upsertNpc(id, { avatar: resourceUrl(v) }); } catch { /* */ }
    } else if (k.startsWith('npcitem:')) {
      const rest = k.slice(8);
      const sep = rest.indexOf(':');
      if (sep > 0) { const owner = rest.slice(0, sep); const itemId = rest.slice(sep + 1); try { npc.updateNpcItem?.(owner, itemId, { image: v }); } catch { /* */ } }
    }
  }
  // 玩家物品
  bindStoredImages(key => all[key]);
  const items = useItems.getState();
  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith('item:')) { const id = k.slice(5); if (items.items.some((it) => it.id === id)) try { items.updateItem(id, { image: v }); } catch { /* */ } }
  }
  // 回填后再全量推一次：把 store 里有、但 IndexedDB 还没有的图（旧 localStorage 残留）一并迁入
  if (isDesktop() || suspended) {
    // 不回写刚从磁盘读出的相同图片，也不清除尚未绑定到角色的映射。
    last = new Map([...collect()].filter(([key, value]) => all[key] === value));
    hydrated = true;
    await flushImageSync();
  } else {
    last = new Map();
    syncNow();
  }
}

function characterImageKeys() {
  const s = new Set<string>(['player']);   // 主角恒存在
  if (useTerritory.getState().unlocked) s.add(TERRITORY_PANORAMA);
  for (const r of Object.values(useNpc.getState().npcs)) {
    if (!r?.id) continue;
    s.add('npc:' + r.id);
    for (const it of r.items ?? []) if ((it as any)?.id) s.add('npcitem:' + r.id + ':' + (it as any).id);
  }
  for (const it of inventoryItems()) if (it?.id) s.add('item:' + it.id);
  for (const row of useItems.getState().shopBuybacks ?? []) s.add(buybackKey(row.id));
  return s;
}

/** 回退点通常不带图库。沿用已有图，仅为重新出现的角色和物品读取本机缓存。
 *  绑定图片不应触发角色更新、改变时间戳，或将暂时离开背包的图当作删除。 */
export function captureTurnImages(changes: Changes, replaced: boolean) {
  if (replaced) return () => {
    clearOutfitImgCache();
    clearTrainImgCache();
    return hydrateImages();
  };
  const before = characterImageKeys();
  const images = collect();
  return async () => {
    const after = characterImageKeys();
    const missing = [...after].filter(key => !before.has(key));
    if (missing.length) await Promise.all(missing.map(async key => {
      const image = last.get(key) ?? await imageDb.getImg(key);
      if (image) images.set(key, image);
    }));
    const player = images.get('player');
    if ('drpg-territory' in changes && useTerritory.getState().unlocked) useTerritory.setState({ panorama: images.get(TERRITORY_PANORAMA) });
    if (player && 'drpg-player-evo' in changes) usePlayer.getState().setProfile({ avatar: resourceUrl(player) });
    function bind<T extends { id: string; image?: string }>(items: T[], prefix: string) {
      return items.map(it => {
        const image = images.get(prefix + it.id);
        return image ? { ...it, image } : it;
      });
    }
    if ('drpg-npc' in changes && images.size) {
      const { npcs } = useNpc.getState();
      useNpc.setState({ npcs: Object.fromEntries(Object.entries(npcs).map(([id, npc]) => {
        const avatar = images.get('npc:' + id);
        return [id, { ...npc, ...(avatar && { avatar: resourceUrl(avatar) }),
          ...(npc.items && { items: bind(npc.items, 'npcitem:' + id + ':') }) }];
      })) });
    }
    if ('drpg-items' in changes && images.size) {
      useItems.setState({ items: bind(useItems.getState().items, 'item:') });
      bindStoredImages(key => images.get(key));
    }
    for (const key of before) if (!after.has(key)) last.delete(key);
  };
}

/** 现存实体的图片 key 全集（**只要实体存在就算 live**，不管这次 store 有没有回填到 avatar 字段）。
    孤儿判定/清理都用它：比 collect()(仅含"当前有图的") 更保守，绝不误删"NPC 还在、只是这次没回填到头像"的角色的图。
    key 规则须与各写入方一致——文件头注释的**两域清单全都要列**（快照域＋全局配置域），
    缺谁谁被「清理孤儿图」误删（outfit/joy/enhance/shop 此前全漏，2026-08-11 修）。 */
export function liveEntityImageKeys(): Set<string> {
  const s = characterImageKeys();
  // 👗 穿搭参考图：衣柜里穿搭还在就算 live（刻意不看 hasImage——标记漂了也不误删）
  try {
    for (const [charId, w] of Object.entries(useOutfits.getState().byChar)) {
      for (const o of w?.outfits ?? []) if (o?.id) s.add(outfitImageKey(charId, o.id));
    }
  } catch { /* 衣柜 store 未就绪则跳过 */ }
  // 🔗 调教场景图：图库里 shot 还在就算 live（随存档进度域）
  try {
    for (const [npcId, sess] of Object.entries(useTraining.getState().sessions)) {
      for (const shot of sess?.gallery ?? []) if (shot?.id) s.add(trainImageKey(npcId, shot.id));
    }
  } catch { /* 调教 store 未就绪则跳过 */ }
  // 🏮 全局配置域（欢愉宫美女/强化老板/玩家产业）：名册与店铺定义不随档回滚、不随新游戏清 → 实体在=图 live
  try { for (const g of useJoy.getState().settings?.girls ?? []) if (g?.id) s.add('joy-girl:' + g.id); } catch { /* */ }
  try { for (const b of useEnhance.getState().settings?.bosses ?? []) if (b?.id) s.add('enhance-boss:' + b.id); } catch { /* */ }
  try {
    // 前缀口径须与 shopStore 的 signKey/goodKey/girlKey/smithKey 一致
    for (const sh of useShop.getState().shops ?? []) {
      if (!sh?.id) continue;
      s.add('shop-sign:' + sh.id);
      s.add('shop-smith:' + sh.id);
      for (const g of sh.goods ?? []) if (g?.id) s.add('shop-good:' + g.id);
      for (const g of sh.girls ?? []) if (g?.id) s.add('shop-girl:' + g.id);
    }
  } catch { /* */ }
  return s;
}

/** 存档快照域 key 判定：这些域由 snapshotImages() 全量携带——读档「先清后回填」、新游戏清空。map: 包括领地全景和旧地图。
    非快照域（joy-girl:/enhance-boss:/shop-*:）是全局配置的图：名册/店铺定义不随档回滚、不随新游戏清，
    按域清理时一律保留（否则又回到「人还在、图没了」）。 */
export function isSnapshotImageKey(k: string): boolean {
  return k === 'player' || k.startsWith('npc:') || k.startsWith('npcitem:') || k.startsWith('item:')
    || k.startsWith('map:') || k.startsWith('outfit:') || k.startsWith('train:');
}

/** 新游戏：清全部「随档进度域」图——imageDb 快照域 + 两个内存缓存（缓存不清的话，
    旧局的调教/衣柜图会随 collect() 泄漏进新局快照）。全局配置域（joy/enhance/shop）保留。 */
export async function clearSnapshotDomainImages(): Promise<void> {
  clearOutfitImgCache();
  clearTrainImgCache();
  await imageDb.clearImagesWhere(isSnapshotImageKey);
}

/** 清理孤儿图片：删掉 IndexedDB(drpg-images) 里已不属于任何现存 主角/NPC/物品 的残留图。
    根因：dead/合并掉的 NPC、消耗掉的物品，其头像/图在 syncNow 的跨会话追踪里漏删，长档(上千回合)累积成 GB 级占用。
    ⚠防呆：当前既无 NPC 也无物品（store 未加载完 / 新档重置中）→ 直接跳过，绝不在"看起来空"时清库。 */
export async function pruneOrphanImages(): Promise<{ removed: number; freed: number; kept: number }> {
  const npcs = useNpc.getState().npcs, items = inventoryItems();
  if (Object.keys(npcs).length === 0 && items.length === 0) return { removed: 0, freed: 0, kept: 0 };   // 未就绪 → 别误删（宁可不清）
  return imageDb.pruneImagesExcept(liveEntityImageKeys());
}

/** 订阅各 store 变化，自动镜像图片到 IndexedDB（防抖）*/
export function initImageSync() {
  const listeners = [usePlayer.subscribe(scheduleSync), useNpc.subscribe(scheduleSync), useItems.subscribe(scheduleSync)];
  listeners.push(useTerritory.subscribe((now, before) => {
    if (now.panorama === before.panorama || suspended) return;
    // 清空领地时同步移除上一次全景，避免立即开辟时读回旧图。
    if (!isDesktop() && !now.unlocked) syncNow();
    else scheduleSync();
  }));
  return () => listeners.forEach(off => off());
}
