import { memberCap, useTeam } from '../../store/adventureTeamStore';
import { cleanCosmosName, cosmosNameEq, COSMOS_CATEGORIES, COSMOS_STATUSES, useCosmos, type CosmosEntity } from '../../store/cosmosStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { BUILDING_MAX_LEVEL, buildingCap, TERRITORY_EFFECT_CAP, useTerritory } from '../../store/territoryStore';
import { isHomeWorld, sameWorld } from '../worldScope';
import { availableMvuNpc } from './cast';
import { MvuValidationError } from './validation';
import { change, int, list, pick, record, same, show, text, type Apply, type Data } from './worldValidation';

function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 团体更新失败：' + why);
}
const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const named = (s: string, name: string) => !!key(name) && key(s).includes(key(name));
const hypothetical = /没有|无法|拒绝|未曾|并未|尚未|不曾|不会|暂不|不要|取消|失败|如果|假如|打算|准备|计划|想要|将要|即将|可能|传闻|听说|据说|回忆|[？?]/;
const facts = (s: string) => s.split(/[。！\n]/).filter(line => !hypothetical.test(line));
// “你看见某人建团”与“某人请你建团”都不能让玩家获得组织所有权。
function byPlayer(line: string) {
  const name = usePlayer.getState().profile.name?.trim();
  const source = (name ? line.replaceAll(name, '主角') : line).replace(/\s/g, '');
  return /(?:^|[，,：:；;「“])(?:随后|最终|此时|这时|于是|恭喜|由)?(?:你|您|主角|玩家|契约者本人)(?:[在于][^，。]{0,12}(?:乐园|大厅|空间|处|中|内|后))?(?:已|已经|成功|正式|本人|亲自|终于|决定|选择|宣布){0,4}(?:建立|获得|开辟|建成|取得|获赠|组建|成立|创立|创建)/.test(source);
}
function content(value: unknown, max = 512) {
  const v = text(value, max);
  check(key(v) && !/^(?:无|未知|不详|暂无|未命名|待定|待补充)$/.test(v), '新资料不能是占位符');
  return v;
}
function distinct(names: Set<string>, value: unknown) {
  const name = content(value, 64);
  check(!names.has(key(name)), name + ' 已存在，须沿用原条目');
  names.add(key(name));
  return name;
}
function home() {
  const world = useMisc.getState().worldName;
  return isHomeWorld(world) || sameWorld(world, usePlayer.getState().profile.homeParadise);
}
function participants() {
  const { settings } = useCosmos.getState();
  return settings.participationGate !== 'off' && (settings.participationUnlocked ||
    (settings.participationGate === 'auto' && (usePlayer.getState().profile.level >= 61 || useMisc.getState().turnCount >= 50)));
}

const entityText = { 实力: 'power', 疆域: 'territory', 资源: 'resources', 目标: 'goal', 对乐园态度: 'towardParadise' } as const;
const entityKeys = Object.keys(entityText) as (keyof typeof entityText)[];
const entityFields = [...entityKeys, '状态', '新增大事', '新增关系'];
function entityView(e: CosmosEntity) {
  return {
    名称: show(e.name), 类别: e.category, _排名: e.rank ?? null, 状态: show(e.status),
    ...Object.fromEntries(entityKeys.map(k => [k, show(e[entityText[k]])])),
    _关系: e.relations.map(v => ({ 对象: show(v.target), 关系: show(v.relation) })),
    _近况: e.deeds.slice(0, 2).map(d => show(d.desc)), 新增大事: [], 新增关系: [],
  };
}

