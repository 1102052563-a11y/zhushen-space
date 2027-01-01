import { companionProfile } from './privateArchive';
import { useCanonRoute } from '../store/canonRouteStore';
import { useCharacters } from '../store/characterStore';
import { useGame } from '../store/gameStore';
import { asText, useItems } from '../store/itemStore';
import { useMp } from '../store/multiplayerStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { realmIdentity } from './realmIdentity';
import { supportsVariableMode, useNextGameVariableMode } from '../store/variableMode';
import { ATTR_MAX, ATTRS, startingQuantity, type CreationData } from './characterCreation';
import { buildOpening } from './creationOpening';
import { playerCombatStats } from './combatStats';

export { buildOpening };

/** 模板和模型可能返回复合字段。先把不可信的输入转为可写入的开局数据，再允许旧局清理。 */
export function prepareCreation(data: CreationData, customOpening?: string) {
  const points = ATTRS.map(({ key }) => data.attrs[key]);
  if (points.some(n => !Number.isInteger(n) || n < 0 || n > ATTR_MAX) || points.reduce((a, b) => a + b, 0) > data.points)
    throw Error('属性点无效，请返回修改。');
  // 旧档还未清理，当前存档的变量模式可能与下一局不同。
  const mvu = useNextGameVariableMode.getState().mode === 'mvu' && supportsVariableMode(useMp.getState().status);
  const opening = buildOpening(data, customOpening, mvu);
  if (!opening.trim()) throw Error('开场白替换后为空，请填写对应的角色资料，或修改自定义开场白。');

  function entries(input: unknown[] | undefined, label: string) {
    return (input ?? []).map((raw, i) => {
      if (!raw || typeof raw !== 'object' || !('name' in raw) || typeof raw.name !== 'string' || !raw.name.trim())
        throw Error(label + '第 ' + (i + 1) + ' 项名称无效，请返回修改并移除或重新生成。');
      const entry = label === '随行人物' ? companionProfile(raw as Record<string, unknown>, false) : raw;
      return Object.fromEntries(Object.entries(entry).map(([key, value]) =>
        [key, label === '随行人物' && key === 'privateArchive' ? value : asText(value)]));
    });
  }
  const prepared = {
    ...data, attrs: { ...data.attrs },
    startItems: entries(data.startItems, '携带物品'),
    companions: entries(data.companions, '随行人物'),
  };
  return { opening, initialize: (complete: () => void) => initializeCreation(prepared, complete, !!customOpening?.trim()) };
}

function writeProfile(d: CreationData, location?: string) {
  usePlayer.getState().setProfile({
    name: d.name,
    gender: d.gender || undefined,      // 性别（开局设定，生图据此强制 1boy/1girl）
    race: d.race || undefined,          // 种族（开局设定）
    raceDetail: d.raceDetail || undefined,   // 种族详情（自由文本）
    personality: d.personality || undefined,           // 性格特质（简短）
    personalityDetail: d.personalityDetail || undefined,   // 性格详细描述（主角面板点击查看 + 注入 AI 上下文）
    homeParadise: d.paradise,
    ...(location ? { location } : {}),
    preParadiseJob: d.prevProfession,   // 主角背景=入园前职业（开局设定）
    contractorId: d.contractId,         // 契约者ID（开局设定，可留空）
    baseAppearance: d.appearance || undefined,   // 基底外观（不可变，生图始终包含）
    appearance: d.appearance || '',     // 初始外观=基底外观（之后随剧情演化）
    attrs: { ...d.attrs },
    background: `【开局设定】所属乐园：${d.paradise}｜游戏难度：${d.difficulty}（${d.points}属性点）｜性别：${d.gender || '未知'}｜种族：${d.race || '人类'}${d.raceDetail ? `（${d.raceDetail}）` : ''}｜年龄：${d.age || '未知'}｜性格：${d.personality || '—'}｜主角背景：${d.prevProfession || '普通人'}`,
  });
}

function fillVitals(talent: ReturnType<typeof startingTalent>) {
  const game = useGame.getState();
  const { profile } = usePlayer.getState();
  const { maxHp: hp, maxEp: ep } = playerCombatStats(profile, [], [], talent ? [talent] : []);
  game.setPlayerField('maxHp', hp);
  game.setPlayerField('hp', hp);
  game.setPlayerField('maxMp', ep);
  game.setPlayerField('mp', ep);
}

function startingTalent(d: CreationData) {
  if (!d.talentName) return;
  return {
    name: d.talentName,
    desc: d.talentDesc?.trim() || d.talentEffect,
    effect: d.talentEffect,
    rarity: d.talentRarity?.trim() || 'C',
    category: d.talentCategory?.trim() || '特殊异能类',
    level: d.talentLevel?.trim() || undefined,
    source: d.talentSource?.trim() || '开局自带',
    attrBonus: d.talentAttrBonus?.trim() || undefined,
  };
}

function addStartingItems(d: CreationData) {
  if (!Array.isArray(d.startItems) || !d.startItems.length) return;
  const items = useItems.getState();
  for (const raw of d.startItems) {
    if (!raw?.name) continue;
    items.addItem({
      name: String(raw.name).slice(0, 40), category: raw.category || '其他物品', gradeDesc: raw.gradeDesc || raw.grade || '白色',
      subType: raw.subType, combatStat: raw.combatStat ?? raw.attack ?? raw.defense, durability: raw.durability,
      requirement: raw.requirement, affix: raw.affix, score: raw.score != null ? String(raw.score) : undefined,
      effect: raw.effect || '', intro: raw.intro, appearance: raw.appearance,
      killCount: raw.killCount != null ? String(raw.killCount) : undefined,
      quantity: startingQuantity(raw.quantity), equipped: false, tags: ['开局携带'], acquisition: '开局携带',
    });
  }
}

function addCompanions(d: CreationData, completeCompanions: () => void) {
  if (!Array.isArray(d.companions) || !d.companions.length) return;
  const npc = useNpc.getState();
  for (const c of d.companions) {
    if (!c?.name) continue;
    npc.createCompanion({
      bodyType: c.bodyType, privateArchive: c.privateArchive,
      name: c.name, tag: c.tag || c.npcTag || '随从', realm: c.realm, profession: c.profession,
      gender: c.gender, age: c.age != null ? String(c.age) : undefined, personality: c.personality,
      background: c.background, appearance: c.appearance, strength: c.strength || c.bioStrength, selfNarration: c.selfNarration,
    });
  }
  // 等所有随从入队后统一补六维、幸运和血蓝上限。补全失败时仍可开局。
  try { completeCompanions(); } catch { /* 保留已建档的随从 */ }
}

/** 旧局清理完成后写入新角色。首轮正文会读到完整的档案、天赋、背包和队伍。 */
export function initializeCreation(d: CreationData, completeCompanions: () => void, customOpening = false): void {
  // 自定义开场保留其落点和首轮建档方式。内置开场出现在接引大厅，结算后才回居所。
  const home = realmIdentity(d.paradise);
  writeProfile(d, customOpening ? undefined : home.name + '·' + home.hall);
  if (!customOpening) useMisc.getState().setTime({ worldName: home.name });
  if (d.canonRoute) {
    const route = useCanonRoute.getState();
    route.setEnabled(true);
    route.enterStation(0);
  }
  const talent = startingTalent(d);
  fillVitals(talent);
  if (talent) useCharacters.getState().addTrait('B1', talent);
  addStartingItems(d);
  addCompanions(d, completeCompanions);
}
