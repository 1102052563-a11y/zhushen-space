import { usePlayer } from '../store/playerStore';
import { realmIdentity, isRealmHub } from './realmIdentity';
import { isMainQuest, useMisc, type MiscTask } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { sameWorld } from './worldScope';
import { isSuccessSettleStatus, isTerminalTaskStatus } from './questGuard';
import { currentQuestRing } from './questRings';
import { requestsSettlement } from './settlementIntent';
import { missionSituation } from './missionSituations';

// 按原著各方的侧重设计本作委托。战场特例、违规者赎罪与普通世界任务分开。
export const missionStyles = {
  轮回乐园: ['高危、少援、允许独行破局。限时夺取关键物、猎杀强敌或逆转失控局势，用情报和战果解锁更危险的目标。强制主线通常失败即强行处决（抹杀）。', realmIdentity('轮回乐园').penalty],
  天启乐园: ['资源勘探与交付，优先用现场已有的货物、材料或运力。', realmIdentity('天启乐园').penalty],
  死亡乐园: ['高强度猎杀和战场攻坚。追踪目标、切断退路、限时斩首并带回凭证。惩罚严厉，关键战争任务失败可直接处决。', realmIdentity('死亡乐园').penalty],
  圣域乐园: ['围绕承诺、授权和履约展开，只有当地确有教团时才引入宗教仪式。', realmIdentity('圣域乐园').penalty],
  圣光乐园: ['治疗、救援和团队协防。先查明伤源，再净化、护送并核验幸存者。重视团队纪律，常规失败以属性损失为主，不套用伤害队友的专门处分。', realmIdentity('圣光乐园').penalty],
  守望乐园: ['阵地防御、抗击侵蚀和掩护撤退。先稳固屏障，再调配稀缺补给并坚守关键节点。失守重罚，重大防线崩溃可约定处决。', realmIdentity('守望乐园').penalty],
  曙光乐园: ['隐蔽渗透与阵营博弈，调查消息来源并保护知情者，不假定角色是违规者。', realmIdentity('曙光乐园').penalty],
} as const;

function style(home: string) {
  const name = home.trim().replace(/乐园$/, '') + '乐园';
  return Object.hasOwn(missionStyles, name) ? missionStyles[name as keyof typeof missionStyles] : undefined;
}

// 按任务中的角色和资源分配行动，不把某个副本的地点、人物和道具带到另一个世界。
// 三列分别为可执行的切入动作、可核验的交接结果、必须由玩家决定的机会成本。
const approaches = {
  轮回乐园: ['独自击败拦路的强敌，或切断眼前威胁赖以运作的关键一环', '现场复验威胁已失效，原先被阻的行动得以继续', '正面破局能抢时间，也会暴露自己。先找弱点能降低受伤风险，却会错过先机'],
  天启乐园: ['勘探并清点主线所需的稀缺物资，先取得一批可用份额', '交付给实际使用者，核对可用数量、途中损耗和余量', '先运少量可迅速解急，但得再跑一趟。集中交付更省运力，却可能整批受损'],
  死亡乐园: ['追踪威胁源的行迹，锁定其下一次出现的位置，截断它转移的路线', '核实目标身份，带回足以证明它已无法再行动的独有凭据', '立即截击能阻止脱身，却可能认错目标。跟踪复核则可能失去拦截机会'],
  圣域乐园: ['向掌握许可的一方核实誓约或约定，查清谁有权兑现承诺', '让见证者当场核验是否履行誓约，取得有效授权或当众撤销伪造的凭信', '公开质证能迅速定夺，却会得罪一方。私下争取见证可保关系，却得让渡条件'],
  圣光乐园: ['找到最先陷入险境的人，先解除直接伤害，再将其护送到安全处', '让接应者清点获救与失联者，确认获救者能安全留下', '先救最危急的一人可能错过整批转移。先组织疏散则要承担重伤者恶化的风险'],
  守望乐园: ['选定失守就会中断主线的要点，安排轮替和补给，掩护同伴完成交接', '守到接替者到位，复核通路仍能使用并点清撤回人员', '前移防线能争取时间，却拉长补给线。固守窄口则必须放弃外围'],
  曙光乐园: ['借本地身份隐蔽潜入，核对一条会影响主线决策的情报，留下可查证的副本', '隐去来源后交给需要它的人，用另一条独立线索核实真伪', '立即揭露能改变眼前局势，却可能暴露线人。延迟交接能保住身份，却会丧失时效'],
} satisfies Record<keyof typeof missionStyles, [string, string, string]>;

