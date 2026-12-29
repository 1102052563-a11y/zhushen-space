import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { enemyRepairBaseline } from './enemySync';
import { isMvuMode } from '../../store/variableMode';
import type { ChatMessage } from '../chatMessage';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { prepareMvuSettlement, type MvuBaseline } from './narrative';
import { castRules } from './cast';
import { captureContext } from './context';
import { envelopeProblem } from './envelope';
import type { VerifiedPatch } from './protocol';
import { legacySceneFailure, publicMvuOperation, publicMvuPath, publicMvuText } from './publicPaths';
import { isMvuStoryRefusal, storyRefusalReason } from './refusal';
import type { MvuIssue } from './settlementGroups';
import { changedTag, inspectMvuData, snapshotConflict } from './snapshotGuard';

type Attempt = {
  turn: number;
  row: ChatMessage;
  input: string;
  anchor?: MvuBaseline;
  /** 人工修改后的完整 MVU 代码。未提供时沿用原回复。 */
  code?: string;
  /** 人工修正要求整批通过；自动放行走正常的局部容错。 */
  native?: boolean;
  relaxed?: boolean;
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
// 仅经入场核验的首批任务可随世界一起补登记，不能结算旧任务。
function safeWithoutAnchor(item: Operation, data: MvuBaseline['data'], entryWorld?: string) {
  if (sceneOperation(item)) return true;
  const path = item.path ?? '';
  if (item.op === 'insert') return path === '/新增NPC/-' || path === '/新增经历/-'
    || (!!entryWorld && path === '/新增任务/-' && !!item.value && typeof item.value === 'object')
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

// R18 到伙伴分流前的固定提示。整段逐字核对，设置、锁定和其余规则仍须完全一致。
const formerPetRules = [
  '  宠物:',
  '    type: object',
  '    check:',
  '      - 未在场的宠物和召唤物只列基本资料，提及不等于召唤。确实出场时仅用 replace /宠物/G1/在场 写 true，G1 换为原编号。下一轮读取原档，不补发技能或物品。收回时将同一字段改为 false。',
  '      - 按原编号核对在场宠物与召唤物的行动、外观、状态、伤势、体力和消耗，沿用主人、身份、种类与类别。受伤不改基础属性，投喂不重复扣主人背包。',
  '      - 只向 /宠物/- 插入确立归属的有名宠物。必填姓名、种类、主人，可选类别（宠物或召唤物）及新人物的可选字段。主人必为 B1 或本轮已知在场人物编号，不能认领旧宠物。',
  '      - 第一次建档在同一对象写形态、阶位、生物强度、年龄、外观、常驻外貌、性格、背景、当前动机、状态和关系。物种特征、与主人的相处方式和召唤来源分别写清。技能、天赋、物品按实际能力与携带情况逐条填写，限时召唤写明持续时间，不凭空授予装备。',
].join('\n');

function onlyPetPromptChanged(before: string, now: string) {
  const cast = castRules(false);
  const start = cast.indexOf('  宠物:\n');
  return start >= 0 && before !== now && before === now.replace(cast.slice(start), formerPetRules);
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
  const label = number + visible.op + ' ' + visible.path;
  if (item.op === 'move') return number + '移动 ' + publicMvuPath(item.from ?? '') + ' → ' + publicMvuPath(path);
  if (item.op === 'remove') return label;
  const previous = visible.op === 'replace' || visible.op === 'delta'
    ? JSON.stringify(path === '/返场NPC/-' ? false : old) + ' → ' : '';
  return label + '\n' + previous + (visible.op === 'delta' ? '增量 ' : '') + JSON.stringify(visible.value);
}

function inspect({ turn, row, input, anchor, code: editedCode, native, relaxed, strict, lenient }: Attempt) {
  const saved = row.mvu;
  const misc = useMisc.getState();
  // 独立变量请求断开时没有原始块。仅允许对尚未应用且可核对来源的这一楼手工提供完整回复。
  const supplied = !!saved?.separate && !!editedCode?.trim() && !saved.code?.trim() &&
    saved.issues?.some(issue => issue.code === 'MVU-101');
  if (!isMvuMode() || !turn || turn !== misc.turnCount || row.role !== 'assistant' || row.narrativeDraft ||
      !row.content.trim() || !saved?.pending || (!saved.code?.trim() && !supplied) || saved.receipt)
    throw Error('只能修复当前单机存档中最新一条尚未应用的 MVU 回复。');
  if (misc.mvuRepaired?.turn === turn && misc.mvuRepaired.id === row.id)
    throw Error('本回合已在本地修复，已阻止重复写入。');
  if (!native && (saved.issues?.some(item => item.code === 'MVU-120') || /生成期间变量|更新规则已改变|请求期间游戏变量/.test(saved.pending)))
    throw Error('生成期间变量已有变化，不能把旧更新套用到当前存档。');
  if (!native && isMvuStoryRefusal(row.content)) throw Error(storyRefusalReason);
  const code = editedCode ?? saved.code;
  const edited = editedCode !== undefined && editedCode !== saved.code;
  const problem = native || edited ? undefined : envelopeProblem(code, !!saved.separate, saved.pending);
  if (problem) throw new MvuEditError(problem);
  let patch: VerifiedPatch | undefined;
  // 原回复和人工编辑都沿用本楼的可见范围。不能把旧快照当成当前值重放，漂移仍由下方单独核对。
  const context = edited && anchor?.context?.storyIndices ? { ...anchor.context, storyIndices: [] }
    : anchor && (anchor.context ?? captureContext(anchor.data));
  const prepared = prepareMvuSettlement(row.content, { update: code, context }, input, anchor?.facilityGranted ?? [], {
    separate: !!saved.separate, native, relaxed, strict: !!strict, lenient: !!lenient, preview(value) { patch = value; },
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
  if (native) {
    return { prepared, fixes: ['原生模式直接写入，不核对正文、字段锁、数值上下限或旧快照。', ...prepared.receipt?.checks ?? []],
      updates: items.map((op, i) => preview(op, indices?.[i] ?? i, data)), sameBaseline: false, edited,
      snapshot: { data, rules: prepared.before.rules, entry: prepared.entryWorld } };
  }
  if (!edited && legacySceneFailure(saved.pending) &&
      items.some(item => sceneOperation(item) || (item.op === 'insert' && item.path === '/新增NPC/-')))
    fixes.push('按原 MVU 回复中的在场标记结算离场或返场，保留人物档案');
  if (!edited && !fixes.length && items.some(item => item.op !== 'move' && /^\/(?:新增)?(?:任务|势力)\//.test(item.path)) &&
      /\/(?:stat_data\/)?(?:任务|势力)\//.test(saved.pending))
    fixes.push('已按当前任务、势力字典识别旧回复的路径');
  if (!edited && !fixes.length && items.length) fixes.push('原回复已按当前规则通过核对，无需重新生成');
  if (!edited && !items.length && !fixes.some(f => /币名|当地货币|已离场/.test(f)))
    throw new MvuEditError('只包含只读操作，没有可写入的变量。');
  const drift = anchor && inspectMvuData(enemyRepairBaseline(anchor), data);
  const tag = drift && changedTag(drift.tags, patch);
  if (tag) throw Error('生成期间变量已改变，保留最新的 ' + tag);
  // 跨版本粘贴的是尚未执行的新指令。宽松档按最新规则完整校验，不能只因内置提示词更新拒绝未变的存档。
  // 下方提交仍严格比对预览时的快照及规则。
  // 旧版整批被重复键拦截，原文经新版完整校验。仅允许不涉及宠物的入场与真相追加。
  const arrivalReplay = !!(anchor && !drift?.conflict && relaxed && !strict && !edited &&
    saved.separate && saved.pending.includes('重复字段') && prepared.entryWorld && !prepared.issues?.length &&
    !useItems.getState().panelEvents.length && onlyPetPromptChanged(anchor.rules, prepared.before.rules) &&
    items.every(item => item.op !== 'move' && !item.path.startsWith('/宠物/') &&
      (safeWithoutAnchor(item, data, prepared.entryWorld) || (item.op === 'insert' && item.path === '/杂项/真相/-'))));
  if (arrivalReplay) fixes.push('已核对行动前快照，只有宠物提示文字更新，本次入场不涉及宠物。');
  const sameBaseline = !!anchor && !drift?.conflict &&
    (anchor.rules === prepared.before.rules || !!(supplied && relaxed) || arrivalReplay);
  if (supplied && !sameBaseline) throw Error('缺少与本楼一致的行动前快照，无法安全补录变量。');
  if (!sameBaseline) {
    if (useItems.getState().panelEvents.length)
      throw Error('检测到未确认的面板收支，无法安全重放旧更新。');
    // 缺少行动前快照时，无法判断剩余人物、时地是否还属于同一场景。
    // 若入场、世界或人物建档整组失败，不能把剩余记录套到旧场景。
    const uncertain = prepared.issues?.find(item => ['MVU-400', 'MVU-410', 'MVU-510', 'MVU-540'].includes(item.code));
    if (uncertain) throw new MvuEditError(uncertain.reason, prepared.issues);
    const unsafe = items.findIndex(op => !safeWithoutAnchor(op, data, prepared.entryWorld));
    if (unsafe >= 0) throw Error('缺少匹配的行动前快照，第' + ((indices?.[unsafe] ?? unsafe) + 1) +
      '条超出档案修复范围。为防止覆盖进度或重复结算，未应用整批更新。');
  }
  const updates = items.map((op, i) => preview(op, indices?.[i] ?? i, data));
  if (!updates.length) updates.push(fixes.some(f => f.includes('已离场'))
    ? '人物已在场外，保留当前记录。' : '仅跳过多余的货币字段，原币名和余额不变。');
  if (prepared.entryWorld) updates.unshift('进入任务世界「' + prepared.entryWorld + '」并登记首批任务，奖励仅作记录。');
  return { prepared, fixes, updates, sameBaseline, edited,
    snapshot: { data: structuredClone(data), rules: prepared.before.rules, entry: prepared.entryWorld } };
}

/** 仅预览。确认后重新核对整个快照和原始回复，使用原事务写入，不发送请求、不重演正文、不再发放掉落。 */
export function previewLocalRepair(attempt: Attempt) {
  const { row, turn, input } = attempt;
  const { fixes, updates, sameBaseline, edited, snapshot } = inspect(attempt);
  const { id, content } = row;
  const original = { code: row.mvu?.code, pending: row.mvu?.pending, separate: row.mvu?.separate };
  const approved = JSON.stringify([fixes, updates]);
  let consumed = false;
  return {
    preview: { fixes, updates }, sameBaseline,
    commit(live: ChatMessage) {
      if (consumed || live.id !== id || live.content !== content || live.mvu?.code !== original.code ||
          live.mvu?.pending !== original.pending || live.mvu?.separate !== original.separate) throw Error('本楼已更新，请重新核对。');
      const current = inspect({ ...attempt, row: live });
      const conflict = snapshotConflict(snapshot, current.snapshot);
      if (!attempt.native && (conflict || current.snapshot.entry !== snapshot.entry || current.sameBaseline !== sameBaseline))
        throw Error('预览后变量发生变化' + (conflict ? '，涉及 ' + conflict : '') + '。已取消本次修复，请重新核对。');
      if (!attempt.native && approved !== JSON.stringify([current.fixes, current.updates])) throw Error('预览内容已变化，请重新核对。');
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