function view() {
  const t = useTerritory.getState(), a = useTeam.getState(), c = useCosmos.getState();
  const members = (rows: { id?: string; role?: string; note?: string }[]) => Object.fromEntries(rows
    .filter(row => row.id && /^C\d+$/.test(row.id))
    .map(r => [r.id!, { 职务: show(r.role), 备注: show(r.note) }]));
  const effects = (rows: { name: string; desc: string; source?: string; locked?: boolean }[]) =>
    rows.map(e => ({ 名称: show(e.name), 说明: show(e.desc), 来源: show(e.source), _锁定: !!e.locked }));
  // 初始万族棋盘由原功能选择种子，未接触的实体不作为正文情报。
  const board = c.entities.filter(e => e.isPlayerKnown && !e.destroyed && e.status !== '覆灭' && /^[\w-]+$/.test(e.id) && !e.id.startsWith('_'));
  return {
    领地: {
      _已开辟: t.unlocked, _可开辟: !t.unlocked && home(), 开辟: false, 名称: show(t.name), 外观: show(t.appearance),
      被动产出: show(t.passiveOutput), _等级: t.level, _建设进度: t.buildProgress, 增加进度: 0, _建筑上限: buildingCap(t.level),
      建筑: Object.fromEntries(t.buildings.map(b => [b.id, { 名称: show(b.name), 等级: b.level, 外观: show(b.appearance),
        效果: show(b.effect), 说明: show(b.description) }])),
      新增建筑: [], 成员: members(t.members), 新增成员: [], 效果: effects(t.effects), 新增效果: [],
    },
    冒险团: {
      _已建立: a.established, _已解散: a.disbanded, 建立: false, 名称: show(a.name), _阶位: a.rank,
      _团长: a.established ? show(a.leaderId || 'B1') : '', _考核: a.assessment.status,
      _经验: a.teamExp, 增加经验: 0, _活跃度: a.activity, 增加活跃度: 0, _成员上限: memberCap(a.rank),
      成员: members(a.members), 新增成员: [], 效果: effects(a.perks), 新增效果: [],
      _近期大事: a.deeds.slice(-3).map(d => show(d.description)), 新增大事: [],
    },
    万族: {
      _已有棋盘: !!c.entities.length, _允许主角参与: participants(),
      实体: Object.fromEntries(board.map(e => [e.id, entityView(e)])), 新增实体: [],
    },
  };
}

const rules = [
  '  领地:', '    type: object', '    check:',
  '      - 仅可开辟且正文明确主角在乐园获得永久基地时，replace /领地/开辟 为 true，写实际名称、外观、被动产出，未取名可留空。临时据点、他人产业不算。仓库转存由原功能办理。',
  '      - 明确建成才 insert /领地/新增建筑/-，例 {"名称":"药房","外观":"白石拱顶","效果":"提供配药工作台","说明":"沿墙设药柜"}。现有建筑仅补空栏，实际升级时等级加一，最高五级。建设贡献按事实填增加进度，最多 30。',
  '  冒险团:', '    type: object', '    check:',
  '      - 仅主角本人正式建立永久冒险团才 replace /冒险团/建立 为 true，填写团名并记录新增大事。临时组队、加入他人团队、解散后重建不可代办。团长、派遣、阶位、考核只读。原团完成任务、击败强敌等实际贡献才填增加经验与增加活跃度，各至多 30。新增大事每项填写描述，可填时间和地点。',
  '      - 领地和冒险团各自维护新增成员与新增效果。例 insert /冒险团/新增成员/- 填 {"编号":"C2","职务":"斥候","备注":"夜间巡逻"}。招募限正文明确加入的在场已建档人物，已有成员按编号改职务与备注。获得长期效果填名称、说明、来源，已有按序号补缺，锁定不可改。',
  '  万族:', '    type: object', '    check:',
  '      - 只维护已建立棋盘，正文点名才按 /万族/实体/编号 增量更新。未解锁参与不可因主角改变态度，排名、种子、纪元由原系统处理。已有实体新增大事为一句具体结果，新增关系各项含对象与关系。',
  '      - 初次确认新的宏观实体才 insert /万族/新增实体/-，普通组织归势力。类别限种族、文明组织、原生世界、神灵、深渊。状态限' + COSMOS_STATUSES.join('、') + '。例 {"名称":"雾裔","类别":"种族","状态":"稳固","实力":"擅长隐匿","疆域":"雾海","资源":"雾晶","目标":"守住航道","对乐园态度":"保持中立","新增大事":["雾裔关闭北航道，商船改道"]}',
].join('\n');

const origins = new WeakMap<object, { world: string; boundary: number }>();
export function buildCommunities(): { data: Data; rules: string } {
  const data = view(), m = useMisc.getState();
  origins.set(data.领地, { world: m.worldName, boundary: m.lastWorldSettleAt });
  return { data, rules };
}

