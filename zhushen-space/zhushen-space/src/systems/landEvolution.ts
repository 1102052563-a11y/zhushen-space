import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { resolveApiChain, resolveFeatureApiChain, useSettings } from '../store/settingsStore';
import { BUILDING_MAX_LEVEL, useTerritory } from '../store/territoryStore';
import type { TerritoryProposal } from '../store/territoryTypes';
import { apiChatFallback } from './apiChat';
import { keysOf } from './apiUrl';
import { captureBackground } from './backgroundTasks';
import { bindEvolutionWorld, parseEvolutionJson, type EvolutionGuard } from './evolutionRequest';
import { generationScope, reportGenerationFailure } from './generationDiagnostics';
import { landPrompt } from './landContext';
import { landProposal, type LandReceipt } from './landProposal';
import { runStateTransaction } from './stateTransaction';
import { recordTurnNotice } from './turnChanges';
import type { TurnSettlement } from './turnSettlement';

/** 显式选择了领地路由时只允许在该组内重试，避免把专属资料交给意料之外的服务。 */
export function landApiChain(
  land: Pick<ReturnType<typeof useTerritory.getState>, 'territoryApi' | 'territoryUseSharedApi'> = useTerritory.getState(),
  services: Pick<ReturnType<typeof useSettings.getState>, 'apiLibrary' | 'apiRoutes' | 'api' | 'textApi' | 'textUseSharedApi'> = useSettings.getState(),
) {
  const chain = services.apiRoutes?.territory?.length ? resolveApiChain('territory', undefined, services)
    : resolveFeatureApiChain('territory', land.territoryUseSharedApi, land.territoryApi, services);
  return chain.filter(api => api.baseUrl?.trim() && api.modelId?.trim() && keysOf(api).length);
}

const contract = [
  '仅返回一个 JSON 对象，所有字段均为尚待玩家决定的提案，禁止返回变量、物品或结算指令。',
  '{"summary":"一句话说明本次建议","name":"领地名称","form":"领地的自由形态","appearance":"整体外观","event":"带选择的待办事件","blueprints":[{"name":"设施名","kind":"训练","appearance":"外观","effect":"可供选择的功能与限制","description":"建造说明","reason":"对应的实际经历或专长","cost":300,"hours":6,"material":"建材全名","amount":1,"input":"每轮原料全名","output":"每轮单件产物名或研究目标","cycle":4,"branches":["分支一与代价","分支二与代价"]}]}',
  'kind 只能取生产、研究、训练、生态、剧情之一，名称与形态可自由创作。造价和工时须为正整数。仅需建材才写 material 与 amount。生产和研究必须填写 input、output、cycle，cycle 为正整数小时。训练场使合成工坊每级减少 2% 费用，全领地最多 10%。',
  '已有建筑的改造需附 upgradeId 并照抄建筑编号。新建省略此字段。领地名称、形态、外观和事件无变化可省略。已有待审提案不重复提交。不得使用多余字段。',
].join('\n');
type Request = {
  guard: Pick<EvolutionGuard, 'current' | 'turn' | 'signal'>;
  wish: string; upgradeId?: string; automatic: boolean; nameOnly?: boolean;
};

