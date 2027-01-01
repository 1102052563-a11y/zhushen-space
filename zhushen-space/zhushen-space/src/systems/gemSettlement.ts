import { ITEM_GRADES, useItems, type InventoryItem } from '../store/itemStore';
import { stabilizerCost, synthesizeGem } from './gemEngine';
import { addProduct, consumeMaterials, materialFingerprint, payManufacturing, type Material } from './manufacturingCommon';
import { runStateTransaction } from './stateTransaction';

/** 旧档宝石可能有多颗共用编号。每个槽位只占一颗。 */
export function gemMaterial(gem: InventoryItem): Material {
  if (gem.category !== '宝石' || !ITEM_GRADES.some(tier => tier === gem.gradeDesc))
    throw Error('宝石品级或类型无效，请重新选择。');
  const current = useItems.getState().items.find(it => it.id === gem.id);
  if (!current || current.addedAt !== gem.addedAt) throw Error('已选宝石发生变化，请重新选择。');
  return { itemId: gem.id, name: gem.name, gradeDesc: gem.gradeDesc, category: gem.category,
    itemFingerprint: materialFingerprint(gem), qty: 1 };
}

export function settleGemSynthesis(gems: InventoryItem[], stabilize: boolean) {
  return runStateTransaction('宝石合成', () => {
    if (gems.length !== 3 || !gems.every(gem => gem.gradeDesc === gems[0].gradeDesc))
      throw Error('合成需要三颗同品级宝石。');
    consumeMaterials(gems.map(gemMaterial), false);
    if (stabilize) payManufacturing('乐园币', -stabilizerCost(gems[0].gradeDesc), '宝石·合成稳定剂');
    const result = synthesizeGem(gems, stabilize);
    addProduct(result.gem.item);
    return result;
  });
}