// 同样的世界危机，各园改变的对象不同。依次为中段资源取舍、终段实测、离场前仍可观察的影响。
const outcomes = {
  轮回乐园: ['把暴露的破绽用来夺取主动权。硬闯可保住时机，拆掉关键支点却可能连自己的退路也一起毁掉',
    '抓住短暂空隙强行逆转局面。看原先受制的一方能否趁机行动、阻断机制能否再次启动',
    '点出谁抢到了主动权、哪项威胁已失效、哪条退路仍有代价'],
  天启乐园: ['把已掌握的稀缺资源分给最急的一端，还是保留余量完成接下来的周转。调走一份，就少一份备用',
    '让真正短缺的一方现场投入使用。以能否持续运转、实际可用量和短缺处验收，账面总数不能代替可用量',
    '跟到第一批实际使用者，说明什么恢复运转、谁还要等待，损耗与余量不凭空补齐'],
  死亡乐园: ['利用行迹逼出目标的最后退路。立即截断可免再袭，尾随则可能找到根源也可能失去接触',
    '在目标转移前截停威胁源，核实身份和处置结果。让受威胁者从追击是否中止判断成败，失踪、拘押、击杀严格区分',
    '落在追击停止或仍未停止的现场，交代谁摆脱追猎、目标还能否行动，未知去向留白'],
  圣域乐园: ['兑现已获承诺来换取对方实际履约，或放弃部分条件保住盟友。核对承诺由谁承担，不把口头应允算成兑现',
    '让有权的一方实际执行承诺。用此前被拒的人能否行使权利验收，同时保留担保方仍须履行的义务',
    '写获准者实际行使了什么权利，谁还负有义务，失信又使哪一方撤回支持'],
  圣光乐园: ['把有限的照护时间用来稳定最危险的一人，还是先排除会波及更多人的伤源。已救的人会影响转移速度',
    '沿最脆弱者的处境收尾。看危险解除后能否自主行动或持续得到照护，区分脱险、暂稳与完全康复',
    '从受助者的动作和接应能力收尾，区分谁已能自理、谁还需要照护，保留未治伤势'],
  守望乐园: ['调走一处值守力量去补另一处缺口，或缩短防线保住撤离窗口。写出被抽空的一侧还能支撑多久',
    '让最后一队或最慢的一人实际通过要点，检验主角离开后接替者还能否守住，防守成功不等于外围无损',
    '看最后一批人到了哪里，谁在接守，哪些地带因收缩防线暂不能再用'],
  曙光乐园: ['让一条真实消息只到达能改变局势的人，或保住隐蔽身份等待时机。越早干预越可能留下反查痕迹',
    '通过对方实际改变部署或失去误导能力验证干预。让受益者避开原有风险，检验消息源是否安全，勿公开隐线',
    '从一处已证实的行动变化反映暗中影响。只报暴露范围，隐去未公开的来源和幕后身份'],
} satisfies Record<keyof typeof missionStyles, [string,string,string]>;

export function departureFocus(home?: string, task?: MiscTask) {
  const r = realmIdentity(home);
  if (!r.builtin || !home?.trim() || !task || !task.worldName || !sameWorld(task.worldName,useMisc.getState().worldName)) return;
  const local = missionSituation(r.name,currentCard(task.worldName)?.mainMission || task.finale || task.desc || '');
  return { detail:local?.outcome ?? outcomes[r.name as keyof typeof outcomes][2], adapted:!!local };
}

