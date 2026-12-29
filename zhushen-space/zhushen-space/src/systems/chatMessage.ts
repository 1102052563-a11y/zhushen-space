import type { MvuIssue } from './mvu/settlementGroups';
import type { MvuReceipt } from './mvu/receipt';
import type { StoryImage } from './narrativeHtml';
import type { PendingStoryImage } from './storyImagePlan';
import type { DiceCardData } from './autoDice';

export interface ChatMessage {
  mpActionKey?: string; // 同一来宾修改已确认行动时只更新本轮的本人楼层
  narrativeDraft?: string;   // 桌面端未结算草稿所属的运行，恢复时只可修改同一个预留楼层
  id: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  settlementReceipt?: import('./settlementAccounting').SettlementReceipt;
  /** 本楼的 MVU 原文与最终结算结果，只供回看，不拼入下轮对话。 */
  mvu?: { replayId?: string; code: string; pending?: string; separate?: boolean; issues?: MvuIssue[];
    /** 人工修正后实际应用的代码；原始 code 始终保留。 */
    appliedCode?: string; edited?: boolean;
    /** 最近一次细化只记录实际新增的说明，原结算代码与重算快照保持原样。 */
    refinement?: { revision: number; checked: number; updates: string[] };
    correction?: { original: string; kind: '续写' | '纠错' | 'AI 修复'; accepted: boolean; reason: string };
    retry?: { original: string; response: string; indices: number[]; manual?: boolean }; receipt?: MvuReceipt };
  raw?: string;            // 正则前原文（仅与 content 不同才存）：发正文 API 时每楼从 raw 现算 prompt 视图（promptOnly「对AI隐藏」生效、markdownOnly 美化壳不进提示词）；缺省=旧楼层，退化为对 content 只补跑 promptOnly
  think?: string;          // 本楼思维链原文（折叠块显示用·ST Reasoning 同构）：只进显示层，永不进提示词历史/演化/小说导出
  inputImages?: string[];  // 玩家本楼随行动附带的图片（data:URL·已压缩）→ 随本回合以多模态喂给视觉正文接口，并在用户气泡里显示缩略图
  images?: StoryImage[];   // 正文配图（按 anchor 插入楼层正文）
  pendingImages?: PendingStoryImage[];  // 已提词、尚未成功出图的镜头，随楼层存档
  dndChoices?: string[];   // 已验证的 D20 候选行，单独存档，不属于已经发生的剧情或玩家输入
  dice?: DiceCardData[];   // 自动检定结果（挂在用户楼层，渲染气泡下方的骰子卡·可多张；`<检定结果>` 只喂API不入本字段）
  diceBlock?: string;      // 仅供本回合重放的检定原文；空串表示已决定免骰，旧档/已编辑的行动无此字段
  fanficNote?: string;     // 同人搜索内容（本楼涉及的已知作品角色设定，折叠展示）
  factNote?: string;       // 事实查证（本楼涉及的现实可查证元素核实结果，折叠展示）
  theaterHtml?: string;    // 小剧场：番外彩蛋 HTML（<xiaojuchang> 块内的内容，直接渲染在正文末尾）
}
