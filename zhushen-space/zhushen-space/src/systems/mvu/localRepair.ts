import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { isMvuMode } from '../../store/variableMode';
import type { ChatMessage } from '../chatMessage';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { prepareMvuSettlement, type MvuBaseline } from './narrative';
import { envelopeProblem } from './envelope';
import type { VerifiedPatch } from './protocol';
import { legacySceneFailure, publicMvuOperation, publicMvuPath, publicMvuText } from './publicPaths';
import { isMvuStoryRefusal, storyRefusalReason } from './refusal';
import type { MvuIssue } from './settlementGroups';

type Attempt = {
  turn: number;
  row: ChatMessage;
  input: string;
  anchor?: MvuBaseline;
  /** 人工修改后的完整 MVU 代码。未提供时沿用原回复。 */
  code?: string;
  /** 人工修正要求整批通过；自动放行走正常的局部容错。 */
  strict?: boolean;
  lenient?: boolean;
};
type Operation = { op: string; path?: string; from?: string; to?: string; value?: unknown };

export class MvuEditError extends Error {
  constructor(message: string, readonly issues?: MvuIssue[]) { super(message); }
}

// 重启后也可恢复不改变属性的中性计时记录。时长、重复名称和字段锁由 planPlayerStatuses 校验。
function neutralTimer(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { 类型, 倾向, 属性加成 } = value as Record<string, unknown>;
  return (类型 === '时限' || 类型 === '倒计时' || 类型 === '计时') && 倾向 === 'neutral' &&
    (属性加成 === undefined || (!!属性加成 && typeof 属性加成 === 'object' &&
      !Array.isArray(属性加成) && Object.keys(属性加成).length === 0));
}

function sceneOperation(item: Operation) {
  return (item.op === 'replace' && /^\/(?:在场NPC|宠物)\/[CG]\d+\/在场$/.test(item.path ?? '') && typeof item.value === 'boolean') ||
    (item.op === 'insert' && item.path === '/返场NPC/-' && typeof item.value === 'string' && /^[CG]\d+$/.test(item.value));
}

// 没有行动前快照时只允许明确的档案、场景与中性计时写入，不允许回放任何经济、进度、交易或消耗指令。
// 仅经入场核验的首批任务可随世界一起补登记，不能结算旧任务或消费旧世界事件。
function safeWithoutAnchor(item: Operation, data: MvuBaseline['data'], entryWorld?: string) {
  if (sceneOperation(item)) return true;
  const path = item.path ?? '';
  // 只补新传闻，仍须通过 worldLife 的字段、世界范围和重名校验，不可编辑、移除旧传闻。
  if (item.op === 'insert') return path === '/新增NPC/-' || path === '/新增经历/-' || path === '/新增传闻/-'
    || (!!entryWorld && path === '/新增任务/-' && !!item.value && typeof item.value === 'object' && !('来源事件' in item.value))
    || (path === '/新增限时状态/-' && neutralTimer(item.value));
  if (item.op !== 'replace') return false;
  // 无快照只补经入场证据确认的币名。余额变动和交易仍在下方逐条拒绝。
  if (path === '/世界/当地货币名') return !!entryWorld && typeof item.value === 'string' &&
    !(data.世界 as Record<string, unknown>).当地货币名 && (data.世界 as Record<string, unknown>).当地货币 === 0;
  if (path === '/世界/名称') return item.value === (data.世界 as Record<string, unknown>).名称 || (!!entryWorld && item.value === entryWorld);
  return /^\/主角\/(?:外观|状态)$/.test(path)
    || /^\/世界\/(?:时间|地点|天气)$/.test(path)
    || /^\/杂项\/(?:轮回历|契约者人数|契约者动向)$/.test(path)
    || /^\/主角档案\/(?:身份|性别|职业|原职业|契约者编号|外貌基底|体型|性格|性格详情|种族|种族详情|背景|生图提示词)$/.test(path)
    || /^\/天赋\/[^/]+\/(?:等级|效果|描述|备注)$/.test(path);
}

function preview(item: Operation, index: number, data: MvuBaseline['data']) {
  const path = item.path ?? item.to ?? '';
  const number = '第' + (index + 1) + '条 ';
  const old = path.slice(1).split('/').reduce<unknown>((v, key) => {
    const k = key.replace(/~1/g, '/').replace(/~0/g, '~');
    return v && typeof v === 'object' && Object.hasOwn(v, k) ? Reflect.get(v, k) : undefined;
  }, data);
  // 保留原路径查找行动前的值，交给玩家核对时再将路径与内嵌子表转换为公开名称。
  const visible = publicMvuOperation(item);
  const label = number + item.op + ' ' + publicMvuPath(path);
  if (item.op === 'move') return number + '移动 ' + publicMvuPath(item.from ?? '') + ' → ' + publicMvuPath(path);
  if (item.op === 'remove') return label;
  const previous = item.op === 'replace' || item.op === 'delta' ? JSON.stringify(old) + ' → ' : '';
  return label + '\n' + previous + (item.op === 'delta' ? '增量 ' : '') + JSON.stringify(visible.value);
}

