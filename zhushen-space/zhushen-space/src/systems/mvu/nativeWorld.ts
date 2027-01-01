import { defaultFaction, looksDestroyed, useFaction, type FactionRecord } from '../../store/factionStore';
import { useMisc, type MiscTask, type QuestRing } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { isTerminalTaskStatus } from '../questGuard';
import { alignNewQuestRings, currentQuestRing, ringState } from '../questRings';
import { generatedWeatherCss } from '../weatherEvolution';
import { sameWorld } from '../worldScope';
import { mvuNumericInput } from './limits';
import { isMvuHub } from './localCurrency';
import { different, row, type Data } from './nativePatch';
import { hiddenQuestType, markMainChain, pendingHandoff, questNameKey, sideQuestNames } from './questChain';
import { newMissionPenalty } from '../paradiseMission';
import { seedMainRoute } from './questGuide';
import { checkQuestDeclaration, nativeQuestStep } from './quests';

const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const str = (v: unknown) => v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const num = (v: unknown) => mvuNumericInput(v) ?? 0;
const bool = (v: unknown) => v === true || v === 1 || v === 'true' || v === '1' || v === '是';

// 快照中的空串、截取后的摘要等不一定等同于原始存档。只写本轮变动的列。
function strings<K extends string>(target: Partial<Record<K, string>>, prev: Data,
  next: Data, fields: Record<string, K>) {
  for (const [label, key] of Object.entries(fields)) if (prev[label] !== next[label]) target[key] = str(next[label]);
}

function writeMisc(before: Data, after: Data) {
  const prev = row(before.杂项), next = row(after.杂项);
  const oldWorld = str(row(before.世界).名称), newWorld = str(row(after.世界).名称);
  const live = useMisc.getState();
  const update: Partial<typeof live> = {};
  if (prev.轮回历 !== next.轮回历) update.paradiseTime = str(next.轮回历);
  if (prev._世界阶位 !== next._世界阶位) update.worldTier = str(next._世界阶位);
  if (prev._累计回合 !== next._累计回合) update.turnCount = num(next._累计回合);
  if (prev.契约者人数 !== next.契约者人数 || prev.契约者动向 !== next.契约者动向) {
    update.contractors = {
      count: prev.契约者人数 !== next.契约者人数 ? num(next.契约者人数) : live.contractors.count,
      note: prev.契约者动向 !== next.契约者动向 ? str(next.契约者动向) : live.contractors.note,
    };
  }
  if (different(prev.真相, next.真相)) update.truths = list(next.真相).map(str);
  // 原生模式直接写入世界字段，不经过 setWeather。未更新样式时不要把旧代码移给新天气。
  const supplied = prev.天气特效 !== next.天气特效;
  if (supplied || live.weatherFxKey && live.weatherFxKey !== live.weather) {
    const css = supplied && live.weather.trim() && !isMvuHub(live.worldName) ? generatedWeatherCss(next.天气特效) : '';
    update.weatherFxKey = css ? live.weather : '';
    update.weatherFxCss = css;
  }

  // 世界基础字段和新世界钱包已由调用方写入。这里同步记录，不再重置钱包或推断人物离场。
  if (newWorld !== oldWorld) {
    const records = useWorldRecord.getState();
    const turn = update.turnCount ?? live.turnCount;
    if (isMvuHub(newWorld)) {
      if (records.activeId) records.leaveActive({ turn, worldTime: str(row(before.世界).时间) });
    } else {
      const tier = update.worldTier ?? (live.worldTier || usePlayer.getState().profile.tier);
      update.worldTier = tier;
      if (!sameWorld(records.getActive()?.name, newWorld))
        records.activateWorld({ name: newWorld, tier, turn, worldTime: live.worldTime });
    }
  }
  if (Object.keys(update).length || different(before.世界, after.世界))
    useMisc.setState({ ...update, worldRevision: live.worldRevision + 1 });
}