function subTables(kind: '领地' | '冒险团', before: ReturnType<typeof view>[typeof kind], diff: Data, lines: string[], steps: Apply[]) {
  const team = kind === '冒险团', a = useTeam.getState(), t = useTerritory.getState();
  const store = team ? a : t;
  const target = team ? /冒险团|团员|团长|入团/ : /领地|基地|驻地|据点/;
  const context = (s: string) => target.test(s) || named(s, store.name || String(diff.名称 ?? ''));
  const member = (id: string, value: Data, fresh: boolean) => {
    const n = useNpc.getState().npcs[id];
    check(/^C\d+$/.test(id) && n && availableMvuNpc(n) && n.onScene && (!team || id !== a.leaderId),
      '成员须是已在场且未派遣的有效人物，团长只读');
    const name = n.name.split('|')[0];
    check(lines.some(s => named(s, name) && context(s) && (!fresh || /加入|受雇|招募|入团|常驻|任命/.test(s))),
      name + ' 缺少本轮' + kind + '成员变动依据');
    const patch = { ...('职务' in value ? { role: content(value.职务, 80) } : {}),
      ...('备注' in value ? { note: text(value.备注, 240, true) } : {}) };
    steps.push(() => {
      const live = useNpc.getState().npcs[id];
      check(live && live.name === n.name && availableMvuNpc(live) && live.onScene, name + '已不在场');
      if (team) a.upsertMember(id, patch); else t.addMember(id, patch);
    });
  };
  if ('成员' in diff) {
    const table = record(diff.成员, Object.keys(before.成员));
    for (const [id, old] of Object.entries(before.成员)) {
      const changed = change(old, table[id], ['职务', '备注']);
      if (Object.keys(changed).length) member(id, changed, false);
    }
  }
  if ('新增成员' in diff) {
    const seen = new Set(store.members.map(m => m.id));
    const rows = list(diff.新增成员, 6);
    check(!team || a.members.length + rows.length <= memberCap(a.rank), '冒险团人数已满');
    for (const raw of rows) {
      const v = record(raw, ['编号', '职务'], ['备注']);
      const id = text(v.编号, 24);
      check(!seen.has(id), '成员重复');
      seen.add(id);
      member(id, v, true);
    }
  }
  const names = new Set(before.效果.map(e => key(e.名称)));
  const effect = (name: string, desc: string, source: string) => {
    check(lines.some(s => context(s) && (named(s, name) || named(s, source)) &&
      /效果|增益|解锁|授权|获得|建成|升级|赋予|奖励|完成/.test(s)), name + ' 缺少' + kind + '效果依据');
    steps.push(() => team ? a.upsertPerk({ name, desc, source }) : t.upsertEffect({ name, desc, source }));
  };
  if ('效果' in diff) {
    const updated = list(diff.效果, before.效果.length);
    check(updated.length === before.效果.length, '不能删除已有效果');
    before.效果.forEach((old, i) => {
      const patch = change(old, updated[i], ['说明', '来源']);
      if (!Object.keys(patch).length) return;
      check(!old._锁定 && (!('说明' in patch) || !old.说明) && (!('来源' in patch) || !old.来源), '锁定或已有的效果不可覆盖');
      effect(old.名称, content('说明' in patch ? patch.说明 : old.说明), content('来源' in patch ? patch.来源 : old.来源, 160));
    });
  }
  if ('新增效果' in diff) for (const raw of list(diff.新增效果, 4)) {
    const v = record(raw, ['名称', '说明', '来源']);
    const name = distinct(names, v.名称);
    check(team || names.size <= TERRITORY_EFFECT_CAP, '领地效果已达上限');
    effect(name, content(v.说明), content(v.来源, 160));
  }
}