function inspect({ turn, row, input, anchor, code: editedCode, strict, lenient }: Attempt) {
  const saved = row.mvu;
  const misc = useMisc.getState();
  if (!isMvuMode() || !turn || turn !== misc.turnCount || row.role !== 'assistant' || row.narrativeDraft ||
      !row.content.trim() || !saved?.pending || !saved.code?.trim() || saved.receipt)
    throw Error('只能修复当前单机存档中最新一条尚未应用的 MVU 回复。');
  if (misc.mvuRepaired?.turn === turn && misc.mvuRepaired.id === row.id)
    throw Error('本回合已在本地修复，已阻止重复写入。');
  if (/生成期间变量|更新规则已改变|请求期间游戏变量/.test(saved.pending))
    throw Error('生成期间变量已有变化，不能把旧更新套用到当前存档。');
  if (isMvuStoryRefusal(row.content)) throw Error(storyRefusalReason);
  const code = editedCode ?? saved.code;
  const edited = editedCode !== undefined && editedCode !== saved.code;
  const problem = edited ? undefined : envelopeProblem(code, !!saved.separate, saved.pending);
  if (problem) throw new MvuEditError(problem);
  let patch: VerifiedPatch | undefined;
  const prepared = prepareMvuSettlement(row.content, { update: code }, input, anchor?.facilityGranted ?? [], {
    separate: !!saved.separate, strict: !!strict, lenient: !!lenient, preview(value) { patch = value; },
  });
  if (prepared.plan.pending || !prepared.before || !prepared.apply)
    throw new MvuEditError(prepared.plan.pending || '更新块不完整。', prepared.issues);
  const fixes = (prepared.repairs ?? []).map(publicMvuText);
  if (edited) fixes.unshift('按人工修正后的代码重新校验。');
  for (const item of prepared.issues ?? []) fixes.push('跳过 · ' + item.module + ' · ' + item.reason);
  const data = prepared.before.data;
  // 直接使用正式解析器校验过的操作与原序号，不再从返回文本另行截取和修复。
  if (!patch) throw Error('没有通过校验的 JSONPatch。');
  const { operations: items, indices } = patch;
  if (!edited && legacySceneFailure(saved.pending) &&
      items.some(item => sceneOperation(item) || (item.op === 'insert' && item.path === '/新增NPC/-')))
    fixes.push('按原 MVU 回复中的在场标记结算离场或返场，保留人物档案');
  if (!edited && !fixes.length && items.some(item => item.op !== 'move' && /^\/(?:新增)?(?:任务|势力)\//.test(item.path)) &&
      /\/(?:stat_data\/)?(?:任务|势力)\//.test(saved.pending))
    fixes.push('已按当前任务、势力字典识别旧回复的路径');
  if (!edited && !fixes.length && items.length) fixes.push('原回复已按当前规则通过核对，无需重新生成');
  if (!edited && !items.length && !fixes.some(f => /币名|当地货币|已离场/.test(f)))
    throw new MvuEditError('只包含只读操作，没有可写入的变量。');
  const sameBaseline = !!anchor && JSON.stringify(anchor.data) === JSON.stringify(data);
  if (!sameBaseline) {
    if (useItems.getState().panelEvents.length)
      throw Error('检测到未确认的面板收支，无法安全重放旧更新。');
    const unsafe = items.findIndex(op => !safeWithoutAnchor(op, data, prepared.entryWorld));
    if (unsafe >= 0) throw Error('缺少匹配的行动前快照，第' + ((indices?.[unsafe] ?? unsafe) + 1) +
      '条超出档案修复范围。为防止覆盖进度或重复结算，未应用整批更新。');
  }
  const updates = items.map((op, i) => preview(op, indices?.[i] ?? i, data));
  if (!updates.length) updates.push(fixes.some(f => f.includes('已离场'))
    ? '人物已在场外，保留当前记录。' : '仅跳过多余的货币字段，原币名和余额不变。');
  if (prepared.entryWorld) updates.unshift('进入任务世界「' + prepared.entryWorld + '」并登记首批任务，奖励仅作记录。');
  return { prepared, fixes, updates, sameBaseline, edited, snapshot: JSON.stringify([data, prepared.before.rules, prepared.entryWorld]) };
}

/** 仅预览。确认后重新核对整个快照和原始回复，使用原事务写入，不发送请求、不重演正文、不再发放掉落。 */
export function previewLocalRepair(attempt: Attempt) {
  const { row, turn, input } = attempt;
  const { fixes, updates, sameBaseline, edited, snapshot } = inspect(attempt);
  let consumed = false;
  return {
    preview: { fixes, updates }, sameBaseline,
    commit(live: ChatMessage) {
      if (consumed || live.id !== row.id || live.content !== row.content || live.mvu?.code !== row.mvu?.code ||
          live.mvu?.pending !== row.mvu?.pending) throw Error('本楼已更新，请重新核对。');
      const current = inspect({ ...attempt, row: live });
      if (current.snapshot !== snapshot || current.sameBaseline !== sameBaseline)
        throw Error('预览后变量发生变化，已取消本次修复，请重新核对。');
      const mvu = current.prepared;
      const book = new TurnSettlement(turn);
      book.stagePanelHistory(input);
      runStateTransaction('本地修复 MVU', () => {
        book.apply(live.content, 'narrative', { mvu });
        useMisc.setState({ mvuRepaired: { turn, id: row.id } });
      });
      consumed = true;
      return { book, record: { ...live.mvu!, pending: undefined, issues: mvu.issues, receipt: mvu.receipt,
        ...(edited ? { appliedCode: attempt.code, edited: true } : {}) } };
    },
  };
}