export function missionApproach(home?: string, goal='') {
  const r = realmIdentity(home);
  if (!r.builtin) return '';
  const local = missionSituation(r.name,goal);
  if (local) return '从现场选一条可行路径。' + local.decision + '。末段按原目标验收。' + local.outcome +
    '。按现有条件转化，不额外引入敌人、调查、签字或通关门槛。';
  const [action, evidence, choice] = approaches[r.name as keyof typeof approaches];
  const [turn,end] = outcomes[r.name as keyof typeof outcomes];
  return '第一步，' + action + '。验收时，' + evidence + '。' + choice + '。' +
    '未定的后段由本地冲突决定。' + turn + '。终局可这样落地。' + end +
    '。短篇可在同一现场兑现，长篇让早先的选择改变后续可行办法。已有目标和时限优先，只改变可选路径。' +
    '没有对应的人物或事物就换成本地等价作用。无原约依据，避免把不同委托都写成查案、集会质证或递交文书。';
}

function currentCard(world: string) {
  const record = useWorldRecord.getState().getActive();
  return record && sameWorld(record.name, world) ? record.cardSnapshot : undefined;
}

function leisure(world: string) {
  return /^休闲世界/.test(world) || /休闲/.test(currentCard(world)?.worldType || '');
}

function hasContract(world: string) {
  const m = useMisc.getState();
  const here = (t: MiscTask) => isMainQuest(t) && !t.prof && (!t.worldName || sameWorld(t.worldName, world));
  return m.tasks.some(t => here(t) && !t.frozenByRecord && t.frozenAt == null) ||
    m.archivedTasks.some(t => here(t) && (!m.lastWorldSettleAt || Math.max(t.addedAt, t.settledAt) > m.lastWorldSettleAt));
}

// 续写只提供现场选择和记录视角，不把偏好变成下一环的门槛。
const followups = {
  轮回乐园: ['趁破绽正面破局会暴露位置，绕开阻力则可能错过时机', '哪道阻力实际消失、哪条路因此能走'],
  天启乐园: ['先交可用的一部分能解急，集中转运更省人力却会集中损失', '交到谁手里、可用多少、途中损耗'],
  死亡乐园: ['封住退路可抢先截住目标，先复核行踪能避免认错却可能跟丢', '目标去向和可核实的凭据，拘押不算击杀'],
  圣域乐园: ['当众要求兑现承诺能定责，私下争取见证能留余地却可能要让步', '谁有权作保、实际兑现了哪项约定'],
  圣光乐园: ['留下照护最危急的人会拖慢转移，先疏散多数人则可能错过救治时机', '谁已脱险、由谁接应、谁仍有危险'],
  守望乐园: ['前移掩护能争取时间却消耗补给，收缩轮防能保住退路却会失去外围', '哪处仍可通行、谁已撤离或接防'],
  曙光乐园: ['立即亮出证据能抢先机却可能暴露来源，隐去身份另找旁证则会耽误时机', '哪些线索已交叉证实，保密来源不公开'],
} satisfies Record<keyof typeof missionStyles, [string, string]>;

function followup(home?: string, includeFinale = false) {
  const m = useMisc.getState(), world = m.worldName?.trim(), r = realmIdentity(home);
  if (!home?.trim() || !r.builtin || !world || isRealmHub(world, home) || /乐园$/.test(world) ||
      m.settings.questInjectEnabled === false || leisure(world)) return;
  const active = m.tasks.find(t => {
    if (!isMainQuest(t) || t.prof || t.frozenByRecord || t.frozenAt != null || isTerminalTaskStatus(t.status) ||
        !t.worldName || !sameWorld(t.worldName, world)) return false;
    const ring = currentQuestRing(t);
    if (includeFinale && !ring && t.status === '进行中' && t.finale?.trim() && !t.awaitingNextRing &&
        t.rings?.some(r => !r.optional) && t.rings.every(r => r.optional || r.status === 'done')) return true;
    return ring ? ring.status === 'active' && !ring.optional : !t.rings?.length || (t.awaitingNextRing && !t.locked);
  });
  if (!active) return;
  const [path,check] = followups[r.name as keyof typeof followups];
  const [turn,end] = outcomes[r.name as keyof typeof outcomes];
  // 主线明确时以整项委托为准，撤离途中修船、保种途中修水泵都不应把终局改成修设备。
  const local = missionSituation(r.name,currentCard(world)?.mainMission || '') ??
    missionSituation(r.name,currentQuestRing(active)?.goal || '') ?? missionSituation(r.name,active.desc || '');
  return local ? {path:local.decision,check:local.outcome,active,turn:local.decision,end:local.outcome,local:true} :
    {path,check,active,turn,end,local:false};
}

