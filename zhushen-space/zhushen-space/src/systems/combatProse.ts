import type { BattleState, Combatant } from '../store/combatStore';

export interface ProseAction {
  kind: string;
  targetIds: string[];
  weapon?: string;
  skillName?: string;
}

// 只取已结算的快照。复盘、撤销重放、联机旁观都不额外掷骰。
type PickLine = (...options: string[]) => string;
function phrasing(state: BattleState, actorId: string): PickLine {
  let offset = 0;
  for (const char of state.battleId + actorId) offset = (offset * 31 + char.charCodeAt(0)) >>> 0;
  offset += state.round + state.turn;
  const previous = state.log.slice(-12).reverse().find(e => e.actorId === actorId && e.narration)?.narration;
  return (...options) => {
    const choice = offset++ % options.length;
    return previous?.includes(options[choice]) ? options[(choice + 1) % options.length] : options[choice];
  };
}

const scenery: Record<string, string> = {
  rain: '雨声忽然断了一拍。', snow: '一口白气还没散。', scorch: '日光晃眼。', storm: '风把破空声扯得很长。',
  fog: '雾里先传来一声轻响。', swamp: '瘴气往低处沉。', ruins: '断墙间，回声迟了半拍。',
  ley: '灵潮涌过脚边。', barren: '四下寂静，呼吸声格外清楚。', volcano: '热浪把轮廓扭得发虚。', water: '水面骤然一皱。',
};

function strike(actor: string, weapon: string, skill: string, kind: string, pick: PickLine) {
  const w = weapon ? `「${weapon}」` : '';
  const move = skill ? `「${skill}」` : '';
  if (kind === 'item') return `${actor}扬手掷出${move || '手中的东西'}`;
  if (skill) {
    // 起手只写动作。命中、昏厥、破甲及落败均由下方的实际差量决定。
    switch (skill) {
      case '截脉': return actor + pick('忽然贴近，屈指以「截脉」点向腕内', '探手抢进中门，「截脉」直取肘弯', '错开半个身位，「截脉」沿臂弯寸进');
      case '流光三叠': return actor + pick('腕子一翻，「流光三叠」先挑、再抹、最后一记压低了横扫', '旋身递出「流光三叠」，三道刃光挨得极紧，乍看只是一线', '连进三步，「流光三叠」一斩快过一斩');
      case '折锋重斩': return actor + pick('将锋口往回一折，「折锋重斩」挟着全身的分量劈下', '短促地吸了口气，双臂骤沉，压下一记「折锋重斩」');
      case '回风斩': return actor + pick('以脚跟为轴转了半圈，「回风斩」荡开一道弧光', '回手横扫，「回风斩」卷着风声扫过身前');
      case '雷切': return actor + pick('屈腕拔刀，「雷切」带出一道雪亮的电弧', '迎着一声霹雳递出「雷切」，蓝白的细芒沿刃口疾走');
      case '霜降': return actor + pick('反手挥出「霜降」，刃上的白霜一路结到刀尖', '挥刀带起一片冰晶，「霜降」的寒气扑面而来');
      case '一线天': return actor + pick('终于拔刀。「一线天」将眼前的光劈成两半', '松开扣住刀镡的拇指，积蓄已久的「一线天」骤然出鞘');
      case '穿林': return actor + pick('将刀藏在肘后，忽地一送，「穿林」直指胸前', '一抖腕，「穿林」的刀尖从虚晃的刀影里探了出来');
      case '断潮重击': return actor + pick('将刀一翻，「断潮重击」以刀背当头压下', '沉肩转腕，倒转刀锋砸下一记「断潮重击」');
      case '焚烬': return actor + pick('五指一攥。「焚烬」将残余的火星一齐引爆', '吹过灯芯，「焚烬」便在火种深处闷响了一声', '指节轻叩灯盏。「焚烬」应声而起，余火猛地向内一缩，随即炸开');
      case '拖镰': return actor + pick('一扯锁链，「拖镰」贴着地面倒卷回来', '松手再攥紧，镰钩随「拖镰」划出一道低弧');
      case '冷箭': return actor + pick('扣下弩机，「冷箭」挟着一缕细啸飞出', '抬腕放出「冷箭」，弦声轻得几乎听不见');
      case '斜月': return actor + pick('绕到侧翼，短剑一递，挑起一弯「斜月」', '侧身进剑，「斜月」从低处撩起');
      case '碎岩': return actor + pick('握短了锤柄，贴身砸出一记「碎岩」', '拖锤进步，锤头刮出一串火星，「碎岩」斜着撞了上来', '手腕猛拧，让锤棱先走。这记「碎岩」又短又沉');
      case '落钟重锤': return actor + pick('双臂猛地一压，「落钟重锤」直坠下来，钟声震得人耳中发闷', '放开了绷紧的短链。锤影陡然放大，「落钟重锤」轰鸣着砸下', '将高举的石锤狠狠抡下。「落钟重锤」带起的风把浮灰压成一圈');
    }
    if (/雷|电弧|霹雳/.test(skill)) return pick(`${actor}引下${move}，电光比雷声先到`, `${actor}抬手一指，${move}迸出细密的电弧`);
    if (/火|炎|焰/.test(skill)) return pick(`${actor}打出${move}，灼热的气浪贴地卷开`, `${actor}挥手送出${move}，热意烤得空气一阵扭曲`);
    if (/冰|霜|寒/.test(skill)) return pick(`${actor}催动${move}，寒意顺着来势漫开`, `${actor}弹指放出${move}，空气里响起冰晶迸裂的脆响`);
    if (/箭|射击|狙击|齐射/.test(skill)) return pick(`${actor}抬手瞄准，${move}破空而去`, `${actor}屏息片刻，${move}直奔目标而去`);
    if (/拳|掌|肘|膝|踢/.test(skill)) return pick(`${actor}沉肩贴近，${move}在方寸间骤然发力`, `${actor}脚下蹬实，拧腰送出${move}`);
    if (/咒|灵能|术式|法术|符文|秘法/.test(skill)) return pick(`${actor}指尖轻划，${move}在空中结成一道符印`, `${actor}念完最后一个音节，${move}骤然成形`);
    if (/斩|劈|切|刺|突进/.test(skill)) return pick(`${actor}踏进半步，${move}斜切而入`, `${actor}忽然变向，${move}紧跟着递了出去`, `${actor}压低身形，${move}自下而上划开一道弧光`);
    return pick(`${actor}抓住换气的空隙，递出${move}`, `${actor}一出手便是${move}`, `${actor}蓦地提速，${move}随之落下`, `${actor}停了半步，随即以${move}抢攻`);
  }
  if (/手枪|步枪|狙击|火枪|霰弹|冲锋枪|炮|铳/.test(weapon)) return `${actor}稳住${w}，枪口一亮`;
  if (/弓|弩/.test(weapon)) return `${actor}抬起${w}，弦响，箭出`;
  if (/刀|剑|刃|匕首/.test(weapon)) return pick(`${actor}反腕一挑，${w}划出一道冷光`, `${actor}压低锋尖，${w}自下而上撩起`, `${actor}侧身进步，${w}贴着身侧掠出`);
  if (/长枪|矛|戟/.test(weapon)) return `${actor}前手一送，${w}直刺出去`;
  if (/棍|锤|斧/.test(weapon)) return `${actor}拧腰转胯，${w}挟着沉闷的风声砸落`;
  if (w) return pick(`${actor}借势递出${w}`, `${actor}抢先出手，${w}破空而至`);
  return pick(`${actor}疾进，攻势直取中路`, `${actor}顿了半拍，忽然出手`, `${actor}从侧面切入`, `${actor}紧逼上前，出手又快又短`);
}

