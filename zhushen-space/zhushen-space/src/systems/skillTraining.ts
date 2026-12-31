import { useCharacters, type Skill, type Trait } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { subProfMastery, SUBPROF_MASTERY_PER_SKILLPOINT, useSubProfTree } from '../store/subProfTreeStore';
import { runStateTransaction } from './stateTransaction';
import { reviewProduct } from './manufacturingReview';
import { acquiredMiefa } from '../store/skillTreeStore';
import { lingyingEffect, LINGYING_DESC, miefaSkillBlock, recordedLevel } from './miefaTree';
import { recordPanelFact } from './panelHistory';
import { levelUpCoinCost, masteryCoinCost, parseLevelNum, rarityIndex, rarityUpCoinCost } from './skillUpgrade';

type Pay = 'coin' | 'points';
type Input = {
  entry: Skill | Trait; ownerId: string; isTalent: boolean; points: number;
  mode: 'normal' | 'golden'; pay: Pay;
};

function payWallet(kind: '技能点' | '黄金技能点' | '乐园币', amount: number, reason: string) {
  const wallet = useItems.getState();
  const before = wallet.currency[kind];
  if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isFinite(before) || before < amount)
    throw Error(kind + '不足，已取消操作');
  wallet.adjustCurrency(kind, -amount, reason, true);
  if (useItems.getState().currency[kind] !== before - amount) throw Error(kind + '扣除未完成');
}

// AI 只负责生成条目。提交时重新核对同一角色、同一技能和可用点数，读档或重复返回不会再次收费。
export function settleSkillUpgrade(input: Input, result: Record<string, unknown>) {
  try {
    const applied = commitSkillUpgrade(input, result);
    const currency = input.pay === 'coin' ? '乐园币' : input.mode === 'golden' ? '黄金技能点' : input.ownerId === 'B1' ? '技能点' : '随从技能点';
    reviewProduct(result, `已复核升级对象，${currency}已扣除，${input.mode === 'normal' ? '等级' : '品级'}变更已写入。`);
    return applied;
  } catch (error) {
    reviewProduct(result, '升级结算未完成，本次操作未生效。');
    throw error;
  }
}

function commitSkillUpgrade(input: Input, result: Record<string, unknown>) {
  const { entry, ownerId, isTalent, points, mode, pay } = input;
  const kind = isTalent ? '天赋' : '技能';
  const source = kind + '升级';
  return runStateTransaction(source, () => {
    const chars = useCharacters.getState();
    const owner = chars.characters[ownerId];
    const npc = ownerId === 'B1' ? undefined : useNpc.getState().npcs[ownerId];
    const id = (entry as Skill).id;
    const matches = () => {
      const row = useCharacters.getState().characters[ownerId];
      return isTalent ? row?.traits.filter(t => t.name === entry.name) : row?.skills.filter(s => s.id === id);
    };
    const targets = matches();
    if (!owner || targets?.length !== 1 || targets[0] !== entry ||
        (ownerId !== 'B1' && (!npc || npc.isDead || mode === 'golden'))) throw Error('对象已变更，请重新选择');
    if (!Number.isSafeInteger(points) || points < 1) throw Error('升级点数无效');
    const inherited = acquiredMiefa(ownerId);
    if (inherited && !isTalent) {
      const requested = parseLevelNum(entry.level) + (mode === 'normal' ? points : 0);
      const output = { ...entry, ...result, name:entry.name, id } as Skill;
      const reason = miefaSkillBlock(inherited,entry as Skill,requested) ||
        miefaSkillBlock(inherited,output,recordedLevel(output.level));
      if (reason) throw Error(reason);
    }
    const price = mode === 'normal' ? levelUpCoinCost(entry.rarity, parseLevelNum(entry.level), points)
      : rarityUpCoinCost(rarityIndex(entry.rarity, isTalent), points);
    const reason = source + '·' + entry.name;
    let note = '';
    if (pay === 'coin') payWallet('乐园币', price, reason);
    else if (npc) {
      const balance = npc.skillPoints ?? 0;
      if (!Number.isSafeInteger(balance) || balance < points) throw Error('随从技能点不足');
      useNpc.getState().upsertNpc(ownerId, { skillPoints: balance - points });
      if (useNpc.getState().npcs[ownerId]?.skillPoints !== balance - points) throw Error('随从技能点未扣除');
      note = '，随从技能点 ' + balance + '→' + (balance - points);
    } else payWallet(mode === 'normal' ? '技能点' : '黄金技能点', points, reason);

    const { id: _id, name: _name, addedAt: _added, ...patch } = result;
    if (inherited?.nodes.includes('A3') && isTalent && entry.name === '灵影体质') {
      // 进修调整等级和品级。生命转化率只在完成对应试炼后替换。
      Object.assign(patch,{effect:lingyingEffect(inherited),desc:LINGYING_DESC,attrBonus:''});
    }
    if (isTalent) chars.updateTrait(ownerId, entry.name, patch);
    else chars.updateSkill(ownerId, id, patch);
    const next = matches()?.[0];
    if (!next || next === entry) throw Error('升级未写入');
    const change = mode === 'normal' ? [entry.level, next.level] : [entry.rarity, next.rarity];
    if (!change[1] || change[0] === change[1]) throw Error('未生成升级后的等级或品级');
    recordPanelFact(source, (npc ? '随从「' + npc.name + '」' : '主角') + kind + '「' + next.name + '」' +
      (change[0] ?? '') + '→' + change[1] + note, { owner: ownerId, kind, name: next.name });
    return next;
  });
}

export function settleSubProfTraining(name: string, points: number, pay: Pay) {
  return runStateTransaction('副职业进修', () => {
    const before = subProfMastery(name);
    if (!useCharacters.getState().characters.B1?.subProfessions?.some(p => p.name === name) ||
        before.tier === '宗师' || !Number.isSafeInteger(points) || points < 1) throw Error('副职业无法继续进修');
    const gain = points * SUBPROF_MASTERY_PER_SKILLPOINT;
    payWallet(pay === 'coin' ? '乐园币' : '技能点', pay === 'coin' ? masteryCoinCost(before.spent, points) : points, '副职业进修·' + name);
    useSubProfTree.getState().addSubProfMastery('B1', name, gain);
    const after = subProfMastery(name);
    if (after.spent !== before.spent + gain) throw Error('进修熟练度未写入');
    recordPanelFact('副职业进修', '「' + name + '」熟练度 ' + before.spent + '→' + after.spent + '，当前' + after.tier);
    return after;
  });
}