const taskFields = {
  名称: 'name', 描述: 'desc', 进度: 'progress', 状态: 'status', 评级: 'rating', 奖励: 'reward', 惩罚: 'penalty',
  开始时间: 'startTime', 截止时间: 'endTime', 终局: 'finale', _世界: 'worldName',
} as const satisfies Record<string, keyof MiscTask>;
const ringFields = {
  目标: 'goal', 提示: 'hint', 奖励: 'reward', 惩罚: 'penalty', 开始时间: 'startTime', 截止时间: 'endTime',
  总结: 'summary', 评级: 'rating',
} as const satisfies Record<string, keyof QuestRing>;

function setRings(task: MiscTask, prev: Data, next: Data) {
  const advance = bool(next.完成本环), completed = list(next.后续达成).map(row);
  const select = prev.当前环 !== next.当前环;
  if (!advance && !select && !completed.length && !next.本环评级 && !next.本环总结 && !different(prev.分环, next.分环)) return;
  const old = list(prev.分环).map(row);
  // “本环”属于本轮提交前的活动环，不能先激活下一环再将其一并划掉。
  const origin = currentQuestRing(task)?.idx ?? task.rings?.find(r => ringState(r.status) === 'planned')?.idx;
  const rings = list(next.分环).map((raw, i): QuestRing => {
    const r = row(raw), idx = r.序号 == null ? i + 1 : num(r.序号);
    const prior = old.find(item => item.序号 === idx) ?? {};
    const ring = task.rings?.find(item => item.idx === idx);
    const value: QuestRing = ring ? { ...ring } : { idx, goal: '', status: i ? 'planned' : 'active' };
    strings(value, prior, r, ringFields);
    if (!ring && !value.summary && typeof r.进度 === 'string' && r.进度.trim()) value.summary = r.进度;
    if (r.可选 !== prior.可选) value.optional = bool(r.可选);
    value.status = ringState(r.状态 !== prior.状态 ? str(r.状态) : value.status);
    if (select && r.状态 === prior.状态) {
      if (idx === num(next.当前环) && (value.status === 'active' || value.status === 'planned')) value.status = 'active';
      else if (value.status === 'active') value.status = 'planned';
    }
    return value;
  });
  const active = origin != null ? rings.find(r => r.idx === origin)
    : !old.length ? rings.find(r => r.status === 'active') ?? rings.find(r => r.status === 'planned') : undefined;
  if (next.本环总结) {
    if (active) active.summary = str(next.本环总结);
    else task.progress = str(next.本环总结);
  }
  if (next.本环评级) (active ?? task).rating = str(next.本环评级);
  if (active && advance) active.status = 'done';
  for (const done of completed) {
    const match = rings.find(r => r.idx === num(done.序号));
    if (!match) continue;
    match.status = 'done';
    if (done.总结 != null) match.summary = str(done.总结);
    if (done.评级 != null) match.rating = str(done.评级);
  }
  if (advance || completed.length) {
    const following = rings.find(r => r.status === 'active') ?? rings.find(r => r.status === 'planned');
    if (following) following.status = 'active';
  }
  if (!old.length && !task.rings?.length && !select && !advance && !completed.length &&
      !isTerminalTaskStatus(task.status) && !list(next.分环).some(part => row(part).状态 != null)) {
    alignNewQuestRings(rings, task.progress ?? '');
  }
  task.rings = rings;
  task.currentRing = rings.find(r => r.status === 'active')?.idx;
}

// 任务编号只在当前存档内唯一。原生模式允许直接编辑字段，但旧世界、旧存档或重放前一环的
// 操作不能落到另一个同编号任务上。乐园委托没有所属世界，变更地点后仍可继续。
function matchesTask(prior: Data, existing: MiscTask | undefined, world: string) {
  if (!existing) return false;
  if ('_世界' in prior) {
    const source = str(prior._世界);
    if (source ? !sameWorld(source, existing.worldName) || !sameWorld(source, world) : !!existing.worldName) return false;
  }
  if ('_建档时间' in prior && prior._建档时间 !== (existing.addedAt ?? 0)) return false;
  if ('当前环' in prior && prior.当前环 !== (currentQuestRing(existing)?.idx ?? 0)) return false;
  return true;
}