function impact(name: string, old: Combatant, now: Combatant, max: number, pick: PickLine) {
  const ratio = now.curHp / max;
  const lost = (old.curHp - now.curHp) / max;
  if (now.curHp <= 0) return pick(`${name}支撑不住，倒了下去。`, `${name}身形一晃，终于倒地。`);
  if (ratio < 0.15) return name + pick('勉强撑住，呼吸细得几乎听不见。', '膝头发软，险些没站住。', '几乎脱力，勉强吊住一口气。');
  if (lost >= 0.4) return pick(`${name}被震得连退数步，险些倒下。`, `${name}猛地一沉，半晌才缓过一口气。`);
  if (ratio < 0.4) return name + pick('强行稳住身形，气息已经乱了。', '连换了几口气，仍没能站直。', '后撤半步，肩头明显地垂了下去。');
  if (lost <= 0.08) return pick(`${name}只受了点擦伤。`, `${name}卸去大半力道，伤得不深。`);
  return pick(`${name}受力后退，脚步一沉。`, `${name}身形一偏，硬吃下这一击。`, `${name}的呼吸猛地一滞。`);
}

type SpecialEvent = NonNullable<BattleState['specialEvents']>[number];
const survived = (e: SpecialEvent) => e.kind === 'deathWard' || e.kind === 'revive' || e.kind === 'survived';
// 回合内可能连续触发多个保命效果。按引擎给出的先后顺序写，不用技能名猜结果。
function specialBeat(e: SpecialEvent, before: BattleState, after: BattleState, pick: PickLine) {
  const source = before.initialState[e.actorId]?.name || e.actorId;
  const target = before.initialState[e.targetId]?.name || e.targetId;
  const power = e.name ? `「${e.name}」` : '术式';
  const now = after.participants[e.targetId];
  const injured = now && now.curHp < before.participants[e.targetId]?.curHp;
  switch (e.kind) {
    case 'exchange': return (e.hp ?? 0) > 0 ? pick(
      `${source}催动${power}。脸上血色褪去，原本黯淡的术光却重新亮了起来。`,
      `${source}将一股气血注入${power}。身上一阵发冷，枯竭的法力随之回涌。`,
      `${source}以血为引，托起${power}。掌心法力渐盛，呼吸却比方才短了几分。`,
    ) : `${source}借${power}回了口气。`;
    case 'lock': return pick(`${source}催动${power}，一道细密的光纹扣紧心口，气血暂时凝定。`,
      `${source}五指按住心口。${power}随脉搏一闪，气血稳在了这一刻。`);
    case 'undying': return pick(`${source}将最后一道生机系在${power}上，护住心脉。`,
      `${source}唤起${power}。呼吸间，一缕微光缠住了心脉。`);
    case 'antiRevive': return `${source}以${power}封住${target}的回生之路。`;
    case 'ignoreWard': return `${source}朝${target}落下${power}，护命的屏障暂时失了效。`;
    case 'healBlock': return `${source}将${power}印在${target}身上，封住了疗伤的途径。`;
    case 'locked': return pick(`${target}心口的光纹一紧，这一击没能撼动分毫气血。`,
      `劲力压到${target}身前，忽然凝住，没再往里透。`);
    case 'survived': return pick(`${target}膝头一沉，心脉间那缕生机始终没断。`,
      `${target}的呼吸细得几乎听不见，最后一口气却始终吊着。`);
    case 'deathWard': return pick(`眼看${target}就要撑不住，${power}一闪，硬是截住了夺命的余劲。`,
      `${target}心口亮起${power}的微光，堪堪保住了最后一线生机。`);
    case 'revive': return pick(`${target}的气息骤然断了。片刻后，${power}亮起，胸口又有了起伏。`,
      `${target}身子一软。还没等尘埃落定，${power}又将一口气送回胸腔，${target}重新撑起身来。`);
    case 'convert': return (e.ep ?? 0) > 0 ? pick(`${target}伤处的痛意还没散，${power}已将那股冲击转作法力，沿经脉回涌。`,
      `${target}闷哼一声，${power}因这一击而亮起，散乱的法力重新聚拢。`) : '';
    case 'manaShield': return injured
      ? `${target}的${power}骤然暗下去，法力抵去了部分冲击，余劲仍透进身来。`
      : `${target}身前的${power}荡开一圈光晕，耗去法力，接下了来势。`;
    case 'suppressRevive': return `${target}身上刚泛起一点回生的微光，便被${power}压灭。`;
    case 'bypassWard': return `${power}穿过了${target}的护命屏障，那层防护没能扣住这次来势。`;
    case 'healBlocked': return `${target}伤处刚泛起暖意，便被压了下去，伤势没能好转。`;
    case 'blocked': return `${source}收住了手，${power}未能发动。`;
  }
}

