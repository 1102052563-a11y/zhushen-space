import { useGame } from '../store/gameStore';
import type { InventoryItem } from '../store/itemStore';
import { isLockedKey, lkItemField, lkPlayerAttr, lkPlayerField } from '../store/lockStore';
import { usePlayer, type PlayerAttrs } from '../store/playerStore';
import { alchemyFormula } from './alchemyCatalog';
import type { AlchemyState } from './alchemyTypes';
import { attrCapForTier, realAttrMult } from './derivedStats';
import { playerMaxHp } from './playerVitals';

const second = '上古秘药·可再饮普通';
const valid = (x: number) => Number.isSafeInteger(x) && x >= 0;
const advanced = (review?: string) => ['完美', '奇迹', '巅峰'].includes(review ?? '');
const plants: Record<string, Partial<PlayerAttrs>> = {
  '活力药液': { con: 2 },
  '圣痕药剂': { str: 1, agi: 1 },
  '黎明之焰': { str: 3, con: 3 },
};

/** 预览与确认走同一套身份、服用史和收益上限判定。旧档缺少资格信息时保留成品。 */
export function doseBlock(item: InventoryItem, s: AlchemyState): string {
  const p = item.alchemy;
  if (s.version !== 1 || !(s.original || s.apprentice || s.pharmacy) || !p?.batch ||
      item.quantity !== 1 || s.batches[p.batch] !== p.id ||
      alchemyFormula(p.id)?.use !== '永久') return '仅限已认证的永久增益药剂';
  if (item.locked || item.archived || item.equipped || isLockedKey(lkItemField(item.id, 'quantity'))) return '成品已锁定或不在可用背包中';
  const { id, review } = p;
  const count = s.doses[id] ?? 0;
  const g = useGame.getState().player;
  if (!Number.isFinite(g.hp) || g.hp <= 0) return '须由存活的受用者使用';
  if (count !== 0) {
    if (id !== '上古秘药' || count !== 1 || !s.flags.includes(second)) return '已服用，不能重复获得永久增益';
    if (review !== '合格' && review !== '普通') return '第二瓶上古秘药仅限普通合格品';
  }

  const profile = usePlayer.getState().profile;
  const { attrs, realAttrs, level, tier } = profile;
  const cap = attrCapForTier(tier, level);
  const awake = realAttrMult(tier, level) > 1;
  const real = (key: keyof PlayerAttrs) => {
    const n = attrs?.[key], direct = realAttrs?.[key] ?? 0;
    return valid(n) && valid(direct) ? n + direct : NaN;
  };
  const plant = plants[id];
  const fields = id === '海洋原液' ? ['maxSan'] : id === '上古秘药' ? ['def', 'maxHp'] :
    id === '生命特性·01号' ? ['maxHp', 'maxMp', 'realAttrs'] :
    id === '太阳秘药' || id === '圣痕药剂' ? ['maxHp'] : [];
  if (fields.some(f => isLockedKey(lkPlayerField(f)))) return '增益目标已锁定，成品已保留';
  if (plant) {
    if (awake) return '已觉醒真实属性，此方仅适用于普通属性阶段';
    const keys = Object.keys(plant) as (keyof PlayerAttrs)[];
    if (keys.some(k => isLockedKey(lkPlayerAttr(k)))) return '受用属性已锁定，成品已保留';
    const limit = id === '黎明之焰' ? 50 : 20;
    if (keys.some(k => !valid(attrs?.[k]))) return '缺少普通属性数据';
    if (keys.some(k => attrs[k] >= limit)) return '所需普通属性须低于 ' + limit;
    if (keys.some(k => attrs[k] + plant[k]! > cap)) return '增益会超过本阶属性上限，请保留成品';
    if (id === '圣痕药剂') {
      const hp = playerMaxHp();
      if (!Number.isFinite(hp) || hp < 1 || hp > 800) return '圣痕药剂要求生命上限不超过 800';
    }
    return '';
  }
  switch (id) {
    case '生命特性·01号': {
      if (isLockedKey(lkPlayerAttr('con'))) return '体力已锁定，成品已保留';
      if (!awake || !valid(real('con'))) return '未觉醒真实体力或缺少属性记录';
      if (real('con') >= 180) return '真实体力须低于 180';
      if (real('con') + 2 > cap) return '真实体力增益会超过本阶上限';
      if (!profile.race?.trim()) return '请先在角色档案确认种族，成品已保留';
      if (/死灵|亡灵|生命质变|不死族|巫妖|僵尸|丧尸|骷髅|幽魂/.test(
        [profile.race, profile.raceDetail, profile.profession].join(' '))) return '死灵系和生命质变系禁用';
      return '';
    }
    case '海洋原液': {
      const values = (['str', 'agi', 'con', 'int', 'cha'] as const).map(real);
      if (!awake || !values.every(valid)) return '未觉醒真实属性或缺少属性记录';
      if (Math.max(...values) >= 200) return '真实属性须低于 200';
      return valid(g.maxSan) && valid(g.maxSan + 10) ? '' : '缺少理智上限记录';
    }
    case '上古秘药':
      return valid(g.def) && valid(g.def + 6) ? '' : '缺少永久防御记录';
    case '太阳秘药':
    case '灵魂秘药':
      return '';
    default:
      return '此方尚无对应的永久收益记录，成品已保留';
  }
}