// 只读公开的当前目标，不把世界志暗线和未解锁环提前放到正文近端。
function sceneRule(goal: string) {
  if (/独自生存|独自求生|无人区|孤岛求生|独自存活|独行试炼|单人试炼/.test(goal))
    return '独处时以自身处境、环境反馈和剩余手段验证，不能凭空安排受援者、敌人或见证人。';
  if (/护送|通行|通航|渡河|离岸|转运|撤离|交割|逃离|脱离/.test(goal))
    return '用出发、在途、实际抵达与剩余行动能力区分成败。已有放行许可不等于抵达。';
  if (/开采|修复|重启|调试|建造|采集|制作|生产|运转|供能/.test(goal))
    return '把选择落在材料、工序或运行条件上。用现场试用后实际可用的部分核验，不能用验收单替代。';
  if (/守住|守卫|防守|据守|坚守|抵御|存活|生存|撑过/.test(goal))
    return '按已约定的持续条件观察最薄弱的一处，区分眼下稳住与真正守满时限。';
  if (/救治|救援|救出|救下|感染|解毒|净化|抢救/.test(goal))
    return '跟随受威胁者的状态变化核验，风险解除、伤势稳定和恢复行动分开写。';
  if (/夺取|抢回|回收|取回|争夺|夺回|占领/.test(goal))
    return '看目标实际由谁掌握、能否保住或使用。抵达、看见和取得分开写。';
  if (/潜入|隐蔽|追踪|侦查|秘密|探明|查明|查清|揭露/.test(goal))
    return '看已获信息能让谁改变下一步行动，区分推测和已证实内容，限制消息传播范围。';
  return '从现有时间、空间、资源和关系中选一项真实限制，用现场变化核验。';
}

// 正式结案后玩家可以继续停留。这里不追加终局、不代接支线，也不重播颁奖。
export function aftermathBrief(input: string) {
  const m = useMisc.getState(), home = usePlayer.getState().profile.homeParadise, world = m.worldName?.trim();
  if (!world || !home || requestsSettlement(input) || /^\s*【进入世界/.test(input) ||
      isRealmHub(world,home) || /乐园$/.test(world) || leisure(world) || m.settings.questInjectEnabled===false ||
      m.tasks.some(t=>isMainQuest(t) && !t.prof && t.frozenAt==null && !t.frozenByRecord &&
        (!t.worldName || sameWorld(t.worldName,world)))) return '';
  const record = useWorldRecord.getState().getActive();
  const since = Math.max(m.lastWorldSettleAt || 0, record && sameWorld(record.name,world) ? record.entryTimestamp || 0 : 0);
  const task = m.archivedTasks.find(t=>isMainQuest(t) && !t.prof && t.settledAt>since &&
    !!t.worldName && sameWorld(t.worldName,world) && !t.awaitingNextRing && isSuccessSettleStatus(t.status));
  const focus = departureFocus(home,task);
  if (!focus) return '';
  return '【主线结束后】仍在本世界。玩家若回看或处理善后，限已发生的结果。' + focus.detail +
    '。无关时顺着本轮行动，不反复回顾。不制造新危机、不重发奖励，不默认接受后续委托或回归。';
}

