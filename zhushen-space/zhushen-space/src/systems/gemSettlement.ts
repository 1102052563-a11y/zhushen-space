import { ITEM_GRADES, MAX_SOCKETS, socketsOf, useItems, type InventoryItem, type SocketedGem } from '../store/itemStore';
import { applyGemsToEffect, drillCost, drillRate, gemEffectBlocks, gemFitsSlot, gemFromItem, itemFromGem, mountPrice,
  SHATTER_CHANCE, stabilizerCost, synthesizeGem, type GeneratedGem } from './gemEngine';
import { assertEquipmentCurrent, splitEquipmentUnit } from './equipmentSettlement';
import { addProduct, consumeMaterials, materialFingerprint, payManufacturing, type Material } from './manufacturingCommon';
import { runStateTransaction } from './stateTransaction';

/** 旧档宝石可能有多颗共用编号。每个槽位只占一颗。 */
export function gemMaterial(gem: InventoryItem, allowAlias = false): Material {
  const knownGrade = ITEM_GRADES.some(tier => tier === gem.gradeDesc) ||
    allowAlias && /^(白|绿|蓝|紫|暗紫|金|传说|史诗|圣灵|不朽)$/.test(gem.gradeDesc);
  if (gem.category !== '宝石' || !knownGrade || !gem.name?.trim() || typeof gem.effect !== 'string')
    throw Error('宝石品级或类型无效，请重新选择。');
  const current = useItems.getState().items.find(it => it.id === gem.id);
  if (!current || current !== gem) throw Error('已选宝石发生变化，请重新选择。');
  return { itemId: gem.id, name: gem.name, gradeDesc: gem.gradeDesc, category: gem.category,
    itemFingerprint: materialFingerprint(gem), qty: 1 };
}

export function settleGemSynthesis(gems: InventoryItem[], stabilize: boolean) {
  return runStateTransaction('宝石合成', () => {
    if (gems.length !== 3 || !gems.every(gem => gem.gradeDesc === gems[0].gradeDesc))
      throw Error('合成需要三颗同品级宝石。');
    if (gems[0].gradeDesc===ITEM_GRADES.at(-1)) throw Error('最高品级不能再升档，未扣除宝石。');
    if (gems.some(gem => gem.jewel)) throw Error('工艺石请改用宝石工坊的合成工单，以免误失切面和履历。');
    consumeMaterials(gems.map(gem => gemMaterial(gem)), false);
    if (stabilize) payManufacturing('乐园币', -stabilizerCost(gems[0].gradeDesc), '宝石·合成稳定剂');
    const result = synthesizeGem(gems, stabilize);
    addProduct(result.gem.item);
    return result;
  });
}

export function settleGemPurchase(offer: GeneratedGem) {
  return runStateTransaction('宝石购买', () => {
    if (offer.item.category !== '宝石' || offer.item.quantity !== 1 || offer.price <= 0)
      throw Error('宝石商品有误，请重新选择。');
    payManufacturing('乐园币', -offer.price, '宝石·购买 ' + offer.item.name);
    addProduct(offer.item);
  });
}

function mounted(equip: InventoryItem) {
  assertEquipmentCurrent(equip);
  const gems = equip.gems ?? [];
  const count = socketsOf(equip);
  if (!['武器', '防具', '饰品'].includes(equip.category) || !Array.isArray(gems) ||
      !Number.isSafeInteger(count) || count < 0 || gems.length > MAX_SOCKETS)
    throw Error('装备或镶嵌孔位异常，请重新核对。');
  return gems;
}

export function saveMounts(item: InventoryItem, gems: SocketedGem[]) {
  assertEquipmentCurrent(item);
  // 配列依附于同件装备上的三枚实物。任何入口拆散时都解除，专用主石还原常态。
  if (gems.some(g => g.jewelArray)) gems = gems.map(g => {
    if (!g.jewelArray || g.jewelArray.units.every(uid => gems.some(x => x.jewel?.uid === uid))) return g;
    return { ...g, jewelArray: undefined };
  });
  if (gems.some(g => g.jewel?.effect === 'm4' && !g.jewelArray)) gems = gems.map(g => {
    if (g.jewel?.effect !== 'm4' || g.jewelArray) return g;
    return { ...g, statText: g.jewel.normal ?? g.statText, jewel: { ...g.jewel, face: 'normal', facet: undefined } };
  });
  const effect = applyGemsToEffect(item.effect, gems);
  useItems.getState().updateItem(item.id, { gems, effect });
  const current = useItems.getState().items.find(it => it.id === item.id);
  if (!current || current.gems !== gems || current.effect !== effect)
    throw Error('宝石孔位写入失败，已撤销本次操作。');
}

export function settleGemSocket(equip: InventoryItem, gem: InventoryItem) {
  return runStateTransaction('宝石镶嵌', () => {
    const gems = mounted(equip);
    if (gems.length >= socketsOf(equip)) throw Error('宝石孔位已满，请先打孔。');
    if (!gemFitsSlot(equip.category, gem.gemSlot)) throw Error('该宝石只能镶嵌于' + gem.gemSlot + '。');
    if (!equip.gems && gemEffectBlocks(equip.effect).length)
      throw Error('旧装备仅有加成文字，缺少原宝石记录，无法安全覆盖。');
    const input = gemMaterial(gem, true);
    const unit = splitEquipmentUnit(equip);
    consumeMaterials([input], false);
    saveMounts(unit, [...gems, gemFromItem(gem)]);
  });
}

/** 用原装备快照和槽位共同确认目标，不能按宝石名或来源编号删除整组。 */
export function settleGemRemoval(equip: InventoryItem, index: number, safe: boolean, rng = Math.random) {
  return runStateTransaction('宝石取出', () => {
    const gems = mounted(equip);
    const gem = gems[index];
    if (!Number.isSafeInteger(index) || !gem) throw Error('所选宝石槽位已变化，请重新选择。');
    const product = itemFromGem(gem);
    if (safe && mountPrice(gem)) payManufacturing('乐园币', -mountPrice(gem), '宝石·无损剥离 ' + gem.name);
    const unit = splitEquipmentUnit(equip);
    const shattered = !safe && rng() < SHATTER_CHANCE;
    saveMounts(unit, gems.filter((_, i) => i !== index));
    if (!shattered) addProduct(safe ? product : { ...product, acquisition: '普通剥离' });
    return { name: gem.name, shattered };
  });
}

export function settleGemDrill(equip: InventoryItem, rng = Math.random) {
  return runStateTransaction('宝石打孔', () => {
    const gems = mounted(equip);
    const count = socketsOf(equip);
    if (count >= MAX_SOCKETS || gems.length > count) throw Error('装备孔位已达上限或异常。');
    payManufacturing('乐园币', -drillCost(count), '宝石·打孔石扩孔');
    if (rng() >= drillRate(count)) return false;
    const unit = splitEquipmentUnit(equip);
    useItems.getState().updateItem(unit.id, { sockets: count + 1 });
    if (useItems.getState().items.find(it => it.id === unit.id)?.sockets !== count + 1)
      throw Error('宝石打孔未生效，已撤销本次操作。');
    return true;
  });
}