type StatusEvent = NonNullable<BattleState['statusEvents']>[number];
const statusLayer = (n: number) => n > 0 && n < 11 ? '零一二三四五六七八九十'[n] : String(n);

// 名称只用于指称招式。正文由实际事件决定，尤其不能把一记命中的普攻写成必定挂上异常。
function statusBeat(e: StatusEvent, before: BattleState, after: BattleState, skill: string, pick: PickLine) {
  const who = before.initialState[e.targetId]?.name || e.targetId;
  const effect = `「${e.name}」`;
  const source = e.sourceName && e.sourceName !== skill && e.sourceName !== '普通攻击' ? `「${e.sourceName}」` : '';
  const alive = after.participants[e.targetId]?.curHp > 0;
  const corrosion = e.tag === 'corrosion';
  const layers = statusLayer(e.stacks);
  switch (e.kind) {
    case 'resisted':
      if (!e.before && skill === '雾缚') return pick(`${who}呼吸不乱，从雾里挣了出来。`, `雾丝攀上${who}的手腕，旋即被挣断。`);
      if (!e.before && skill === '穿甲印') return `印痕在${who}身上一闪即灭，没能破开防护。`;
      if (!e.before && skill === '挫刃') return `${who}翻腕卸开这股劲，攻势丝毫未减。`;
      if (corrosion) return e.before
        ? `${who}身上的旧锈仍在，${source}这次没能让腐败再深一层。`
        : pick(`${source || '腐败的暗色'}才沾上${who}的衣角，就被抖落了。`,
          `${who}抵住了${source || effect}，那点锈色没能留下。`);
      if (e.tag === 'burn' && !e.before) return pick(`${who}随手拂灭了火星，火势没能蔓延。`, `火光在${who}袖口一闪即灭。`);
      if (e.tag === 'stun') return pick(`${who}只打了个晃，脚下并没有停。`, `${who}稳住重心，没被这一记制住。`);
      return e.before ? `${who}抵住了这次${effect}，先前的影响还在。`
        : pick(`${who}缓过一口气，抵住了${effect}。`, `${effect}没能在${who}身上生效。`);
    case 'immune':
      return e.tag === 'stun' ? `${who}已经有了防备，没再被制住。` : `${effect}对${who}不起作用。`;
    case 'kept':
      return `${who}身上的${effect}仍和先前一样，没能再叠一层。`;
    case 'cleansed':
    case 'dispelled':
      if (corrosion) return e.before >= 3
        ? `${who}身上的锈痕一层层剥落，腐败对疗伤的阻碍随之消失。`
        : `${who}身上那几缕暗褐色的锈迹褪去了。`;
      if (e.tag === 'bleed') return `${who}的伤口终于收住，不再往外渗血。`;
      if (e.tag === 'wound') return `${who}伤处那股阻住药力的劲道散了。`;
      if (e.tag === 'stun') return `${who}僵住的手脚又能动了。`;
      if (e.tag === 'burn') return `${who}身上最后一点余火也熄了。`;
      if (e.tag === 'poison') return `${who}指尖的麻意退了，毒素随之散去。`;
      if (e.tag === 'silence') return `${who}喉间一松，又能出声了。`;
      return e.kind === 'cleansed' ? `${who}摆脱了${effect}。` : `${who}身上${effect}的加持散了。`;
    case 'healReduced': {
      const improved = after.participants[e.targetId]?.curHp > before.participants[e.targetId]?.curHp;
      return improved
        ? pick(`${who}的伤口只收拢了一截，剩下的药力被${effect}消磨了。`,
          `${effect}压住了部分疗效，${who}的伤势只缓了一缓。`)
        : `${effect}削弱了落在${who}身上的疗愈之力。`;
    }
    case 'burst':
      return (source ? source + '骤然收紧。' : '') +
        pick(`第五道锈痕合拢，${who}身上的腐败从里向外炸开，旧痕随之剥落。`,
          `腐败叠到第五层，${who}身上的锈纹一齐爆开，转眼便散尽了。`) +
        (e.hp === 0 ? '这股冲击没能伤及气血。' : '');
    case 'applied': {
      if (corrosion) {
        const lead = source && !e.before ? source + pick('留下的暗色顺着纹路洇开。', '一闪，锈味随之浓了几分。', '顺着这一下渗了进去。') : '';
        if (e.stacks >= 3 && e.before < 3) return lead + pick(
          `${who}身上的腐败叠至第${layers}层。锈色渗进伤处，疗伤的效力也折了一半。`,
          `腐败积到了第${layers}层，${who}的伤口边缘泛起暗褐色。疗伤的效力折了一半。`);
        if (e.before && e.stacks === 4) return pick(
          `第四道锈纹已绕过${who}的肩头，几乎与最初那道连在一起。再添一层，腐败就会迸发。`,
          `${who}抬手去拭，掌心却沾满了褐色的碎屑。腐败已到第四层。`);
        if (e.before && e.stacks > e.before) return lead + pick(
          `${who}身上的旧锈又深了些，腐败已积到第${layers}层。`,
          `第${layers}道锈痕沿着${who}的旧印爬开，腐败又深了一层。`);
        return lead + pick(`${who}身上浮出第${layers}层褐斑，腐败正一点点蚀开防护。`,
          `${who}身上，腐败的第${layers}道锈纹浮了出来。`);
      }
      if (!alive) return '';
      if (e.before && e.stacks === e.before) return `${who}身上的${effect}还没散，又被续上了。`;
      if (e.before > e.stacks) return `${who}身上的${effect}换了层新印，只剩${layers}层。`;
      if (e.stacks > 1) return `${who}身上的${effect}${e.before ? '叠到' : '添了'}${layers}层。`;
      switch (e.tag) {
        case 'bleed': return who + pick('伤口渗出一线鲜血，迟迟收不住。', '伤处一热，血沿着衣角往下滴。');
        case 'wound': return `${who}的伤口迟迟不肯收拢，连疗伤的效力也弱了。`;
        case 'atkDown': return pick(`${who}手上力道一泄，攻势顿时轻了几分。`,`${who}试着重新发力，腕上却像压了块石头，劲道还没送足便散了。`,`${who}肩肘一沉，下一招已难蓄足力气。`);
        case 'defDown': return pick(`${who}的架势被压出一道缝，防守不如先前严密了。`,`${who}仓促收势，肋下却留了个空当。`,`一声轻响，${who}护身的力道散了几分。`);
        case 'atkUp': return `${who}手臂一紧，出招又添了几分力。`;
        case 'defUp': return `${who}把架势收紧，防线又稳了几分。`;
        default: return who + effectPhrase(e.name, pick);
      }
    }
  }
}

