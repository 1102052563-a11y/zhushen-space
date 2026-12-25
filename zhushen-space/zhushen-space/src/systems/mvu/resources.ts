import { useOutfits } from '../../store/outfitStore';
import { useResource, type CustomResource } from '../../store/resourceStore';
import { playerResourceMax } from '../playerVitals';
import { onlinePowerBlocked, powerContext, powerProtectedResource } from '../powerSystem';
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
    '      - 沿用已有资源和初值，只用 replace /能量条/编号/当前值 写本轮最终整数（0 至上限）。不新建、不自动回满。上限随配置和六维计算，不能直改。战斗已结算的变动不重复扣加，不与主角法力混用。',
    ...(power || Object.values(data.能量条).some(row => row._当前值只读)
      ? ['      - _力量体系和标有 _当前值只读 的能量条由前端结算。只叙述表现，不写入，不把形态重新登记为限时状态或永久属性。']
      : []),
    '  穿搭:', '    type: object', '    check:',
    '      - 仅实际换上已登记的套装时 replace /穿搭/角色编号/当前编号，值用本人衣柜内的穿搭编号。空串表示取消指定、跟随装备。外貌描写、装备穿脱与衣柜相互独立，衣柜资料只读。',
  ].join('\n');
  return { data, rules };
}

/** 形态自带冷却、转化和消耗机制。同名状态会绕过解除时间，还可能使六维重复生效。 */
export function verifyMvuPowerStatus(change: Data) {
  const power = useResource.getState().power;
  if (!power?.enabled || onlinePowerBlocked() || !Array.isArray(change.新增限时状态)) return;
  const names = new Set(power.forms.map(f => f.name.trim()).filter(Boolean));
  for (const row of change.新增限时状态) {
    const name = row && typeof row === 'object' && Reflect.get(row, '名称');
    check(typeof name !== 'string' || !names.has(name.trim()), '该形态由力量体系结算，不重复登记限时状态');
  }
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
      check(rows.length === 1 && rows[0] === source[0] && !powerProtectedResource(id), '能量条已变更或由本地规则接管');
    });
    changes.push(() => {
      // 请求值已经过行动前上限校验。同期解除限时加成后只向下封顶，提升上限不能据此补满。
      const max = playerResourceMax(source[0]);
      check(Number.isSafeInteger(max) && max >= 1, '能量条新上限无效');
      if (amount > max) skips.push('能量条 ' + id + ' 本轮上限降低，当前值按新上限 ' + max + ' 结算');
      useResource.getState().setCur(id, Math.min(max, amount));
    });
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
