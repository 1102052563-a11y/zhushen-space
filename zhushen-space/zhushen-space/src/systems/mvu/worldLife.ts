import { useMisc, type WorldEvent } from '../../store/miscStore';
import { isEventDue, narrativeEventView, scopeOf, visibilityOf } from '../worldEvent';
import { IMPACT_LEVELS, isDue, worldRumors } from '../rumor';
import { sameWorld } from '../worldScope';
import { change, check, list, pick, record, show, text, type Apply, type Data } from './worldValidation';

const eventFields = ['名称', '地点', '描述', '日期', '范围', '参与角色', '结算条件', '可见性', '公开痕迹', '知情者', '到期'];
const updateFields = ['进展', '结局', '落幕总结', '已显露'];
const rumorFields = ['名称', '影响力', '流传范围', '新增节点', '移除'];
const nodeFields = ['日期', '时效', '真相', '流传版本', '偏差', '诱因'];
const nameKey = (name?: string) => (name ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function register(names: Set<string>, name: string | undefined, label: string) {
  const key = nameKey(name);
  check(key && !/^(未知|待定|未命名|暂无|无)$/.test(key), label + '名称不能是占位符');
  check(!names.has(key), label + '名称重复，请沿用原编号');
  names.add(key);
}

export const lifeRules = [
  '  世界事件:',
  '    type: object',
  '    check:',
  '      - 仅更新本世界已有编号的名称、日期、地点、描述、范围、参与角色、知情者、可见性、公开痕迹、结算条件和到期。把新进展写入 进展，既有脉络不可改写。',
  '      - 事件到期时明确展期或令结局为 historic、derived 或 faded，另填落幕总结。已落幕事件只可在正文确实显露时将 已显露 改为 true。待派生事件可作为新增任务的来源。',
  '      - 隐秘事件与占卜锚不向正文透露。trace 只可改公开痕迹或在正文实际揭露时转 known 或 direct；其余角色不得知晓秘密。',
  '  新增世界事件:',
  '    type: array',
  '    check:',
  '      - 仅对影响格局的事件 insert /新增世界事件/-，必填名称、描述、地点，可选日期、范围（region 或 background）、参与角色、结算条件、到期、可见性（known、direct、hidden 或 trace）、公开痕迹、知情者。trace 必填公开痕迹。',
  '      - 首次按下面结构填全可确认的参与者、影响范围、起因、现实后果和结束条件。未定日期由前端按推进后的时间填入，不虚构到期日。后续沿用原编号追加进展。示例 {"名称":"山门封锁","地点":"北门","描述":"暴雪堵塞山道，商队停止通行","参与角色":"守门卫队","范围":"region","结算条件":"清雪后重开城门","可见性":"known","知情者":"城镇居民"}',
  '  传闻:',
  '    type: object',
  '    check:',
  '      - 可改名称、影响力、流传范围；到期或传播变化时 insert /传闻/R_编号/新增节点/-，旧节点只读。NPC 只能获悉流传版本，不能从传闻认定真相。明确消散时才把移除设为 true。',
  '  新增传闻:',
  '    type: array',
  '    check:',
  '      - insert /新增传闻/- 必填名称与流传版本，可选影响力（' + IMPACT_LEVELS.join('、') + '）、流传范围。新传闻和追加节点都要写流传版本，可写日期、时效、真相、偏差、诱因。真相和偏差仅用于内部记录。',
  '      - 首次交代消息从哪来、传到哪里、如何失真，按实际证据补齐时效与内部真相。传播变化沿原编号追加，街谈巷议不能直接当成事件事实。示例 {"名称":"雪妖出没","流传版本":"有人说雪山上出现了白影","影响力":"局部焦点","流传范围":"城北集市","诱因":"山门封锁"}',
].join('\n');

function eventView(e: WorldEvent, worldTime: string) {
  const trace = visibilityOf(e) === 'trace';
  // 只给已显露的事实。暗流表象不反推事件名、参与者、判定条件、历史或走向锚。
  return {
    _世界: show(e.worldName), _已落幕: !!e.settledAt, _已到期: isEventDue(e, worldTime),
    _待派生: !trace && !!e.settledAt && e.outcome === 'derived' && !e.derivedAt,
    _显露状态: e.reveal?.state || '', _显露次数: e.reveal?.attempts ?? 0,
    可见性: visibilityOf(e), 公开痕迹: show(e.publicTrace), 知情者: show(e.knownBy),
    ...(trace ? {} : {
      名称: show(e.name), 地点: show(e.location), 日期: show(e.time), 描述: show(e.desc), 范围: scopeOf(e),
      参与角色: show(e.actors), 结算条件: show(e.settleCond), 到期: show(e.due),
      脉络: (e.chain ?? []).map(node => ({ 日期: show(node.date), 内容: show(node.text) })),
      进展: '', 结局: e.outcome || '', 落幕总结: '',
    }),
    已显露: e.reveal?.state === 'delivered',
  };
}

export function lifeView() {
  const m = useMisc.getState();
  const events = m.worldEvents.filter(e => /^W_\d+$/.test(e.id) && (!e.worldName || sameWorld(e.worldName, m.worldName)) &&
    visibilityOf(e) !== 'hidden' && (e.visibility !== 'trace' || narrativeEventView(e)) &&
    (!e.settledAt || e.reveal?.state === 'pending' || (e.outcome === 'derived' && !e.derivedAt)));
  const rumors = worldRumors(m.rumors, m.worldName, sameWorld).filter(r => /^R_\d+$/.test(r.id));
  return {
    世界事件: Object.fromEntries(events.map(e => [e.id, eventView(e, m.worldTime)])), 新增世界事件: [],
    传闻: Object.fromEntries(rumors.map(r => [r.id, {
      名称: show(r.name), 影响力: r.impact, 流传范围: show(r.scope), _世界: show(r.worldName),
      _已到期: isDue(r, m.worldTime, m.turnCount), _建档时间: r.createdAt,
      历程: r.nodes.map(n => ({ 序号: n.seq, 日期: show(n.date), 时效: show(n.expire), 回合: n.turn, 流传版本: show(n.told) })),
      新增节点: [], 移除: false,
    }])), 新增传闻: [],
  };
}

function eventPatch(v: Data, world: string) {
  const patch: Partial<Omit<WorldEvent, 'id'>> = {};
  if ('名称' in v) patch.name = text(v.名称, 100);
  if ('日期' in v) patch.time = text(v.日期, 64);
  if ('地点' in v) {
    const location = text(v.地点, 160);
    patch.location = world && !location.includes(world) ? world + ' ' + location : location;
  }
  if ('描述' in v) patch.desc = text(v.描述, 1024);
  if ('范围' in v) patch.scope = pick(v.范围, ['region', 'background']);
  if ('参与角色' in v) patch.actors = text(v.参与角色, 320, true);
  if ('结算条件' in v) patch.settleCond = text(v.结算条件, 320, true);
  if ('到期' in v) patch.due = text(v.到期, 64, true);
  if ('可见性' in v) patch.visibility = pick(v.可见性, ['known', 'direct', 'trace', 'hidden']);
  if ('公开痕迹' in v) patch.publicTrace = text(v.公开痕迹, 512, true);
  if ('知情者' in v) patch.knownBy = text(v.知情者, 320, true);
  return patch;
}

function node(v: Data) {
  return {
    date: text(v.日期, 64, true) || undefined, expire: text(v.时效, 64, true),
    truth: text(v.真相, 512, true), told: text(v.流传版本, 512),
    drift: text(v.偏差, 512, true), cause: text(v.诱因, 512, true),
  };
}

export function planLife(before: ReturnType<typeof lifeView>, next: Data, steps: Apply[]) {
  const m = useMisc.getState();
  const events = record(next.世界事件, Object.keys(before.世界事件));
  const eventNames = new Set(m.worldEvents.filter(e => !e.worldName || sameWorld(e.worldName, m.worldName)).map(e => nameKey(e.name)));
  for (const [id, e] of Object.entries(before.世界事件)) {
    const allowed = e._已落幕 ? ['已显露'] : e.可见性 === 'trace' ? ['公开痕迹', '可见性'] : [...eventFields, ...updateFields];
    const v = change(e, events[id], allowed);
    if (!Object.keys(v).length) continue;
    check(m.worldEvents.filter(w => w.id === id).length === 1, '事件编号冲突');
    if ('已显露' in v) {
      check(e._显露状态 === 'pending' && v.已显露 === true, '没有待显露的事件');
      steps.push(() => m.updateWorldEvent(id, { reveal: { state: 'delivered', attempts: e._显露次数 } }));
    }
    const patch = eventPatch(v, m.worldName);
    if (patch.name && nameKey(patch.name) !== nameKey('名称' in e ? e.名称 : '')) register(eventNames, patch.name, '事件');
    if (e.可见性 === 'trace' && patch.visibility) check(['known', 'direct'].includes(patch.visibility), '表象只能转公开或亲历');
    check((patch.visibility ?? e.可见性) !== 'trace' || !!(patch.publicTrace ?? e.公开痕迹), '只有表象的事件必须有公开痕迹');
    if (Object.keys(patch).length) steps.push(() => m.updateWorldEvent(id, patch));
    if ('进展' in v) {
      const progress = text(v.进展, 1024);
      steps.push(() => m.appendEventChain(id, { text: progress }));
    }
    check(('结局' in v) === ('落幕总结' in v), '事件结局必须和落幕总结一起提交');
    if ('结局' in v) {
      const outcome = pick(v.结局, ['historic', 'derived', 'faded']);
      const summary = text(v.落幕总结, 512);
      check(outcome !== 'derived' || patch.visibility !== 'hidden', '隐秘事件不可直接派生任务');
      steps.push(() => m.settleWorldEvent(id, outcome, summary));
    }
  }
  for (const row of list(next.新增世界事件, 6)) {
    const v = record(row, ['名称', '描述', '地点'], eventFields);
    const patch = eventPatch(v, m.worldName);
    register(eventNames, patch.name, '事件');
    check(patch.visibility !== 'trace' || patch.publicTrace, '表象事件缺少公开痕迹');
    steps.push(() => {
      const time = patch.time ?? useMisc.getState().worldTime;
      m.addWorldEvent({ ...patch, time, location: patch.location!, desc: patch.desc!, chain: [{ date: time, text: patch.desc! }] });
    });
  }

  const rumors = record(next.传闻, Object.keys(before.传闻));
  const names = new Set(Object.values(before.传闻).map(r => nameKey(r.名称)));
  for (const [id, r] of Object.entries(before.传闻)) {
    const v = change(r, rumors[id], rumorFields);
    if (!Object.keys(v).length) continue;
    check(m.rumors.filter(row => row.id === id).length === 1, '传闻编号冲突');
    if ('移除' in v) {
      check(v.移除 === true && Object.keys(v).length === 1, '删除传闻时不可同时改写');
      steps.push(() => m.removeRumor(id));
      continue;
    }
    const patch = {
      ...('名称' in v ? { name: text(v.名称, 100) } : {}),
      ...('影响力' in v ? { impact: pick(v.影响力, IMPACT_LEVELS) } : {}),
      ...('流传范围' in v ? { scope: text(v.流传范围, 160, true) } : {}),
    };
    if (patch.name && nameKey(patch.name) !== nameKey(r.名称)) register(names, patch.name, '传闻');
    if (Object.keys(patch).length) steps.push(() => m.updateRumor(id, patch));
    if ('新增节点' in v) for (const added of list(v.新增节点)) {
      const detail = node(record(added, ['流传版本'], nodeFields));
      steps.push(() => m.appendRumorNode(id, detail));
    }
  }
  for (const row of list(next.新增传闻, 5)) {
    const v = record(row, ['名称', '流传版本'], ['影响力', '流传范围', ...nodeFields]);
    const name = text(v.名称, 100);
    register(names, name, '传闻');
    const impact = v.影响力 === undefined ? IMPACT_LEVELS[0] : pick(v.影响力, IMPACT_LEVELS);
    const scope = text(v.流传范围, 160, true);
    const detail = node(v);
    steps.push(() => { m.addRumor({ name, impact, scope, node: detail }); });
  }
}