/** 结算后、推进先攻前调用。只描述本次实际发生的动作，不预支下一轮的攻防结果。 */
export function describeCombatAction(before: BattleState, after: BattleState, actorId: string, action: ProseAction, logLines: string[]): string {
  const old = before.participants[actorId], now = after.participants[actorId];
  if (!old || !now) return '';
  const name = (id: string) => before.initialState[id]?.name || id;
  const actor = name(actorId);
  const pick = phrasing(before, actorId);
  const events = after.specialEvents ?? [];
  const lifeEvent = (id: string) => events.some(e => e.targetId === id && survived(e));
  // 多段打击常连续触发同一项抵伤或回气。一次交锋只描写一次，但保留每次复活的顺序。
  const specialLines = events.filter((e, i) => !['convert', 'manaShield', 'locked', 'survived', 'healBlocked'].includes(e.kind) ||
    events.findIndex(prev => prev.kind === e.kind && prev.targetId === e.targetId) === i)
    .map(e => specialBeat(e, before, after, pick))
    .filter((s, i, lines) => s && lines[i - 1] !== s);
  const raw = logLines.join(' ');
  const kind = /改为普通攻击/.test(raw) ? 'attack' : action.kind;
  const skill = kind === 'attack' ? '' : old.charging?.name || action.skillName || raw.match(/「([^」]+)」/)?.[1] || '';
  const move = skill ? `「${skill}」` : '';
  const statuses = after.statusEvents ?? [];
  const matchesEvent = (id: string, s: Combatant['status'][number]) => statuses.some(e =>
    e.targetId === id && (s.combat?.tag === e.tag || s.name === e.name));
  const hasBurst = (id: string) => statuses.some(e => e.targetId === id && e.kind === 'burst');
  const statusLines = statuses.filter(e => !(e.kind === 'applied' && e.tag === 'corrosion' && e.stacks >= 5 && hasBurst(e.targetId)))
    .map(e => statusBeat(e, before, after, skill, pick)).filter(Boolean);
  const resisted = statuses.some(e => e.kind === 'resisted' || e.kind === 'immune');
  const reduced = (id: string) => statuses.some(e => e.kind === 'healReduced' && e.targetId === id);
  if (events.some(e => e.kind === 'blocked')) return specialLines.join('');
  if (old.charging && /蓄力被打断（被控制）|蓄力中断/.test(raw)) return `${actor}蓄起的${move || '力道'}骤然溃散，没能发出去。`;
  if (/被控制，本回合无法行动|本回合不能行动/.test(raw)) return `${actor}才要发力，动作便僵在半途，错过了出手的时机。`;
  if (/没有可用的道具|没有可保护|当前没有可蓄力/.test(raw)) return `${actor}收了手，这一招没能奏效。`;
  if (after.retreat && !before.retreat) return `${actor}不再追击，寻了个空隙退出战圈。`;
  if (now.left && !old.left) return `${actor}趁双方错身的一瞬抽身，退出了战圈。`;
  if (now.charging) {
    if (skill === '落钟重锤') return actor + (old.charging
      ? pick('稳稳托住锤柄，等「落钟重锤」的分量全压在臂上。', '握锤的指节一寸寸发白，「落钟重锤」还悬在头顶。')
      : pick('把石锤举过头顶，短链一节节绷直。「落钟重锤」蓄势未落。', '踏住地面，缓缓向后引锤。「落钟重锤」还没落下，钟楼里已响起低鸣。'));
    if (skill === '一线天') return actor + pick('将刀收回鞘中。拇指抵住刀镡，「一线天」蓄势待发。', '垂下刀尖，气息一点点收拢。「一线天」还差最后一分力。');
    return old.charging ? pick(`${actor}按住${move}未发，蓄起的力道又沉了一分。`, `${actor}屏住呼吸，继续为${move}蓄力。`)
      : pick(`${actor}忽然收势。${move}正在蓄力，出手前还有一线空隙。`, `${actor}暂缓攻势，静静积蓄${move}的力道。`);
  }
  if (kind === 'cancel') return `${actor}主动散去${move}的力道，重新摆开架势。`;
  if (kind === 'protect') {
    const ally = action.targetIds.find(id => after.participants[id]?.guardedBy === actorId);
    if (ally) return `${actor}横跨一步，挡在${name(ally)}身前。`;
  }
  if (kind === 'defend') return pick(`${actor}沉下重心，收紧架势，借这片刻调匀呼吸。`, `${actor}放弃抢攻，稳稳守住身前的一线。`) + statusLines.join('') + specialLines.join('');
  if (kind === 'parry') return `${actor}把架势收窄，盯紧来路，只等接触的刹那借力拨开。`;
  if (kind === 'dodge') return `${actor}脚跟微抬，把重心移向一侧，给自己留出闪身的余地。`;
  if (kind === 'counter') return `${actor}故意让出一线空当，反击就藏在这半步之后。`;
  if (/展开领域/.test(raw)) return `${actor}展开${move || '领域'}，四周的气流随之一变。`;

  const present = before.order.filter(id => before.participants[id]?.curHp > 0 && !before.participants[id].left && after.participants[id]);
  const foes = present.filter(id => before.participants[id].side !== old.side);
  const friends = present.filter(id => before.participants[id].side === old.side);
  const affected = (id: string) => hasBurst(id) || events.some(e => e.targetId === id && !['antiRevive','ignoreWard','healBlock','healBlocked'].includes(e.kind));
  const changed = foes.filter(id => {
    const a = before.participants[id], b = after.participants[id];
    return b.curHp < a.curHp || b.curShield < a.curShield || affected(id);
  });
  const chosen = action.targetIds.find(id => foes.includes(id));
  const target = changed[0] || chosen || foes[0];
  const targetName = target && name(target);
  const healed = friends.find(id => after.participants[id].curHp > before.participants[id].curHp);
  const shielded = friends.find(id => after.participants[id].curShield > before.participants[id].curShield);
  const cast = `${actor}${kind === 'item' ? '用上' : '使出'}${move || '这一招'}`;
  const scene = before.battlefieldAffixes?.[0]?.id;
  const opening = scene && before.turn === 0 && before.round === 1 ? scenery[scene] ?? '' : '';
  const phases = logLines.filter(s => s.includes('【阶段】')).map(s => s.slice(s.indexOf('【阶段】') + 4).trim()).filter(Boolean);
  // 群体压制只叙述一次施法，目标取实际收到标记的人。
  const marks = events.filter(e => e.kind === 'healBlock' || e.kind === 'ignoreWard' || e.kind === 'antiRevive');
  if (marks.length && marks.length === events.length && marks.every(e => e.kind === marks[0].kind) &&
      (marks.length > 1 || marks[0].name === '枯潮')) {
    const blocked = [...new Set(marks.map(e => name(e.targetId)))].join('、');
    const mark = marks[0];
    const lead = mark.name === '枯潮' ? actor + pick('翻掌放出「枯潮」，灰白的潮气贴地漫开。', '将手一压，「枯潮」卷起一片灰雾。')
      : `${actor}展开「${mark.name}」。`;
    const effect = mark.kind === 'healBlock' ? '的疗伤之路一并被封住了。'
      : mark.kind === 'ignoreWard' ? '身上的护命屏障暂时失效。' : '的回生之路被截断了。';
    return opening + lead + blocked + effect + phases.join('');
  }
  if (events.some(e => ['exchange', 'lock', 'undying', 'antiRevive', 'ignoreWard', 'healBlock'].includes(e.kind))) {
    return opening + statusLines.join('') + specialLines.join('') + phases.join('');
  }
  // 只读动作前后仍然存在的效果，防止把被抵抗、被阶段清掉或本来就在身上的状态写成新伤。
  const fresh = (id: string) => after.participants[id].curHp > 0 ? after.participants[id].status.filter(s =>
    !matchesEvent(id, s) && !before.participants[id].status.some(prev => prev.id === s.id && prev.name === s.name)) : [];
  const cleanse = /净化了|解除了/.test(raw);
  const dispel = /驱散了/.test(raw);
  const removals = (cleanse || dispel) ? present.flatMap(id => {
    const removed = before.participants[id].status.filter(s =>
      !matchesEvent(id, s) && ((cleanse && (s.tone === 'debuff' || s.combat?.cannotAct)) || (dispel && s.tone === 'buff')) &&
      !after.participants[id].status.some(now => now.name === s.name));
    const lostMarks = (before.participants[id].ruleMarks ?? []).filter(m =>
      !after.participants[id].ruleMarks?.some(n => n.kind === m.kind));
    if (!removed.length && !lostMarks.length) return [];
    const who = name(id);
    const what = removed.map(s => {
      if (s.combat?.poisonStacks) return '体内的毒意退去';
      if (s.combat?.dotPerRound && /燃烧|灼烧|点燃/.test(s.name)) return pick('衣上的火种熄了', '身上最后一点余火也灭了');
      if (s.combat?.cannotAct) return '僵住的手脚又能动了';
      if (s.combat?.silenced) return '喉间的阻滞散了';
      if (s.name === '碎甲') return '护身的裂隙重新合拢';
      if (s.name === '虚弱') return '手脚重新有了力气';
      return `身上「${s.name}」的影响随之散去`;
    });
    what.push(...lostMarks.map(m => `身上「${m.name}」的印记散了`));
    return [`${who}${what.join('，')}。`];
  }) : [];

  if (!changed.length && !/命中 |闪避成功|闪避失败|反击命中|招架成功|格挡成功|锁血|不死/.test(raw)) {
    const effects = friends.flatMap(id => fresh(id).map(s => [id, s.name] as const));
    const afflictions = foes.flatMap(id => fresh(id).map(s => [id, s.name] as const));
    const phrases: string[] = [];
    let start = cast + '。';
    if (skill === '点灯') start = actor + pick('拇指在灯芯上一擦。「点灯」只挑起一粒暗红的火星。', '微倾灯盏，「点灯」的火星越过灯沿，飘了出去。', '抬指挑亮青铜灯。「点灯」的火光细得像一根线。');
    else if (skill === '静息') start = actor + pick('阖目调息，将一口浊气缓缓吐尽。「静息」收势。', '脚下站定，沉入「静息」。');
    else if (skill === '涤尘散') start = actor + pick('捻碎一撮「涤尘散」，细细的药粉落下。', '抖开「涤尘散」，药香散开。');
    else if (skill === '风息') start = actor + pick('掌中拢起一缕「风息」，轻轻送出。', '指间流过一缕暖风，「风息」随即散开。');
    else if (skill === '铁衣') start = actor + pick('掌心一合，「铁衣」铮然作响。', '指节相扣，「铁衣」逐寸展开。');
    else if (skill === '止血药剂') start = actor + pick('咬开瓶塞，仰头喝下「止血药剂」。', '拧开「止血药剂」，一口饮尽。');
    else if (skill === '挫刃') start = actor + pick('抢进半步，「挫刃」斜压向对手手腕。', '略一沉肩，以「挫刃」迎上来势。');
    else if (skill === '穿甲印') start = actor + pick('两指并起，「穿甲印」化作一道尖锐的细芒。', '一掌推出「穿甲印」，印纹拧作一点。');
    else if (skill === '雾缚') start = actor + pick('张开五指，「雾缚」化作细丝，在脚边游走。', '轻轻一勾手，四下的雾气随「雾缚」倒卷回来。');
    else if (skill === '腐败之触') start = actor + pick('并指送出「腐败之触」，指尖带着一线锈色。', '手指一拂，「腐败之触」无声地掠过。');
    else if (/没有找到可引爆/.test(raw)) start = `${actor}收拢五指，${move}却没能引起半点反应。`;
    if (healed && !reduced(healed)) phrases.push(name(healed) + pick('的呼吸渐渐平稳下来。', '的脸上恢复了几分血色。', '压住伤处，痛意缓和了些。'));
    if (shielded) phrases.push(name(shielded) + pick('身前浮起一层薄光，转眼合成屏障。', '周身的光纹交错扣紧，护住了要害。'));
    if (cleanse || dispel) {
      if (removals.length) phrases.push(...removals);
      else if (!statusLines.length) {
        const fixed = action.targetIds.some(id => after.participants[id]?.status.some(s =>
          s.combat?.removable === false && s.tone === (dispel ? 'buff' : 'debuff')));
        phrases.push(fixed ? '那道印记纹丝未动。' : dispel ? '没有可驱散的加持。' : '身上并无可以清除的异状。');
      }
    }
    if (/回复 .*EP/.test(raw) && friends.some(id => after.participants[id].curEp > before.participants[id].curEp)) phrases.push('一口气回转，力道又接续上来。');
    for (const [id, key] of [...afflictions, ...effects].slice(0, 3)) phrases.push(name(id) + effectPhrase(key, pick));
    phrases.push(...statusLines);
    if (!resisted && /抵抗了连续眩晕/.test(raw) && targetName) phrases.push(`${targetName}咬紧牙关，没再被制住。`);
    if (skill === '点灯' && !afflictions.length && !statusLines.length) phrases.push('火星没能附上去。');
    if (/聚能 \d+ 层/.test(raw)) phrases.push('劲力聚而未发，留在掌心。');
    return opening + start + phrases.join('') + specialLines.join('') + phases.join('');
  }
  if (!target) return cast + '。';
  const a = before.participants[target], b = after.participants[target];
  const lead = old.charging && skill !== '落钟重锤' && skill !== '一线天'
    ? pick(`${actor}再不压制，蓄足的${move}轰然迸发`, `${actor}吐气开声，蓄势已久的${move}倾泻而出`)
    : strike(actor, action.weapon || '', skill, kind, pick);
  const parts = [opening + lead + '。'];
  if (chosen && chosen !== target && before.participants[chosen]?.guardedBy === target) {
    parts.push(`${targetName}抢在${name(chosen)}前面，接下了攻势。`);
  }
  const hurt = b.curHp < a.curHp;
  const soaked = b.curShield < a.curShield;
  if (/闪避成功/.test(raw) && !hurt && !soaked) parts.push(`${targetName}侧身让开，劲风擦身而过。`);
  else if (/闪避失败/.test(raw)) parts.push(`${targetName}想要闪身，慢了半步。`);
  else if (/招架成功|格挡成功/.test(raw)) parts.push(`${targetName}迎势一拨，${hurt ? '余劲仍透了进来。' : '来势随之一偏。'}`);
  else if (a.defending && hurt) parts.push(`${targetName}守得紧，卸去了部分力道。`);
  else if (/蒸汽反应/.test(raw)) parts.push('水火相撞，白汽骤然腾起。');
  else if (/感电反应/.test(raw)) parts.push(`电光沿着毒痕窜开，${targetName}一时动弹不得。`);
  else if (a.exposed && !b.exposed) parts.push(`${actor}趁对手立足未稳，直取空门。`);
  else if (/·暴击/.test(raw) && hurt) parts.push('这一击正中要害。');
  else if (skill !== '流光三叠' && changed.length === 1 && (/连击 \d+ 段/.test(raw) || logLines.filter(s => s.includes('命中 ')).length > 1)) parts.push('第一声闷响还没散，后招已接踵而至。');
  if (soaked) parts.push(b.curShield === 0 ? `${targetName}身前的屏障应声碎裂。` : `${targetName}的屏障荡开一圈涟漪，挡住了来势。`);
  if (statuses.some(e => e.kind === 'burst')) parts.push(...statusLines);
  if (hurt && !lifeEvent(target) && (b.curHp <= 0 || !phases.length)) parts.push(impact(targetName, a, b, Math.max(1, before.initialState[target]?.maxHp || 1), pick));
  else if (!hurt && !soaked && !affected(target) && parts.length === 1) parts.push(`${targetName}没有受伤。`);
  const others = changed.slice(1).filter(id => after.participants[id].curHp < before.participants[id].curHp);
  if (others.length) parts.push(`${others.slice(0, 2).map(name).join('、')}${others.length > 2 ? '等人' : ''}也被波及。`);
  if (b.curHp > 0 && !a.exposed && (b.exposed || (!b.maxPoise && /露出破绽|陷入破绽/.test(raw)))) {
    parts.push(a.charging && !b.charging ? `${targetName}架势一散，正在蓄力的「${a.charging.name}」被生生打断。`
      : `${targetName}架势散开，露了破绽。`);
  } else if (b.curHp > 0 && a.charging && !b.charging && /打断/.test(raw)) {
    parts.push(`${targetName}蓄起的「${a.charging.name}」当场溃散。`);
  }
  if (!statuses.some(e => e.kind === 'burst')) parts.push(...statusLines);
  if (!resisted && b.curHp > 0 && /抵抗了连续眩晕/.test(raw)) parts.push(`${targetName}及时稳住了脚步，没被制住。`);
  for (const id of foes) {
    const gained = fresh(id).filter(s => s.tone === 'debuff' && !(s.combat?.cannotAct && /感电反应/.test(raw)));
    for (const status of gained.slice(0, 2)) parts.push(name(id) + effectPhrase(status.name, pick));
  }
  parts.push(...removals);
  if (now.curHp < old.curHp || lifeEvent(actorId)) {
    if (/反击命中/.test(raw)) parts.push(`${targetName}趁势还击，${actor}也挨了一记。`);
    else if (/荆棘|反弹/.test(raw)) parts.push(`反震顺势传回，${actor}也受了伤。`);
    if (now.curHp <= 0 && !lifeEvent(actorId)) parts.push(`${actor}倒在了原地。`);
  } else if (/反击命中/.test(raw) && now.curShield < old.curShield) {
    parts.push(`${targetName}顺势还击，撞在${actor}的屏障上。`);
  } else if (!reduced(actorId) && /汲取/.test(raw) && now.curHp > old.curHp) parts.push(`${actor}借这一击缓过一口气。`);
  parts.push(...specialLines);
  for (const id of present) {
    if (lifeEvent(id) && after.participants[id].curHp <= 0) parts.push(`后招紧随而至，${name(id)}这次没能再站起来。`);
  }
  // 相邻两句都在描述同一名承受者时，第二句可省略主语。
  return parts.map((sentence, i) => {
    if (i && sentence.startsWith(targetName) && parts[i - 1].startsWith(targetName) && !sentence.startsWith(targetName + '的')) {
      return sentence.slice(targetName.length);
    }
    return sentence;
  }).join('') + phases.join('');
}

