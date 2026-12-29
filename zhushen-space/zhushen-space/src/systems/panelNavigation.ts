// 菜单、命令面板与版本提示使用同一份路由。显示名可以变化，面板状态只认内部名称。
const menu = [
  { icon: '🧠', label: '剧情记忆', panel: 'summary' },
  { icon: '📑', label: '记忆小项', panel: 'memoryItems' },
  { icon: '🖋', label: '伏笔设置', panel: 'storyThreads' },
  { icon: '📔', label: 'NPC日记', panel: 'npcDiary' },
  { icon: '✉', label: '私信', panel: 'dm' },
  { icon: '💬', label: '群聊', panel: 'groupChat' },
  { icon: '⚔', label: '装备', panel: 'equip' },
  { icon: '🎒', label: '储存空间', panel: 'backpack' },
  { icon: '👗', label: '形象工坊', panel: 'outfitWorkshop' },
  { icon: '📇', label: 'NPC', panel: 'npc' },
  { icon: '🔗', label: '调教', panel: 'training' },
  { icon: '🐾', label: '宠物/召唤物', panel: 'petRoster' },
  { icon: '✨', label: '技能', panel: 'char' },
  { icon: '🛠', label: '副职业', panel: 'subProf' },
  { icon: '🌳', label: '技能树', panel: 'skillTree' },
  { icon: '🎴', label: '体系', panel: 'loadout' },
  { icon: '🧰', label: '合成', panel: 'craft' },
  { icon: '🎁', label: '开箱', panel: 'chest' },
  { icon: '🎖', label: '称号', panel: 'title' },
  { icon: '🏆', label: '成就', panel: 'achieve' },
  { icon: '🏛', label: '势力', panel: 'faction' },
  { icon: '🏯', label: '领地', panel: 'territory' },
  { icon: '🛡', label: '冒险团', panel: 'team' },
  { icon: '🤝', label: '队伍', panel: 'party' },
  { icon: '🌌', label: '万族', panel: 'cosmos' },
  { icon: '📖', label: '世界百科', panel: 'worldCodex' },
  { icon: '🗂', label: '世界资料库', panel: 'worldLib' },
  { icon: '📚', label: '原著WIKI', panel: 'wiki' },
  { icon: '🗺', label: '世界记录', panel: 'worldRecord' },
  { icon: '☄️', label: '混沌世界', panel: 'chaosWorld' },
  { icon: '⚔️', label: '战斗', panel: 'combatSetup' },
  { icon: '🎡', label: '乐园设施', panel: 'facilities' },
  { icon: '🔍', label: '回合洞察', panel: 'insight' },
  { icon: '🧾', label: '审计', panel: 'audit' },
  { icon: '📋', label: '任务', panel: 'misc' },
  { icon: '🧭', label: '参谋', panel: 'advisor' },
  { icon: '📡', label: '频道', panel: 'channel' },
  { icon: '👥', label: '好友', panel: 'friends' },
  { icon: '🌐', label: '联机', panel: 'mp' },
  { icon: '💬', label: '聊天室', panel: 'chatRoom' },
  { icon: '⏱', label: '游玩时长', panel: 'playtime' },
  { icon: '🛒', label: '交易行', panel: 'trade' },
  { icon: '🏪', label: '产业', panel: 'produce' },
  { icon: '🆘', label: '助战', panel: 'assist' },
  { icon: '🪦', label: '纪念丰碑', panel: 'monument' },
  { icon: '🏦', label: '账户仓库', panel: 'vault' },
  { icon: '🧩', label: '创意工坊', panel: 'workshop' },
  { icon: '💾', label: '存档', panel: 'save' },
  { icon: '🔊', label: '语音', panel: 'ttsSettings' },
  { icon: '⚙', label: '设置', panel: 'settings' },
] as const;
const shortcuts = [
  { icon: '🌍', label: '选择世界', panel: 'selectWorld' },
  { icon: '🪙', label: '钱包流水', panel: 'wallet' },
  { icon: '⚙', label: '变量模式', panel: 'settings' },
  { icon: '⚒', label: '装备强化', panel: 'enhance' },
  { icon: '🔼', label: '技能升级', panel: 'skillUp' },
  { icon: '🏟', label: '竞技场', panel: 'arena' },
  { icon: '🏪', label: '系统商店', panel: 'shop' },
  { icon: '⚖', label: '结算任务', panel: 'settleModal' },
  { icon: '♻', label: '重算变量', panel: 'revar' },
  { icon: '🌸', label: '生理周期', panel: 'training' },
] as const;
const joy = { icon: '💗', label: '欢愉宫', panel: 'joy' } as const;
const plugins = { icon: '🔌', label: '插件', panel: 'pluginTools' } as const;
const entries = [...menu, ...shortcuts, joy, plugins];
const targets = new Map<string, PanelId>(entries.map(({ label, panel }) => [label, panel]));
const internal = ['history', 'cmdk', 'showVer', 'choicesRevar', 'canonRoute'] as const;