function writeTasks(before: Data, after: Data) {
  const prev = row(before.任务), next = row(after.任务), additions = list(after.新增任务);
  if (!different(prev, next) && !additions.length) return;
  const live = useMisc.getState();
  const tasks = new Map(live.tasks.map(t => [t.id, t]));
  const archivedTasks = [...live.archivedTasks];
  const sides = sideQuestNames(live.worldName, live.lastWorldSettleAt, live.tasks, live.archivedTasks);
  let seq = Number(live.nextTaskId().slice(2));
  const worldName = isMvuHub(live.worldName) ? undefined : live.worldName;
  for (const key of Object.keys(next)) if (/^T_\d+$/.test(key)) seq = Math.max(seq, Number(key.slice(2)) + 1);
  for (const id of Object.keys(prev)) if (!Object.hasOwn(next, id) &&
    matchesTask(row(prev[id]), tasks.get(id), live.worldName)) tasks.delete(id);
  function write(key: string, raw: unknown) {
    const id = /^T_\d+$/.test(key) ? key : 'T_' + seq++;
    const prior = row(prev[key]), data = row(raw);
    const existing = tasks.get(id);
    if (Object.hasOwn(prev, key) && !matchesTask(prior, existing, live.worldName)) return;
    let task: MiscTask = { ...(existing ?? {
      id, name: key || id, desc: '', status: '进行中', kind: '支线', startTime: live.worldTime, endTime: '',
      penalty: '', reward: '', addedAt: Math.max(Date.now(), live.lastWorldSettleAt + 1), worldName,
    }) };
    strings(task, prior, data, taskFields);
    if (!existing) task.penalty = checkQuestDeclaration(data) ?? task.penalty;
    if (prior.类型 !== data.类型) {
      task.hiddenQuest = hiddenQuestType(data.类型);
      task.kind = task.hiddenQuest ? '支线' : str(data.类型) as MiscTask['kind'];
    }
    if (prior._锁定 !== data._锁定) task.locked = bool(data._锁定);
    if (prior._职业任务 !== data._职业任务) task.prof = bool(data._职业任务);
    if (prior._建档时间 !== data._建档时间) task.addedAt = num(data._建档时间);
    const step = existing && nativeQuestStep(existing, data, live.worldTime);
    if (step) Object.assign(task, step);
    else setRings(task, prior, data);
    if (!existing && !task.prof && task.kind !== '主线') {
      const name = questNameKey(task.name);
      if (sides.has(name)) return;
      sides.add(name);
    }
    if (!existing && task.kind === '主线' && !task.locked && !task.prof) {
      if (isTerminalTaskStatus(task.status) && /完成|达成|成功/.test(task.status) &&
          ((task.rings?.filter(r => !r.optional).length ?? 0) > 1 || pendingHandoff(task.progress ?? '', 1)))
        task.status = '进行中';
      task = seedMainRoute(task, live.worldName);
      newMissionPenalty(task, worldName);
      markMainChain(task);
    }
    if (isTerminalTaskStatus(task.status)) {
      tasks.delete(id);
      // 已交卷后同一次旅程的回执只补到原档。保留模型独立发布的其他主线、在办任务及跨世界重访。
      if (!existing && worldName && task.kind === '主线' && /完成|达成|成功/.test(task.status) &&
          /(?:原委托|原任务|回执|核账|核销|对账|补领|领取尾款)/.test(task.desc + ' ' + task.progress)) {
        const matches = archivedTasks.filter(t => t.kind === '主线' && !t.locked &&
          t.settledAt > live.lastWorldSettleAt && t.worldName && sameWorld(t.worldName, worldName) &&
          /完成|达成|成功/.test(t.status) && (t.name === task.name ||
            t.name.split(/[^\p{L}\p{N}]+/u).some(part => part.length >= 4 && !worldName.includes(part) && task.name.includes(part))));
        if (matches.length === 1) {
          const original = matches[0];
          const receipt = '回执 · ' + task.name + '　' + (task.progress || task.desc) + (task.reward ? '　约定报酬 ' + task.reward : '');
          if (!original.progress?.includes(receipt)) archivedTasks[archivedTasks.indexOf(original)] =
            { ...original, progress: [original.progress, receipt].filter(Boolean).join('\n') };
          return;
        }
      }
      archivedTasks.unshift({ ...task, settledAt: Date.now() });
    } else tasks.set(id, task);
  }
  for (const [key, value] of Object.entries(next)) if (different(prev[key], value)) write(key, value);
  for (const value of additions) write('', value);
  useMisc.setState({ tasks: [...tasks.values()], archivedTasks });
}