/**
 * 调用方在同一面板事务内处理批次扣货与保存草稿。
 * 这里只改受用者的常驻数据，生命和法力的额外上限由 combatStats 读取服药次数，
 * 不写临时状态，不给回复、不补第二张图纸。
 */
export function applyDose(item: InventoryItem, s: AlchemyState): string {
  const blocked = doseBlock(item, s);
  if (blocked) throw Error(blocked);
  const { id, review } = item.alchemy!;
  const player = usePlayer.getState();
  const g = useGame.getState();
  const plant = plants[id];
  let result: string;
  if (plant) {
    const attrs = { ...player.profile.attrs };
    for (const k of Object.keys(plant) as (keyof PlayerAttrs)[]) attrs[k] += plant[k]!;
    player.setProfile({ attrs });
    result = id === '活力药液' ? '体力 +2' :
      id === '圣痕药剂' ? '力量、敏捷各 +1，生命上限 +100' : '力量、体力各 +3';
  } else {
    switch (id) {
      case '生命特性·01号': {
        const realAttrs = player.profile.realAttrs;
        player.setProfile({ realAttrs: { ...realAttrs, con: (realAttrs?.con ?? 0) + 2 } });
        result = '真实体力 +2，额外生命上限 +1000、法力上限 +400';
        break;
      }
      case '海洋原液':
        g.setPlayerField('maxSan', g.player.maxSan + 10);
        result = '精神韧性增强，理智上限 +10';
        break;
      case '上古秘药':
        g.setPlayerField('def', g.player.def + 6);
        result = '物理防御 +6，生命上限 +2500';
        if (!s.doses[id] && advanced(review)) {
          if (!s.flags.includes(second)) s.flags.push(second);
          result += '，可再饮一瓶普通合格品';
        } else {
          s.flags = s.flags.filter(f => f !== second);
        }
        break;
      case '太阳秘药':
        if (review === '巅峰' && !s.flags.includes('太阳秘药·巅峰')) s.flags.push('太阳秘药·巅峰');
        result = '生命上限 +' + (review === '巅峰' ? 11 : 6) + '%，火系减伤 8%';
        break;
      case '灵魂秘药':
        result = '战斗灵魂强度 +130';
        break;
      default:
        throw Error('没有可结算的永久药效');
    }
  }
  s.doses[id] = (s.doses[id] ?? 0) + 1;
  return id + ' · ' + result;
}
