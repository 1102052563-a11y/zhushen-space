import { loadoutGuide, loadoutNeeds } from './loadoutGuide';
import { quietLoadoutGuide, quietQuestGuide, quietTurn } from './quietGuide';
import { sceneNeeds } from './sceneNeeds';
import { combatScene } from './castLoadoutView';
import { needsNpcGuide, npcGuide, simpleIntroduction } from './npcRuleGuide';
import { needsTradeGuide, tradeGuide } from './tradeGuide';
import type { Row } from './contextRows';

// 只处理发送副本中已存在的一级规则。旧档、自定义键和专用补录的指令不可按关键词全局改写。
type Guide = { rules: string; brief: boolean; sceneRules?: string; sceneMode?: '日常简写' | '补充示例' };
export function selectRuleGuide(data: Row, rules: string, input: string, story: string, recent: string, dynamic = true, tiered = false, byScene = false): Guide {
  if (!dynamic && !tiered) return { rules, brief: false };
  const npc = !dynamic || (needsNpcGuide(data, input, story, recent) &&
    (!tiered || !simpleIntroduction(input, story) || combatScene(input, story, recent)));
  const need = { ...loadoutNeeds(input, story, recent), npc };
  const adjust = dynamic && byScene;
  const quiet = adjust && !Object.values(need).some(Boolean) && quietTurn(data, input, story, recent) &&
    !needsTradeGuide(input, story, recent);
  const extra = adjust && !quiet ? sceneNeeds(input, story, recent) : undefined;
  const enhanced = { ...need };
  for (const key of ['item', 'gear', 'skill', 'honors', 'wear'] as const) {
    if (extra?.[key]) enhanced[key] = true;
  }
  const sections = rules.split(/\r?\n(?=  [^\s:]+:)/u);
  const select = (part: string, scene: boolean) => {
    const name = /^  ([^\s:]+):[ \t]*\r?\n/u.exec(part)?.[1];
    if (!dynamic && name !== 'NPC' && name !== '在场NPC') return part;
    switch (name) {
      case 'NPC':
      case '在场NPC':
      case '宠物':
        return npcGuide(part, npc, tiered, quiet && scene);
      case '任务':
        return quiet && scene ? quietQuestGuide(part, data) : part;
      case '物品':
      case '背包':
      case '装备':
      case '技能':
      case '天赋':
      case '称号':
        return loadoutGuide(part, scene ? enhanced : need);
      case '交易事件':
        return scene && extra?.trade ? part : tradeGuide(part, input, story, recent);
      default:
        return part;
    }
  };
  const selected = sections.map(part => select(part, false));
  // 历史版人物规则如仍指向末尾的完整建档示例，应保留对应输出格式。
  const needsExample = selected.some(part => /^  (?:在场)?NPC:/.test(part) && part.includes('末尾示例'));
  const baseline = selected.join('\n');
  const standard = { rules: baseline, brief: !npc && !needsExample };
  if (needsExample && !npc || !quiet && !Object.values(extra ?? {}).some(Boolean)) return standard;
  const sceneRules = sections.map((part, i) => {
    if (quiet && /^  (?:物品|背包|装备|技能|交易事件):/.test(part)) return quietLoadoutGuide(selected[i]);
    return select(part, true);
  }).join('\n');
  if (sceneRules === baseline || quiet && sceneRules.length >= baseline.length) return standard;
  return { ...standard, sceneRules, sceneMode: quiet ? '日常简写' as const : '补充示例' as const };
}