export function ongoingMissionBrief(input: string) {
  if (requestsSettlement(input) || /^\s*【进入世界/.test(input)) return '';
  const home = usePlayer.getState().profile.homeParadise, context = followup(home, true);
  if (!context) return '';
  const {active,path,turn,end} = context;
  const ring = currentQuestRing(active);
  if (!ring && active.rings?.length && active.finale?.trim() && !active.awaitingNextRing) {
    return '【' + realmIdentity(home).name + '·终局核验】必选环已全部验收。只核对原终局「' +
      active.finale.trim() + '」。以实际时刻和已发生的结果为准。若条件未满足，只写真实缺口，不提前确认。' +
      '玩家已明确值守或等待到指定时刻时，按实际过程推进到该时刻或下一项必须选择的变故。' +
      '若已满足，本轮明确主线完成并留在现场。不得另加签字、交班或再次问答作为门槛，不重复计环、发奖或自动回归。' +
      '从已有战果中选取本园相关的后果简写。' + end + '。没有依据就省略。';
  }
  const registered = active.rings?.filter(x=>!x.optional && x.status==='planned').length ?? 0;
  const progress = ring ? '本轮开始时为第' + ring.idx + '环，后面已登记的未开启必选环有' + registered +
    '个。按原序号逐环核验，同一轮完成多环须分别列明目标与实绩，不合并、拆分或重复计数。' : '';
  const done = active.rings?.filter(r=>r.status==='done' && r.summary?.trim()) ?? [];
  const goal = ring?.goal || (active.awaitingNextRing ? '' : active.desc) || '';
  const stage = registered>1 ? '本环只处理眼下缺口。' : registered===1 ?
    '本次选择应改变最后一步可用的帮助、资源或时间，原定末环不变。' :
    '只在原终局确已满足时收尾，缺项只写缺口。';
  const previous = done.length ? '从已验收的第' + done.map(r=>r.idx).join('、') +
    '环选一项仍有效的结果，写它这次帮上了什么忙或限制了什么做法，别重做旧环。' : '';
  const choice = /放弃|撤回|撤退|拒绝|改为|改用|绕开|不继续/.test(input) ?
    '玩家若撤回或改选，只延续已经付出的代价，未做的步骤不视为执行，不替他重新接受。' :
    /先.{1,24}(?:再|随后|然后)|分批|轮流|分组|同时/.test(input) ?
      '若分批或并行，用现有人手、可用物和剩余时间检验是否做得到，未轮到的一方继续受现场条件影响。' : '';
  // 一次行动可能连续达成数环，只引用本园公开的观察方向，不读取后面各环的目标。
  const finish = registered<=1 || context.local ? '若兑现终局，' + end + '。' +
    '让先前的一次取舍实际改变最后能采取的动作。原约核验简写一次，别例行安排点名、轮班、损毁工具或旧伤复发来凑代价。没有依据就保留现状。' : '';
  return '【' + realmIdentity(home).name + '·可选思路】' + progress + previous + stage + sceneRule(goal) +
    (registered>0 && done.length ? turn : path) + '。' + finish +
    '仅在既有目标允许时采用。不代选、不加条件、不提前揭底。玩家已选就写实际反应和承担的代价，不再让他重复选择。' + choice +
    '保留原约规定的程序，未约定的不用统一安排听证、交卷或追加幕后主使。不得凭空增加奖惩。';
}