async function generate({ guard, wish, upgradeId, automatic, nameOnly }: Request) {
  const before = useTerritory.getState();
  const target = upgradeId && before.buildings.find(b => b.id === upgradeId);
  if (upgradeId && !target) throw Error('找不到原建筑，请刷新领地后重试');
  if (target && target.level >= BUILDING_MAX_LEVEL) throw Error('这座建筑已达最高等级');
  // “无需额外建材，不改名”是建设约束。否定词只作用于相邻的动作。
  const keepName = automatic || /(?:不(?:要|用|必|需(?:要)?)?|无需|别|禁止)(?:再|重新|给领地|为领地)*(?:改名|更名|命名|起名|取名|(?:更改|修改)(?:领地)?名)|保留(?:原有|原|当前|现有)?(?:领地)?名/.test(wish);
  const positiveWish = wish.replace(/(?:不(?:要|用|必|需(?:要)?)?|无需|别)(?:再)?(?:规划|建造|设计|生成|提供)?(?:任何|新的?)?(?:建筑|蓝图|设施)/g, '');
  const naming = !automatic && !target && (nameOnly || (!keepName && /命名|取(?:个|一个)?名|起(?:个|一个)?名|改名/.test(positiveWish)
    && !/建筑|蓝图|设施/.test(positiveWish)));
  const prompt = landPrompt(wish, target || undefined, naming);
  const chain = landApiChain();
  if (!chain.length) {
    const error = Error('请在领地演化的 API 设置里选择可用接口，补全地址、密钥和模型');
    reportGenerationFailure({ label: '领地演化', stage: '配置', error });
    throw error;
  }
  const check = generationScope('领地演化');
  try {
    const mode = target ? '只为已指定的建筑设计两种可选升级路线。'
      : automatic ? '根据正式剧情与现有档案提出建议。无关情节、借住和无新变化时仅返回 {"proposal":null}。'
      : '按玩家本次要求设计个性化领地与可选设施，至少提供一项可执行的蓝图。';
    const instruction = naming
      ? '请只按本次要求提供一个领地名称与理由。仅返回 JSON 对象 {"name":"建议名","summary":"取名理由","blueprints":[]}。玩家需要时可附 form 字段提出形态建议，勿预设形态、提供其他提案或修改档案。'
      : mode + '\n' + contract + (keepName ? ' 不得为领地自动取名或改名，省略 name 顶层字段。' : '');
    const { content } = check.watch(await apiChatFallback(chain, [
      { role: 'system', content: prompt }, { role: 'user', content: instruction },
    ], { promptTask: 'territory', timeoutMs: 120000, signal: guard.signal, requireContent: true, preExpanded: true }));
    if (!guard.current()) throw new DOMException('本次领地规划已失效', 'AbortError');
    const live = useTerritory.getState();
    if (before.settings !== live.settings || before.buildings !== live.buildings ||
        before.proposals !== live.proposals || prompt !== landPrompt(wish, target || undefined, naming)) {
      throw Error('等待期间领地或人物资料已变化，请重新规划');
    }
    const data = parseEvolutionJson(content, check.repairs);
    if (!data) throw Error('未收到完整领地提案，请检查预设是否使用新版 JSON 格式');
    if (automatic && data.proposal === null && Object.keys(data).length === 1) return;
    const id = 'land-' + guard.turn + '-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
    const raw = data.proposal ?? data;
    if (naming) {
      const named = raw as Record<string, unknown>;
      if (typeof named.name !== 'string' || !named.name.trim() || named.name.trim() === '领地') throw Error('未收到有效的领地名称');
      return landProposal({ name: named.name, summary: named.summary || named.reason || '领地命名建议',
        form: named.form, blueprints: [] }, guard.turn, id);
    }
    const candidate = raw as Record<string, unknown>;
    const proposal = landProposal(keepName ? { ...candidate, name: undefined } : candidate, guard.turn, id, target || undefined);
    if (!automatic && !proposal.blueprints.length) throw Error('规划未提供可执行蓝图，请补充建设方向后重试');
    for (const bp of proposal.blueprints) {
      if (!bp.upgradeId) continue;
      const existing = live.buildings.find(b => b.id === bp.upgradeId);
      if (!existing || existing.level >= BUILDING_MAX_LEVEL) throw Error('蓝图指定的升级建筑不存在或已满级');
      bp.name = existing.name;
      bp.upgradeFromLevel = existing.level;
    }
    return proposal;
  } catch (error) {
    if (guard.current()) check.fail(error);
    throw error;
  }
}

/** 只登记提案与已读回合，建造、转移、领取均留给玩家在面板操作。 */
export function commitLandReceipt(receipt: LandReceipt, automatic = true) {
  const { proposal, turn } = receipt;
  const s = useTerritory.getState();
  if (automatic && (s.lastLandTurn ?? -1) >= turn) return;
  if (proposal && s.proposals.some(p => p.id === proposal.id)) return;
  runStateTransaction('领地规划', () => {
    if (automatic || proposal) useTerritory.setState({
      ...(automatic && { lastLandTurn: turn }),
      ...(proposal && { proposals: [proposal, ...s.proposals].slice(0, 24) }),
    });
    if (proposal) {
      s.recordLog('收到待审提案 · ' + proposal.summary);
      recordTurnNotice({ turn, source: 'territory', status: 'pending', eventId: proposal.id,
        reason: '领地提案待确认 · ' + proposal.summary });
    }
  });
}

/** 正文后及按楼层重算共用。只有自动调度才写入回放记录、推进已读位置。 */
export async function proposeForStory(guard: EvolutionGuard, narrative: string, book?: TurnSettlement) {
  const automatic = !!book;
  if (!guard.current() || automatic && (book.replayLand || book.replayTeam || book.mvu?.reroll || book.mvu?.pending ||
      (useTerritory.getState().lastLandTurn ?? -1) >= guard.turn || useMp.getState().status === 'connected')) return;
  const proposal = narrative ? await generate({ guard, wish: narrative, automatic: true }) : undefined;
  if (!guard.current() || !useTerritory.getState().settings.enabled || automatic && useMp.getState().status === 'connected') return;
  const receipt = { turn: guard.turn, proposal };
  commitLandReceipt(receipt, automatic);
  if (book) book.landReceipt = receipt;
  return proposal;
}

let planning: AbortController | undefined;
/** 玩家主动请求不依赖自动演化开关，也不消费正文。读档、换局、离开当前回合后旧请求作废。 */
export async function requestLandPlan(wish: string, upgradeId?: string, nameOnly = false): Promise<TerritoryProposal> {
  const input = wish.trim() || (upgradeId ? '根据现有档案设计升级路线' : '根据现有专长和经历规划一处个性化领地');
  const turn = useMisc.getState().turnCount;
  planning?.abort();
  const abort = planning = new AbortController();
  const active = captureBackground(abort.signal);
  const current = () => active() && planning === abort && useMisc.getState().turnCount === turn;
  const guard = bindEvolutionWorld({ turn, current, latest: current, signal: active.signal });
  try {
    if (!guard.current()) throw Error('正在切换进度，请稍后重试');
    const proposal = await generate({ guard, wish: input, upgradeId, automatic: false, nameOnly });
    if (!guard.current() || !proposal) throw Error('当前进度已变化，未写入领地提案');
    commitLandReceipt({ turn, proposal }, false);
    return proposal;
  } finally {
    if (planning === abort) planning = undefined;
  }
}
