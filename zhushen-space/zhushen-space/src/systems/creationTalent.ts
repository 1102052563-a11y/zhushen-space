import type { CreationData } from '../components/CharacterCreation';

/** 把开局天赋按「正文固定格式」拼成一行（与 structuredRecall 的 talentLine 同款）：
 *  「名」·评级级·类型·等级 — 来源:…；简描；效果:…；属性加成:… 。无 talentName 返回空串。 */
export function formatCreationTalent(d: Pick<CreationData, 'talentName' | 'talentRarity' | 'talentCategory' | 'talentLevel' | 'talentSource' | 'talentEffect' | 'talentAttrBonus' | 'talentDesc'>): string {
  const nm = d.talentName?.trim();
  if (!nm) return '';
  const rar = d.talentRarity ? (d.talentRarity === '负面' ? '·负面' : `·${d.talentRarity}级`) : '';
  const head = `「${nm}」${rar}${d.talentCategory ? `·${d.talentCategory}` : ''}${d.talentLevel ? `·${d.talentLevel}` : ''}`;
  const body = [
    d.talentSource && `来源:${d.talentSource}`,
    d.talentDesc,
    d.talentEffect && `效果:${d.talentEffect}`,
    d.talentAttrBonus && `属性加成:${d.talentAttrBonus}`,
  ].filter(Boolean).join('；');
  return `${head}${body ? ` — ${body}` : ''}`;
}
