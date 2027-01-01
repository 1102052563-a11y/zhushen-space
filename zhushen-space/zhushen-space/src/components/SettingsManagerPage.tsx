import { useEffect, useState, type ComponentType } from 'react';
import { hasSameOriginPages } from '../platform';

// 入口、深链和页头使用同一份定义。导入路径保持字面量，桌面构建也会打包所有子页。
export const managerPages = {
  'image-gen': { title: '生图设置', load: () => import('./ImageGenManager') },
  'item-manager': { title: '物品管理', load: () => import('./ItemManager') },
  'player-manager': { title: '主角演化', load: () => import('./PlayerManager') },
  'npc-manager': { title: 'NPC 演化', load: () => import('./NpcManager') },
  'pet-manager': { title: '宠物/召唤物演化', load: () => import('./PetManager') },
  'faction-manager': { title: '势力演化', load: () => import('./FactionManager') },
  'territory-manager': { title: '领地演化', load: () => import('./TerritoryManager') },
  'team-manager': { title: '冒险团演化', load: () => import('./AdventureTeamManager') },
  'cosmos-manager': { title: '万族演化', load: () => import('./CosmosManager') },
  'codex-manager': { title: '世界百科', load: () => import('./WorldCodexManager') },
  'memory-manager': { title: '生平压缩', load: () => import('./MemoryManager') },
  'misc-manager': { title: '杂项演化 · 含任务', load: () => import('./MiscManager') },
  'dice-manager': { title: '剧情检定 · ROLL 点', load: () => import('./DiceManager') },
  'combat-manager': { title: '战斗系统', load: () => import('./CombatManager') },
  'arena-manager': { title: '竞技场', load: () => import('./ArenaManager') },
  'chest-manager': { title: '开启宝箱', load: () => import('./ChestManager') },
  'enhance-manager': { title: '装备强化', load: () => import('./EnhanceManager') },
  'skill-upgrade-manager': { title: '技能强化', load: () => import('./SkillUpgradeManager') },
  'craft-manager': { title: '合成工坊', load: () => import('./CraftManager') },
  'skilltree-manager': { title: '技能树', load: () => import('./SkillTreeManager') },
  'subprof-manager': { title: '副职业设置', load: () => import('./SubProfTreeManager') },
  'joy-manager': { title: '欢愉宫', load: () => import('./JoyManager') },
  'channel-manager': { title: '公共频道', load: () => import('./ChannelManager') },
  'novelvec-manager': { title: '向量资料库', load: () => import('./NovelVecManager') },
} satisfies Record<string, { title: string; load: () => Promise<{ default: ComponentType }> }>;

export type ManagerPage = keyof typeof managerPages;
export const managerKeywords: Partial<Record<ManagerPage, string>> = {
  'arena-manager': '竞技场设置 竞技场API 榜单 对手 奖励 共用API 共享接口 强化接口',
  'chest-manager': '开启宝箱设置 开箱设置 开启箱子 开宝箱 开箱API 共用API 共享接口 强化接口',
  'skilltree-manager': '技能树设置 共用API 共享接口 成长接口',
  'subprof-manager': '副职业设置 共用API 共享接口 成长接口 AI配方 AI图纸 AI药剂 AI生成配方 AI生成图纸 AI生成药剂配方 药方 炼金术 食谱 卷轴 背包材料',
  'enhance-manager': '装备强化设置 共用API 共享接口 强化接口',
  'skill-upgrade-manager': '技能强化设置 技能升级 天赋强化 技能融合 天赋融合 共用API 共享接口 强化接口',
  'craft-manager': '合成工坊设置 共用API 共享接口 强化接口',
};
export function isManagerPage(page: string): page is ManagerPage {
  return Object.hasOwn(managerPages, page);
}

// 仅缓存成功结果，离线时仍可重新打开已访问的子页。错误不保存在 React.lazy 里。
const ready = new Map<ManagerPage, ComponentType>();
async function loadManager(page: ManagerPage) {
  if (ready.has(page)) return ready.get(page)!;
  if (hasSameOriginPages() && navigator.onLine === false) throw new Error('网页已离线');
  const module = await managerPages[page].load();
  // Vite 的全局 preloadError 处理器可能阻止抛错并返回 undefined。
  if (!module?.default) throw new Error('未加载到设置页');
  ready.set(page, module.default);
  return module.default;
}

function ManagerBody({ page }: { page: ManagerPage }) {
  const [Panel, setPanel] = useState<ComponentType | null | undefined>(() => ready.get(page));
  useEffect(() => {
    if (Panel !== undefined) return;
    let active = true;
    loadManager(page).then(
      component => { if (active) setPanel(() => component); },
      () => { if (active) setPanel(null); },
    );
    return () => { active = false; };
  }, [page, Panel]);

  if (Panel) return <div className="pc-manager" data-manager={page}><Panel /></div>;
  if (Panel === undefined) return <p role="status" className="text-sm text-dim">正在加载设置…</p>;
  return <div role="alert" className="space-y-3 text-sm text-dim">
    <p>设置页加载失败，请检查连接后重试。</p>
    <button type="button" className="rounded border border-god/50 text-god px-3 py-2" onClick={() => setPanel(undefined)}>重新加载设置页</button>
  </div>;
}

export default function SettingsManagerPage({ page }: { page: ManagerPage }) {
  return <ManagerBody key={page} page={page} />;
}