const factionFields = {
  名称: 'name', _世界: 'worldName', 类型: 'type', 规模: 'scale', 实力等级: 'powerLevel', 地盘: 'territory',
  首领: 'leader', 核心成员: 'members', 势力关系: 'relations', 目标: 'goal', 资源: 'resources', 状态: 'status',
  背景: 'background', 资产: 'assets',
} as const satisfies Record<string, keyof FactionRecord>;

function writeFactions(before: Data, after: Data) {
  const prev = row(before.势力), next = row(after.势力), additions = list(after.新增势力);
  const archive = row(before._势力归档), changedArchive = row(after._势力归档);
  if (!different(prev, next) && !different(archive, changedArchive) && !additions.length) return;
  const { worldName, worldTime, turnCount } = useMisc.getState();
  const factions = { ...useFaction.getState().factions };
  let seq = 0;
  for (const id of [...Object.keys(factions), ...Object.keys(next)]) if (/^F\d+$/.test(id)) seq = Math.max(seq, Number(id.slice(1)));
  for (const id of Object.keys(archive)) {
    if (!Object.hasOwn(changedArchive, id)) delete factions[id];
    else if (archive[id] !== changedArchive[id] && factions[id]) factions[id] = { ...factions[id], name: str(changedArchive[id]) };
  }
  for (const id of Object.keys(prev)) if (!Object.hasOwn(next, id)) delete factions[id];
  function write(key: string, raw: unknown) {
    const id = /^F\d+$/.test(key) ? key : 'F' + ++seq;
    const prior = row(prev[key]), data = row(raw);
    const faction: FactionRecord = { ...(factions[id] ?? { ...defaultFaction(id), name: key || id, worldName }),
      lastSeenTurn: turnCount, lastEvolvedTurn: turnCount, updatedAt: Date.now() };
    strings(faction, prior, data, factionFields);
    if (prior.对主角态度 !== data.对主角态度) faction.favorToPlayer = num(data.对主角态度);
    if (prior.状态 !== data.状态) {
      faction.isDestroyed = looksDestroyed(faction.status);
      faction.inCurrentWorld = !faction.isDestroyed;
    }
    function deed(value: unknown) {
      const d = row(value);
      return { time: str(d.时间 ?? worldTime), location: str(d.地点), description: str(d.描述 ?? value), addedAt: Date.now() };
    }
    if (different(prior._近期大事, data._近期大事)) {
      const old = faction.deeds ?? [];
      faction.deeds = [...old.slice(0, Math.max(0, old.length - list(prior._近期大事).length)), ...list(data._近期大事).map(deed)];
    }
    const deeds = [...list(data.新增大事), ...list(data.大事)];
    if (deeds.length) faction.deeds = [...(faction.deeds ?? []), ...deeds.map(deed)];
    factions[id] = faction;
  }
  for (const [key, value] of Object.entries(next)) if (different(prev[key], value)) write(key, value);
  for (const value of additions) write('', value);
  useFaction.setState({ factions });
}

/** 原生模式按变量映射。不从正文推断是否完成或发放奖励。 */
export function applyNativeWorld(before: Data, after: Data) {
  writeMisc(before, after);
  writeTasks(before, after);
  writeFactions(before, after);
}
