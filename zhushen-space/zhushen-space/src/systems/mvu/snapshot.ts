import { useSettings } from '../../store/settingsStore';
import { addNativeFields } from './nativeFields';
import { useItems } from '../../store/itemStore';
import { panelSummary } from '../panelHistory';
import { buildFactions } from './factions';
import { buildTrades } from './trades';
import { buildCast } from './cast';
import { playerStatusView } from './castRows';
import { buildMvuGameData } from './game';
import { buildGear } from './gear';
import { buildHero } from './hero';
import { buildHonors } from './honors';
import { buildProfessions } from './professions';
import { buildQuests } from './quests';
import { buildResources } from './resources';
import { buildWorld } from './world';

/** 提示词、宏与插件读取同一张变量表。各模块保留自己的字段边界，结算时分别校验。 */
export function buildMvuSnapshot(input = '', native = useSettings.getState().mvuGuardMode === 'native') {
  const base = buildMvuGameData(input);
  const hero = buildHero();
  const honors = buildHonors();
  const statuses = { data: playerStatusView(), rules: [
    '  限时状态:', '    type: object', '    check:',
    '      - 按主角已有状态编号更新，明确消失时只把解除改为 true。时长改动从本轮重新计时，只改时长，起始与到期由客户端计算，禁止写下划线开头的字段或战斗引擎字段。',
    '      - 仅向 /限时状态/- 插入，必填名称、时长（如 3回合 或 30分钟）。补全类型、表情、效果、描述、来源、倾向（buff、debuff、neutral）、标签数组、属性加成（中文六维名到整数的对象）。',
  ].join('\n') };
  const gear = buildGear(input);
  const professions = buildProfessions(input);
  const cast = buildCast(input);
  const resources = buildResources();
  const quests = buildQuests(input);
  const world = buildWorld(input);
  const factions = buildFactions();
  const parts = [base, factions, hero, statuses, gear, honors, professions, cast, resources, quests, world, buildTrades()];
  const data: Record<string, unknown> = {};
  for (const section of parts) for (const [key, value] of Object.entries(section.data)) {
    if (Object.hasOwn(data, key)) throw Error('MVU 变量分组重复，' + key);
    data[key] = value;
  }
  const notes = panelSummary(useItems.getState().panelEvents);
  if (notes) data._面板已结算 = notes;
  if (native) addNativeFields(data);
  return {
    input, factions: factions.data,
    data, rules: parts.map(part => part.rules.trimEnd()).join('\n'),
    base: base.data, hero: hero.data, statuses: statuses.data, honors: honors.data, gear: gear.data,
    cast: cast.data, resources: resources.data, professions: professions.data, quests: quests.data, world: world.data,
  };
}
