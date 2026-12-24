import { useOutfits } from '../../store/outfitStore';
import { useResource, type CustomResource } from '../../store/resourceStore';
import { playerResourceMax } from '../playerVitals';
import { powerContext, powerProtectedResource } from '../powerSystem';
import { check, edits, line, number, record, same, type Data } from './heroFields';

function resourceView(r: CustomResource) {
  const max = playerResourceMax(r);
  return { 名称: r.name, 当前值: Math.min(Math.max(r.cur, 0), max), 上限: max, 说明: r.desc ?? '',
    ...(powerProtectedResource(r.id) ? { _当前值只读: true } : {}),
    _固定上限: r.max ?? null, _计算公式: structuredClone(r.maxFormula ?? {}), _颜色: r.color ?? '',
    _战斗规则: structuredClone(r.combat ?? {}) };
}
function outfitView(w: ReturnType<typeof useOutfits.getState>['byChar'][string]) {
  return { 当前编号: w.activeId, _自动每日: !!w.autoDaily, _随机池: [...(w.randomPool ?? [])],
    _衣柜: Object.fromEntries(w.outfits.map(o => [o.id, { 名称: o.name, 描述: o.desc, 场景: o.tags,
      生图标签: o.imageTags, 有参考图: !!o.hasImage, 创建时间: o.createdAt }])) };
}

/** 只有玩家已定义并允许注入的资源条、当前参与者的衣柜出现在正文。 */
export function buildResources(cast: Data) {
  const visible = new Set(['B1', ...Object.keys(record(cast.在场NPC)), ...Object.keys(record(cast.宠物))]);
  const rows = useResource.getState().resources.filter(r => r.inject !== false);
  const power = powerContext();
  const data = {
    ...(power ? { _力量体系: power } : {}),
    能量条: Object.fromEntries(rows.map(r => [r.id, resourceView(r)])),
    穿搭: Object.fromEntries(Object.entries(useOutfits.getState().byChar).filter(([id]) => visible.has(id)).map(([id, w]) => [id, outfitView(w)])),
  };
  const rules = [
    '  能量条:', '    type: object', '    check:',
    '      - 开局沿用玩家定义的资源和初值，不新建、不自动回满。按说明核对本轮累计获得、消耗与恢复，用 replace /能量条/编号/当前值 写最终整数，范围 0 至上限。已由战斗结算的变动不重复扣加，不与主角法力混用。',
    ...(power || Object.values(data.能量条).some(row => row._当前值只读)
      ? ['      - _力量体系和标有 _当前值只读 的能量条由前端结算。只叙述表现，不写入，不把形态重新登记为限时状态或永久属性。']
      : []),
    '  穿搭:', '    type: object', '    check:',
    '      - 仅实际换上已登记的套装时 replace /穿搭/角色编号/当前编号，值用本人衣柜内的穿搭编号。空串表示取消指定、跟随装备。外貌描写、装备穿脱与衣柜相互独立，衣柜资料只读。',
  ].join('\n');
  return { data, rules };
}

export function planResources(before: Data, after: Data, skips: string[] = []) {
  check(before._力量体系 === after._力量体系, '力量体系由前端维护');
  const validate: (() => void)[] = [];
  const changes: (() => void)[] = [];
  for (const { id, old, changes: patch } of edits(before.能量条, after.能量条)) {
    check(Object.keys(patch).every(k => k === '当前值'), '能量条定义只读');
    const matching = () => useResource.getState().resources.filter(r => r.id === id);
    const source = matching();
    check(source.length === 1 && source[0].inject !== false && same(resourceView(source[0]), old), '能量条已变更或编号重复');
    if (old._当前值只读 === true) {
      check(typeof patch.当前值 === 'number' && Number.isSafeInteger(patch.当前值), '能量条当前值应为整数');
      skips.push('能量条 ' + id + ' 由本地规则结算，已跳过当前值更新');
      continue;
    }
    const amount = number(patch.当前值, id + '当前值', 0, old.上限 as number);
    validate.push(() => {
      const rows = matching();
      check(rows.length === 1 && rows[0] === source[0] && !powerProtectedResource(id) &&
        amount <= playerResourceMax(rows[0]), '能量条已变更或超过上限');
    });
    changes.push(() => useResource.getState().setCur(id, amount));
  }
  for (const { id, old, changes: patch } of edits(before.穿搭, after.穿搭)) {
    check(Object.keys(patch).every(k => k === '当前编号'), '衣柜只读');
    const target = line(patch.当前编号, '穿搭编号');
    check(!target || Object.hasOwn(record(old._衣柜), target), '穿搭不属于该角色');
    const wardrobe = useOutfits.getState().byChar[id];
    check(wardrobe && same(outfitView(wardrobe), old) && (!target || wardrobe.outfits.filter(o => o.id === target).length === 1),
      '衣柜已变更或编号重复');
    validate.push(() => check(useOutfits.getState().byChar[id] === wardrobe, '穿搭已变更，不能覆盖新选择'));
    changes.push(() => useOutfits.getState().setActive(id, target));
  }
  return () => {
    validate.forEach(test => test());
    changes.forEach(write => write());
  };
}