function effectPhrase(effect: string, pick: PickLine) {
  switch (effect) {
    case '眩晕': return pick('眼前一黑，抬到一半的手僵住了。', '想要还手，手臂却一时不听使唤。', '身子骤然僵住，连脚都挪不开。');
    case '燃烧': return pick('衣角忽然亮起一点红，细火沿着衣缝往上爬。', '肩头冒起一缕青烟，随即蹿出一簇火苗。', '身上沾了火种，扑了两下也没能熄灭。');
    case '碎甲': return pick('的护甲响了一声，细裂从受力处蔓延开来。', '胸前的甲片错开了缝，再难把力道卸净。', '身上的防护裂开一道缺口。');
    case '中毒': return pick('指尖隐隐发麻，毒意正顺着手臂往上爬。', '的动作多了一丝滞涩，毒性开始发作。');
    case '沉默': return '张口念咒，却发不出声音。';
    case '易伤': return '的防线露出空隙。';
    case '虚弱': return pick('脚下虚浮，提不起来先前那股劲了。', '刚想发力，手上却忽然一软。');
    case '嘲讽': return '把注意力转到了挑衅者身上。';
    case '力量': return '握紧了拳，筋骨间透出一股新力。';
    case '敏捷': return '脚步轻了几分，进退间更显从容。';
    case '再生': return '的伤口慢慢开始收拢。';
    case '荆棘': return '身侧浮起一层尖锐的刺影。';
    default: return `身上多了「${effect}」的印记。`;
  }
}