function territory(old: ReturnType<typeof view>['领地'], value: unknown, lines: string[], own: string[], steps: Apply[]) {
  const t = useTerritory.getState();
  const diff = change(old, value, ['开辟', '名称', '外观', '被动产出', '增加进度', '建筑', '新增建筑', '成员', '新增成员', '效果', '新增效果']);
  if (!Object.keys(diff).length) return;
  const name = '名称' in diff ? content(diff.名称, 64) : old.名称;
  const context = (s: string) => named(s, name) || /领地|基地|驻地|据点/.test(s);
  if (!t.unlocked) {
    check(diff.开辟 === true && old._可开辟 && own.some(s => /建立|获得|开辟|建成|取得|获赠/.test(s) &&
      /领地|基地|驻地|据点/.test(s) && !/临时|暂住|借用/.test(s) && (!name || named(s, name))), '缺少主角在乐园取得领地的依据');
    const appearance = content(diff.外观);
    steps.push(() => t.unlock({ name, appearance }));
  } else {
    check(!('开辟' in diff) && (!('名称' in diff) || (!old.名称 && lines.some(s => named(s, name)))), '不能重建或改名已有领地');
  }
  check(lines.some(context), '正文没有领地变化依据');
  const patch = { ...('名称' in diff ? { name } : {}), ...('外观' in diff ? { appearance: content(diff.外观) } : {}),
    ...('被动产出' in diff ? { passiveOutput: content(diff.被动产出) } : {}) };
  if (Object.keys(patch).length) steps.push(() => t.setTerritory(patch));
  if ('建筑' in diff) {
    const table = record(diff.建筑, Object.keys(old.建筑));
    for (const [id, b] of Object.entries(old.建筑)) {
      const d = change(b, table[id], ['等级', '效果', '外观', '说明']);
      if (!Object.keys(d).length) continue;
      check(lines.some(s => named(s, b.名称) && (!('等级' in d) || /升级|改建|扩建|升至/.test(s))) &&
        (!('外观' in d) || !b.外观) && (!('效果' in d) || !b.效果) && (!('说明' in d) || !b.说明), '建筑只允许补空或按正文升级');
      const level = '等级' in d ? int(d.等级, b.等级 + 1, Math.min(b.等级 + 1, BUILDING_MAX_LEVEL)) : b.等级;
      const row = { name: b.名称, level, appearance: '外观' in d ? content(d.外观) : b.外观,
        description: '说明' in d ? content(d.说明) : b.说明, effect: '效果' in d ? content(d.效果) : b.效果 };
      steps.push(() => t.upsertBuilding(row));
    }
  }
  if ('新增建筑' in diff) {
    const names = new Set(t.buildings.map(b => key(b.name)));
    const rows = list(diff.新增建筑, 6);
    check(rows.length + t.buildings.length <= old._建筑上限, '超过建筑上限');
    for (const row of rows) {
      const v = record(row, ['名称', '外观', '效果', '说明']);
      const name = distinct(names, v.名称);
      check(lines.some(s => named(s, name) && /建成|建造|竣工|落成|新建|建立|完成施工|自带/.test(s)), name + ' 尚未建成');
      const next = { name, appearance: content(v.外观), effect: content(v.效果), description: content(v.说明) };
      steps.push(() => t.upsertBuilding(next));
    }
  }
  if ('增加进度' in diff) {
    check(lines.some(s => context(s) && /建成|升级|扩建|投入|建设|常驻/.test(s)), '建设进度缺少依据');
    const amount = int(diff.增加进度, 1, 30);
    steps.push(() => t.addProgress(amount));
  }
  subTables('领地', old, diff, lines, steps);
}

function team(old: ReturnType<typeof view>['冒险团'], value: unknown, lines: string[], own: string[], steps: Apply[]) {
  const a = useTeam.getState();
  const diff = change(old, value, ['建立', '名称', '增加经验', '增加活跃度', '成员', '新增成员', '效果', '新增效果', '新增大事']);
  if (!Object.keys(diff).length) return;
  const name = '名称' in diff ? content(diff.名称, 64) : a.name;
  const context = (s: string) => named(s, name) || /冒险团|本团|全团/.test(s);
  if (!a.established) {
    check(!a.disbanded && diff.建立 === true && name && own.some(s => named(s, name) &&
      /(?:建立|组建|成立|创立|创建|组建了).{0,38}冒险团/.test(s) && /永久|正式/.test(s) && !/临时|加入|受邀/.test(s)),
    '未见主角正式建立永久冒险团');
    steps.push(() => a.establish({ name }));
  } else check(!a.disbanded && !('建立' in diff) && !('名称' in diff), '不能重建、复活或改名冒险团');
  check(lines.some(context), '正文缺少冒险团依据');
  for (const field of ['增加活跃度', '增加经验'] as const) if (field in diff) {
    check(a.established && lines.some(s => context(s) && /完成|击杀|击败|取得|获取|获得|贡献|凯旋/.test(s)), '团体贡献缺少依据');
    const amount = int(diff[field], 1, 30);
    steps.push(() => field === '增加经验' ? a.addExp(amount) : a.addActivity(amount));
  }
  if ('新增大事' in diff) {
    const names = new Set(a.deeds.map(d => key(d.description)));
    for (const raw of list(diff.新增大事, 3)) {
      const v = record(raw, ['描述'], ['时间', '地点']);
      const description = content(v.描述), time = text(v.时间, 64, true), location = text(v.地点, 160, true);
      check(!names.has(key(description)), '冒险团大事重复');
      names.add(key(description));
      steps.push(() => a.appendDeed({ description, time: time || useMisc.getState().worldTime, location }));
    }
  }
  subTables('冒险团', old, diff, lines, steps);
}