/** 正文的近端提示。只在真正入场或明确要求补发遗漏主线时安排第一步，续写不重开。 */
export function newMissionBrief(input: string) {
  const m = useMisc.getState();
  const profile = usePlayer.getState().profile;
  const home = realmIdentity(profile.homeParadise);
  const entry = input.trimStart().match(/^【进入世界\s*[:：]\s*([^】\r\n]+)】/);
  const world = (entry?.[1] || m.worldName || '').trim();
  if (!home.builtin || !profile.homeParadise || !world || isRealmHub(world, home.name) ||
      m.settings.questInjectEnabled === false || leisure(world) || /(?:^|\n)类型[：:]\s*休闲/.test(input) ||
      (!entry && !/^\s*【?(?:请|我要|我)?(?:发布|接取|补发|领取|生成)(?:本世界的?)?主线/.test(input)) ||
      (sameWorld(world, m.worldName) && hasContract(world))) return '';
  const contract = currentCard(world);
  const goal = contract?.mainMission || input.match(/主线任务[：:]\s*([^\n]+)/)?.[1] || '';
  const exempt = /职工者|裁决者|豁免/.test([contract?.identity, profile.identity].join(' '));
  return [
    '【' + home.notice + '·首环委托】按世界卡的总目标、时限、既定阶段和原奖惩执行。主线只发一次。',
    missionApproach(home.name,goal),
    '把做法落到现场已有的人、物或地点。首环目标写清谁对什么做什么，谁凭哪项实际变化验收。后续使用这项成果，末环兑现原目标。不要替玩家行动或在首轮代为验收。',
    sceneRule(goal),
    '卡片已写死第一环时保留原文，把做法放进可选路径，不加必做条件。没有对应设定就用本地等价做法，不能为迎合乐园凭空添人、造物或改历史。',
    exempt ? '按已有身份豁免执行。' : '未约定的普通主线在发布时明示失败条款「' + home.penalty + '」。既有条款和豁免优先。',
  ].join('\n');
}

export function missionGuide(home = usePlayer.getState().profile.homeParadise, replacing = false) {
  const { name, notice, voice } = realmIdentity(home);
  const world = useMisc.getState().worldName || '';
  const intro = '所属乐园·' + name + '。' + notice + '播报时' + voice + '。';
  if (leisure(world)) return intro + '休闲世界只按日常活动与自愿约定推进，不追加强制环和失败惩罚。';
  if (!replacing && world && !isRealmHub(world, home) && hasContract(world)) {
    const active = followup(home);
    return intro + '本次主线已登记或已结束。沿用原编号、目标、时限和条款，按实际行动核验，不补设条件或惩罚，不重发主线。' +
      (active ? '续环承接已有成果。本环达成才总结实际行动和结果，可交代' + active.check +
        (active.local ? '' : '。若已达原终局，从正文实绩核对受影响的一方。' + active.end) + '。无据不补，不作为新验收条件。' : '');
  }
  const rules = style(name);
  if (!rules) return intro + '遵守自定义乐园的设定和本世界契约。';
  const goal = currentCard(world)?.mainMission || '';
  const direction = missionSituation(name,goal) ? '' : rules[0];
  const clause = /职工者|裁决者|豁免/.test(usePlayer.getState().profile.identity) ? '保留身份豁免。' :
    '未另作约定时，普通主线失败条款用「' + rules[1] + '」。';
  return intro + direction + missionApproach(home,goal) + '以上做法仅供本地转化，按已发布的目标和验收条件登记，不能额外编造实体或任务。' +
    '新主线发布时明示风险、验收、奖励及失败惩罚。' + clause +
    '既有契约、特殊身份及明确豁免优先。支线、隐藏任务按委托另定，拒绝或放弃可选环不触发主线处决。';
}

// 只用于新发布的普通世界主线。不得回填旧存档、改写已公示条款或给可选环补处决。
export function newMissionPenalty(task: MiscTask, world?: string) {
  const { homeParadise, identity } = usePlayer.getState().profile;
  if (!world || isRealmHub(world, homeParadise) || /乐园$/.test(world) || !homeParadise || task.kind !== '主线' || task.prof || task.locked ||
      leisure(world) || isTerminalTaskStatus(task.status) || task.frozenByRecord || task.frozenAt != null ||
      task.penalty?.trim() || /职工者|裁决者|豁免/.test(identity) || task.rings?.some(r => !r.optional && r.penalty?.trim()) ||
      (task.rings?.length && task.rings.every(r => r.optional))) return;
  task.penalty = style(homeParadise)?.[1] ?? task.penalty;
}
