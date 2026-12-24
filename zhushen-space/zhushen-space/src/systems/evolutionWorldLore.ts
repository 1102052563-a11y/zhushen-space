import { useWorldRecord, formatWorldviewForInjection, formatInheritAnchors } from '../store/worldRecordStore';
import { isHomeWorld } from './playerVitals';
import { useMisc } from '../store/miscStore';
import { highestTierIn } from './npcGrowthGuard';

// 主角当前所在世界的「世界志」文本（世界观骨架 + 继承进度·手动编辑优先）；仅当确在某任务世界(非主神空间)且该世界有记录时返回，离开(回主神空间/换世界)即空。
function activeWorldLoreText(): string {
  try {
    const rec = useWorldRecord.getState().getActive();
    if (!rec || isHomeWorld(useMisc.getState().worldName || '')) return '';   // 无当前世界记录 / 已回主神空间 → 不注入
    const parts: string[] = [];
    const wv = rec.worldviewText ?? (rec.worldview ? formatWorldviewForInjection(rec.worldview) : '');
    if (wv.trim()) parts.push(wv);
    const ia = rec.inheritAnchorsText ?? (rec.inheritAnchors ? formatInheritAnchors(rec.inheritAnchors) : '');
    if (ia.trim()) parts.push('【上次进度·继承】\n' + ia);
    return parts.join('\n\n');
  } catch { return ''; }
}
// NPC 演化专用：带「强度上限约束」头的世界志注入块（主角在世界内才有，离开即空）——治「NPC 强度超出世界巅峰战力」。
export function worldLoreEvoInjection(): string {
  const t = activeWorldLoreText();
  if (!t) return '';
  return `\n\n【本世界·世界志（主角当前所在世界·最高约束·仅在此世界内生效）】以下是主角当前所在世界的既定设定。**在本世界登场 / 演化的任何人物，其阶位·等级·生物强度都不得超过本世界「巅峰战力」，并须与下方势力 / 关键人物的强度档相称**——世界巅峰若仅五~七阶，就绝不冒出八阶 / 巅峰至强的路人；人物立场·所属势力·剧情走向亦据此保持一致。\n${t}`;
}
// 提不出/在主神空间/无世界记录 → '' 不封顶）。土著/契约者的升阶与首档以此封顶，随从/宠物/召唤物豁免。
export function currentWorldPeakTier(): string {
  try {
    const rec = useWorldRecord.getState().getActive();
    if (!rec || isHomeWorld(useMisc.getState().worldName || '')) return '';
    const txt = `${rec.cardSnapshot?.peakPower ?? ''} ${rec.cardSnapshot?.['世界巅峰战力'] ?? ''} ${rec.worldview?.阶位 ?? ''} ${rec.tier ?? ''}`;
    return highestTierIn(txt);
  } catch { return ''; }
}

// 任务/杂项演化专用：当前世界若在「世界记录」里已有世界观骨架 → 注入它，让主线路线图与世界志的【主线阶段】【任务预埋】对齐（治"任务系统和世界记录不联动"）。
// 世界记录里没有当前世界(activeWorldLoreText 返回空) → 返回空，任务系统照常自主规划、不强行联动。
export function worldLoreTaskInjection(): string {
  const t = activeWorldLoreText();
  if (!t) return '';   // 世界记录里没有当前世界 → 不联动
  return `\n\n【本世界·世界志联动（当前世界在「世界记录」里已有世界观骨架·最高优先·本世界任务须与之一致）】规划/推进本世界任务时**必须对齐下面的世界志**：\n- **主线路线图顺着世界志【剧情走向·主线阶段】的骨架铺**（各环对应或平行于这些阶段·递进推进），别另起一套与世界观无关的主线；finale 对齐世界志的高潮/可能结局。\n- 世界志若有【任务预埋】→ **优先据此立任务**（名称/类型/评级线索照它来）。\n- 任务里的**反派/势力/关键人物/地名一律用世界志里的真实设定与命名**；难度/敌人强度与世界志【阶位】及各势力·人物【强度档】相称（并受上面【本世界难度·已锁定】约束）。\n- 世界志是骨架非剧本：据此定大方向，细节仍按正文与既有任务推进，勿替玩家决定结局。\n${t}`;
}