function cosmos(old: ReturnType<typeof view>['万族'], value: unknown, lines: string[], steps: Apply[]) {
  const c = useCosmos.getState();
  const diff = change(old, value, ['实体', '新增实体']);
  if (!Object.keys(diff).length) return;
  check(old._已有棋盘, '请先在万族面板建立棋盘');
  const seen = new Set(c.entities.map(e => key(cleanCosmosName(e.name))));
  function prepare(name: string, v: Data, prev?: CosmosEntity) {
    const relevant = lines.filter(s => named(s, name));
    check(relevant.length, name + ' 缺少本轮依据');
    const patch: Partial<CosmosEntity> & { name: string } = { name };
    if (!prev) {
      patch.category = pick(v.类别, COSMOS_CATEGORIES);
      check(patch.category !== '乐园', '不能新建乐园');
      patch.isPlayerKnown = true;
    }
    if ('状态' in v) {
      const status = pick(v.状态, COSMOS_STATUSES);
      check(status !== '覆灭' || (prev && prev.category !== '乐园' &&
        relevant.some(s => /(?:已经|正式|彻底|已)覆灭/.test(s) && !/濒临|危机|险些/.test(s))), '万族覆灭缺少依据或属于乐园');
      check(prev?.status !== '封印' || relevant.some(s => /复苏|解封/.test(s)), '封印未解除');
      patch.status = status;
    }
    if (prev && '对乐园态度' in v) check(old._允许主角参与, '宏观参与尚未解锁');
    for (const label of entityKeys) if (label in v) patch[entityText[label]] = content(v[label]);
    if ('新增关系' in v) {
      const targets = new Set<string>();
      const relations = [...(prev?.relations ?? [])];
      for (const raw of list(v.新增关系, 6)) {
        const r = record(raw, ['对象', '关系']);
        const target = distinct(targets, r.对象), relation = content(r.关系);
        check(!cosmosNameEq(name, target) && relevant.some(s => named(s, target)), '关系缺少另一方依据');
        const idx = relations.findIndex(x => cosmosNameEq(x.target, target));
        if (idx < 0) relations.push({ target, relation }); else relations[idx] = { target, relation };
      }
      patch.relations = relations;
    }
    if ('新增大事' in v) {
      const names = new Set((prev?.deeds ?? []).map(d => key(d.desc)));
      patch.deeds = list(v.新增大事, 2).map(raw => {
        const desc = content(raw);
        check(!names.has(key(desc)), '万族大事已记录');
        names.add(key(desc));
        return { desc };
      });
    }
    check(prev || patch.deeds?.length, '万族首建须记录本轮大事');
    steps.push(() => {
      c.upsertEntity(patch);
      c.markEvolved(name, useMisc.getState().turnCount);
    });
  }
  if ('实体' in diff) {
    const table = record(diff.实体, Object.keys(old.实体));
    for (const [id, e] of Object.entries(old.实体)) {
      const d = change(e, table[id], entityFields);
      if (!Object.keys(d).length) continue;
      const found = c.entities.filter(x => x.id === id || cosmosNameEq(x.name, e.名称));
      check(found.length === 1 && found[0].id === id, '万族编号或名称歧义');
      prepare(e.名称, d, found[0]);
    }
  }
  if ('新增实体' in diff) for (const raw of list(diff.新增实体, 3)) {
    const v = record(raw, ['名称', '类别', '状态', ...entityKeys, '新增大事'], ['新增关系']);
    const name = distinct(seen, cleanCosmosName(content(v.名称, 64)));
    prepare(name, v);
  }
}

/** 仅生成写入计划，避免每轮重复演化。与主角、NPC 和势力共用同一正文事务。 */
export function planCommunities(before: Data, after: Data, narrative: string): Apply {
  const t = useTerritory.getState(), a = useTeam.getState(), c = useCosmos.getState(), m = useMisc.getState();
  const origin = before.领地 && typeof before.领地 === 'object' ? origins.get(before.领地) : undefined;
  check(!origin || (origin.world === m.worldName && origin.boundary === m.lastWorldSettleAt), '所属世界已变化');
  const current = view(), steps: Apply[] = [];
  const lines = facts(narrative);
  const own = lines.flatMap(s => s.split(/[；;]/)).filter(byPlayer);
  try {
    same(current, before);
    const next = record(after, Object.keys(current));
    territory(current.领地, next.领地, lines, own, steps);
    team(current.冒险团, next.冒险团, lines, own, steps);
    cosmos(current.万族, next.万族, lines, steps);
  } catch (error) {
    if (error instanceof MvuValidationError && error.message.startsWith('MVU 杂项更新失败')) {
      throw new MvuValidationError(error.message.replace('MVU 杂项更新失败', 'MVU 团体更新失败'));
    }
    throw error;
  }
  return () => {
    if (!steps.length) return;
    const now = useMisc.getState();
    check(useTerritory.getState() === t && useTeam.getState() === a && useCosmos.getState() === c &&
      m.worldName === now.worldName && m.lastWorldSettleAt === now.lastWorldSettleAt && m.turnCount === now.turnCount,
    '团体档案或世界已改变');
    steps.forEach(apply => apply());
  };
}
