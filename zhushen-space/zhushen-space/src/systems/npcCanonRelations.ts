import { useSettings } from '../store/settingsStore';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { createRelationResolver, isRelationName, normalizeRelationName as norm } from './relationTargets';
import { getCachedDetail } from './worldDetail';
import { mainCharacterRows } from './worldDetailCodex';

// 只取明确的关系短语。使用双向都成立的称谓，避免把“某人之兄”反写成对方是哥哥。
const labels: Record<string, string> = {
  父: '亲子', 母: '亲子', 子: '亲子', 女: '亲子', 父亲: '亲子', 母亲: '亲子', 儿子: '亲子', 女儿: '亲子',
  兄: '手足', 弟: '手足', 姐: '手足', 妹: '手足', 兄妹: '兄妹', 兄弟: '兄弟', 姐妹: '姐妹', 姐弟: '姐弟',
  兄与监护人: '手足', 义兄弟: '结义兄弟', 师: '师徒', 老师: '师徒', 师父: '师徒', 恩师: '师徒', 徒: '师徒',
  徒弟: '师徒', 弟子: '师徒', 学生: '师徒', 同门: '同门', 挚友: '挚友', 青梅竹马: '青梅竹马',
  羁绊核心: '深厚羁绊', 伙伴: '伙伴', 同伴: '同伴', 战友: '战友', 宿敌: '宿敌', 亦敌亦友: '亦敌亦友',
};
const phrase = new RegExp('^与?(.+?)(?:的|之|是|为|[：:])?(' + Object.keys(labels).join('|') + ')$', 'u');

/** 模型漏掉原著关系时，尝试从本世界的「主要人物」关系栏恢复明确的直接关系。
 * 不扫描剧情、弧光或伏笔，不从同场、同姓、同组织推断关系。 */
export function canonTies(plot: string, name: string, player: string): string[] {
  const people = mainCharacterRows(plot).filter(row => isRelationName(row.name));
  const matches = people.filter(row => norm(row.name) === norm(name));
  if (matches.length !== 1) return [];
  const self = matches[0];
  // 常见省略写法有姓氏省略和带间隔点的译名只写名字，两者都必须唯一。
  function find(target: string) {
    const key = norm(target);
    if (key.length < 2) return;
    const hits = people.filter(p => norm(p.name).endsWith(key) || norm(p.name.split(/[·•・]/)[0]) === key);
    if (hits.length === 1) return hits[0];
  }
  const ties = new Map<string, string>();
  for (const row of people) {
    const text = /(?:^|[｜|])\s*(?:立场)?关系[：:]([^｜|]+)/u.exec(row.body)?.[1];
    if (!text) continue;
    for (const part of text.split(/[、；;。，,]/)) {
      if (/未来|将来|后来|最终|之后|后为|可能|若|假如|一旦|尚未|并非|不是|曾是|→/.test(part)) continue;
      const match = phrase.exec(part.trim());
      if (!match) continue;
      const label = labels[match[2]];
      const single = find(match[1]);
      const targets = single ? [single] : match[1].split(/[与／/·]/).map(find);
      // 斜线列举的人名可逐个确认。间隔点可能属于完整译名，“与”前面也可能是修饰语。
      if (!/[／/]/.test(match[1]) && targets.some(target => !target)) continue;
      for (const target of targets) {
        if (!target || target === row) continue;
        const other = row === self ? target : target === self ? row : undefined;
        if (other && norm(other.name) !== norm(player) && !ties.has(other.name)) ties.set(other.name, label);
      }
    }
  }
  return [...ties].slice(0, 4).map(([target, label]) => target + ':' + label);
}

export function firstNpcRelations(world: string, name: string, original: string) {
  if (!world || !name || useSettings.getState().worldDetailInject?.mode === 'off') return original;
  const detail = getCachedDetail(world);
  if (!detail || !norm(world).includes(norm(detail.name))) return original;
  const player = usePlayer.getState().profile.name;
  const resolve = createRelationResolver(Object.values(useNpc.getState().npcs), player);
  const source = { worldName: world };
  // 若已经列出未建档的人物，沿用模型按本局时间线整理的关系。
  // 只写了主角或已有档案时才补漏，不干预已登场角色之间的剧情变化。
  for (const part of original.split(/[;；\n]/)) {
    if (part.trim() && !resolve(part.split(/[:：]/)[0], source)) return original;
  }
  let result = original;
  for (const tie of canonTies(detail.plot, name, player)) {
    if (resolve(tie.split(':')[0], source)) continue;
    const next = result ? result + ';' + tie : tie;
    if (next.length <= 240) result = next;
  }
  return result;
}