export type PanelId = typeof entries[number]['panel'] | typeof internal[number];
export type PanelFlags = Readonly<Record<PanelId, boolean>>;
export type NavItem = { icon: string; label: string; panel: PanelId };
export type PanelAction = { type: 'show' | 'hide' | 'toggle'; id: PanelId } | { type: 'reset' };

const closed: PanelFlags = Object.freeze(Object.fromEntries(
  [...targets.values(), ...internal].map(id => [id, false]),
) as Record<PanelId, boolean>);

export function initialPanels(action?: string): PanelFlags {
  if (action === 'load') return { ...closed, save: true };
  if (settingsPage(action) || action === 'settings') return { ...closed, settings: true };
  return closed;
}

export function settingsPage(action?: string) {
  if (action === 'resource-packs' || action === 'model-tasks' || action === 'desktop-updates' || action === 'web-updates') return action;
}

export function panelReducer(state: PanelFlags, action: PanelAction): PanelFlags {
  if (action.type === 'reset') return closed;
  const flag = action.type === 'toggle' ? !state[action.id] : action.type === 'show';
  return state[action.id] === flag ? state : { ...state, [action.id]: flag };
}

const NAV_GROUPS: { name: string; members: string[] }[] = [
  { name: '记忆与社交', members: ['剧情记忆', '记忆小项', '伏笔设置', 'NPC日记', '私信', '群聊'] },
  { name: '角色', members: ['装备', '储存空间', '形象工坊', '技能', '技能树', '体系', '副职业', '称号', '成就'] },
  { name: '伙伴', members: ['NPC', '调教', '宠物/召唤物', '队伍', '冒险团', '好友'] },
  { name: '世界', members: ['任务', '参谋', '势力', '领地', '万族', '世界记录', '混沌世界', '世界百科', '世界资料库', '原著WIKI'] },
  { name: '乐园设施', members: ['战斗', '乐园设施', '合成', '开箱'] },
  { name: '社交联机', members: ['频道', '聊天室', '联机', '交易行', '产业', '助战', '游玩时长'] },
  { name: '传承', members: ['纪念丰碑', '账户仓库', '创意工坊', '存档'] },
  { name: '系统', members: ['回合洞察', '审计', '语音', '插件', '设置'] },
];
export function navTarget(label: string, mvuMode = false) {
  const panel = targets.get(label === '记忆' ? '剧情记忆' : label);
  return mvuMode && panel === 'audit' ? undefined : panel;
}

export function buildNavigation(grouped: boolean, enableJoy: boolean, enablePlugins = false, mvuMode = false) {
  const items: NavItem[] = menu.filter(item => !mvuMode || item.panel !== 'audit');
  if (enablePlugins) items.push(plugins);
  const palette: NavItem[] = [...items, ...shortcuts];
  if (enableJoy) palette.push(joy);
  if (!grouped) return { sections: [{ name: '', items }], palette };
  const rest = new Map(items.map(item => [item.label, item]));
  const sections = NAV_GROUPS.map(group => ({
    name: group.name,
    items: group.members.flatMap(name => {
      const row = rest.get(name);
      rest.delete(name);
      return row ? [row] : [];
    }),
  })).filter(group => group.items.length);
  if (rest.size) sections.push({ name: '其他', items: [...rest.values()] });
  return { sections, palette };
}

export function paletteShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'isComposing' | 'repeat' | 'altKey' | 'defaultPrevented'>) {
  return !e.defaultPrevented && !e.altKey && !e.repeat && !e.isComposing &&
    (e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K');
}
