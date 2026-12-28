import { companionProfile, privateArchiveRule } from './privateArchive';
import { reportGenerationFailure, validateGeneration } from './generationDiagnostics';
import { AFFIX_EFFECT_RULE, ITEM_FIXED_FORMAT_RULE } from '../promptRules';
import { useItems } from '../store/itemStore';
import { resolveApiChain, resolveFeatureApiChain, useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import type { CreationData } from './characterCreation';
import { getNpcApi } from './npcEvolutionHelpers';

type ParseArray = (content: string) => unknown[];

async function generatePreview(
  promptTask: 'creationItems' | 'creationCompanions', chain: ReturnType<typeof resolveApiChain>, sys: string, user: string, parseArray: ParseArray, limit: number, signal?: AbortSignal,
) {
  const response = await apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: user }], { promptTask, timeoutMs: 120000, ...(signal && { signal }) });
  return validateGeneration(response, content => {
    const valid = parseArray(content).filter((entry): entry is Record<string, unknown> =>
      typeof entry === 'object' && entry !== null && 'name' in entry && Boolean(entry.name),
    ).slice(0, limit);
    if (!valid.length) reportGenerationFailure({ traceId: response.traceId, reply: content, error: '开局生成结果中没有带名称的有效条目' });
    return promptTask === 'creationCompanions' ? valid.map(row => companionProfile(row, true)) : valid;
  });
}

/* 开局携带物品：玩家提示词 →「物品演化 API」生成固定格式物品数组（创建页预览·确认开局入库）。抛错由创建页 UI 兜。 */
export async function genCreationItems(prompt: string, ctx: CreationData, parseArray: ParseArray, signal?: AbortSignal) {
  const p = (prompt || '').trim();
  if (!p) return [];
  const ss = useSettings.getState();
  const it = useItems.getState();
  const chain = resolveFeatureApiChain('item', it.itemUseSharedApi, it.itemApi, ss);
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) throw new Error('物品演化 API 未配置（设置→变量管理→物品演化→API，或综合设置→API 接口库选物品路由）');
  const bg = `【开局主角背景（让物品贴合身份/世界·开局合理不越阶）】所属乐园:${ctx.paradise}｜难度:${ctx.difficulty}(${ctx.points}点)｜姓名:${ctx.name}｜性别:${ctx.gender}｜种族:${ctx.race}${ctx.raceDetail ? `(${ctx.raceDetail})` : ''}｜年龄:${ctx.age || '?'}｜背景:${ctx.prevProfession || '普通人'}｜性格:${ctx.personality || '—'}${ctx.talentName ? `｜天赋:${ctx.talentName}` : ''}`;
  const sys = `你是"轮回乐园·开局携带物品"生成器。据【玩家想要的物品】+【主角开局背景】生成一组**贴合身份、开局合理（不越阶·多为白/绿/蓝低阶）**的携带物品。\n只输出 JSON 数组（无其它文字、不要 markdown 代码块）：[{name,quantity,category,subType,gradeDesc,combatStat,durability,requirement,affix,score,effect,intro,appearance,killCount}]。每件物品的 quantity 为正整数，同种消耗品可合并。数量按玩家需求，未明确则 2~5 件、别塞满。\n${ITEM_FIXED_FORMAT_RULE}\n${AFFIX_EFFECT_RULE}`;
  const user = `${bg}\n\n【玩家想要的携带物品】\n${p}\n\n生成开局携带物品 JSON 数组（合理·贴合·别越阶）。`;
  return generatePreview('creationItems', chain, sys, user, parseArray, 12, signal);
}

/* 开局随行人物：玩家提示词 →「NPC 演化 API」生成随从 NPC 数组（创建页预览·确认开局在场入队）。抛错由创建页 UI 兜。 */
export async function genCreationCompanions(prompt: string, ctx: CreationData, parseArray: ParseArray, signal?: AbortSignal) {
  const p = (prompt || '').trim();
  if (!p) return [];
  const chain = resolveApiChain('npc', getNpcApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) throw new Error('NPC 演化 API 未配置（设置→变量管理→NPC演化→API，或综合设置→API 接口库选 NPC 路由）');
  const bg = `【开局主角背景（随行人物与主角相识/相伴·强度与主角开局相称、别离谱超标）】所属乐园:${ctx.paradise}｜难度:${ctx.difficulty}｜姓名:${ctx.name}｜性别:${ctx.gender}｜种族:${ctx.race}｜年龄:${ctx.age || '?'}｜背景:${ctx.prevProfession || '普通人'}｜性格:${ctx.personality || '—'}`;
  const sys = `你是"轮回乐园·开局随行人物"生成器。据【玩家想要的随行人物】+【主角开局背景】生成一组**开局就跟随主角的随从**（与主角相识、强度与主角开局相称、别离谱超标）。\n每人给字段：name(姓名)、gender(性别)、realm(阶位|职业·如"一阶|剑客"·开局多为一~二阶)、profession(身份/职业)、age(年龄)、personality(性格)、background(背景来历+与主角的关系)、appearance(逐部件外观)、strength(生物强度档 T0~T9)、selfNarration(一句第一人称自述)。\n**不要手写六维数值**（前端按 阶位×生物强度 机械生成）。只输出 JSON 数组（无其它文字、不要 markdown 代码块）：[{name,gender,realm,profession,age,personality,background,appearance,strength,selfNarration,bodyType,privateArchive}]。数量按玩家需求，未明确则 1~2 人、最多 4 人。\n${privateArchiveRule('companion', p)}`;
  const user = `${bg}\n\n【玩家想要的随行人物】\n${p}\n\n生成开局随行随从 JSON 数组（与主角相识·强度相称）。`;
  return generatePreview('creationCompanions', chain, sys, user, parseArray, 4, signal);
}
