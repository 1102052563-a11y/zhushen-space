import { type Skill, type Talent, useCharacters } from '../store/characterStore';
import { describeRule, isActiveRule, parseSpecial, type Rule } from './combatRuleParser';
import { usePlayer } from '../store/playerStore';
import { useNpc, defaultNpcRecord } from '../store/npcStore';
import { useCombat, newLogId, type CombatStatBlock } from '../store/combatStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { assembleBattle, buildCombatant, damagePipeline } from './combatEngine';
import { type CombatSpec, type CombatEffect, type TargetMode } from './combatTags';
import { tierReference } from './combatTactics';
import { weaponBudget } from './combatEquipment';
import { deriveBattlefieldAffixes } from './battlefield';
import { TIERS } from './derivedStats';

export const arenas = [
  {name:'长桥对刀',zone:'栖鸦长桥',foe:'巡桥刀客',note:'单挑 · 招架与反击',story:'落日只剩一线红。桥心那人拿刀鞘敲了敲木栏，等你走近，拇指一推，雪亮的刀锋滑出半寸。'},
  {name:'余烬回廊',zone:'回廊废墟',foe:'守灯人',note:'术式 · 燃烧与引爆',story:'回廊下，一盏油灯偏了偏。灯芯分明已经熄透，焦味却贴着你的袖口爬了上来。守灯人拢起手指，等着火星复燃。'},
  {name:'雾港围猎',zone:'灰港街巷',foe:'钩镰手',note:'双人协作 · 护卫与群攻',story:'雾里先传来锁链拖地的声音。走在前面的闻笛反手挡住一柄钩镰，墙头另有一道冷光，已经瞄向她的背心。'},
  {name:'断钟之下',zone:'旧钟楼',foe:'执刑官',note:'首领 · 蓄力与破韧',story:'铜钟断在半空，裂隙里簌簌往下掉灰。执刑官把沉重的锤头从石缝里拔出来，横在你和出口之间。'},
];
const move = (name:string, level:string, target:TargetMode, effects:CombatEffect[], effect:string, cooldown=0):Skill => ({
  name, id:'S_'+name, level, desc:effect, effect, cooldown:cooldown+'回合', skillType:'主动', addedAt:1,
  numeric:{kind:'skill',combat:{target,effects} satisfies CombatSpec},
});
const hit = (mult:number,times=1):CombatEffect => ({tag:'deal',mult,times});
const blade = [
  move('折锋重斩','稀有','enemy',[hit(1.5)],'迎面重斩，削减大量韧性。'),
  move('流光三叠','稀有','enemy',[hit(.5,3)],'三次斩击，合计 150% 物攻。'),
  move('截脉','史诗','enemy',[hit(1.2),{tag:'stun',turns:1}],'封住下一次行动，可打断蓄力。'),
  move('回风斩','史诗','allEnemy',[hit(1.35)],'刃风扫过敌方全体。'),
  move('静息','精良','self',[{tag:'cleanse'}],'净化减益，消除身上的火种。',1),
  move('铁衣','稀有','ally',[{tag:'block',mult:1.2}],'为自己或同伴凝起护盾。',2),
  move('雷切','史诗','enemy',[hit(1.8)],'雷系斩击，雨天威力提升。',2),
  move('霜降','传说','enemy',[hit(2.55)],'冰霜附刃。'),
  move('一线天','奥义','enemy',[hit(2.35)],'蓄力后挥出一线刀光，受控会中断。',4),
];
const foes = [
  [move('穿林','稀有','enemy',[hit(1.4)],'刀尖直取胸前。'),move('断潮重击','史诗','enemy',[hit(1.65)],'以刀背压住对手。')],
  [move('点灯','精良','enemy',[{tag:'burn',turns:4}],'火系法术，点燃敌人。'),move('焚烬','稀有','enemy',[{tag:'detonate'}],'火系法术，引爆残留火种。')],
  [move('拖镰','稀有','enemy',[hit(1.2),{tag:'weak',turns:2}],'割伤并削弱对手。')],
  [move('落钟重锤','史诗','enemy',[hit(1.95)],'蓄力后挥出重锤。'),move('碎岩','稀有','enemy',[hit(1.15),{tag:'sunder',stacks:2}],'砸开护甲。')],
];
export const grades = ['无武器','白色','绿色','蓝色','紫色','金色','传说级','史诗级'];
export function trainingStats(tierIndex:number, grade:string) {
  const tier = TIERS[tierIndex], level=tierIndex*10+5;
  const ref=tierReference({tier,level});
  const bonus = grade === grades[0] ? 0 : weaponBudget(tier,grade);
  const estimate=(atkTier:number, mult:number)=>damagePipeline({duelSource:{tier,level},atkTier,defTier:ref.defense,base:atkTier*mult}).dmg;
  return {tier,level,ref,bonus,basic:estimate(ref.atk+bonus,1),bare:estimate(ref.atk,1),slash:estimate(ref.atk+bonus,1.5)};
}
export const trainingModes = [
  { id: 'plain', name: '普通', hp: 100, ep: 100, tip: '' },
  { id: 'exchange', name: '生命转换', hp: 90, ep: 12, tip: '先用血契回流，再观察受击后的法力变化。护盾吸收的伤害不计入回澜。' },
  { id: 'survival', name: '免死与复活', hp: 8, ep: 70, tip: '直接普攻，观察致命一击如何触发余命和还魂。也可先用止息锁血，比较天赋消耗。' },
  { id: 'contest', name: '规则对抗', hp: 100, ep: 90, tip: '先后对主敌使用破命印和封魂印，再以重斩试刀。也可以只用其中一印，观察对方还剩哪种保命手段。' },
  { id: 'status', name: '状态演练', hp: 100, ep: 100, tip: '先用挫刃降低攻击，观察敌人行动后还剩几次。选雾港围猎，用雾缚比较两名对手的抗性。' },
  { id: 'rot', name: '腐败之触', hp: 100, ep: 100, tip: '连续普攻同一名陪练。每层腐败降低 8% 防御，3 层时治疗减半，5 层时造成其最大生命 12% 的伤害并清空层数。' },
  { id: 'custom', name: '自定义', hp: 65, ep: 40, tip: '每次只测试一项能力。可调整初始生命与法力，比较临界值前后的判定。' },
] as const;
export type TrainingMode = (typeof trainingModes)[number]['id'];
export const ruleExamples = [
  ['生命转换', '消耗10%最大生命，恢复20%最大法力'],
  ['法力护盾', '用法力抵消30%受到的伤害'],
  ['复活', '死亡后复活，恢复30%最大生命，每场1次'],
  ['未写数值', '扣血回蓝'],
] as const;
export const statusExamples = [
  ['降攻', '降低敌人30%攻击力，持续2回合'],
  ['降防', '使敌人防御降低20%，持续2回合'],
  ['群体禁疗', '令全体敌人禁疗2回合'],
  ['群体虚弱', '对敌方全体施加虚弱，持续2回合'],
  ['命中施毒', '攻击命中后使目标中毒3层'],
  ['命中腐败', '命中时有60%概率施加1层腐败'],
] as const;
type Ability = { name: string; rules: Rule[]; opponent?: boolean };
export function trainingPlan(mode: TrainingMode, custom = '', guaranteed = false) {
  const abilities: Ability[] = [];
  let pending: string | undefined;
  const ward: Ability = { name: '余命', rules: [{ kind: 'deathWard', uses: 1, turns: 1 }] };
  const revive: Ability = { name: '还魂', rules: [{ kind: 'revive', uses: 1, hpRate: .3 }] };
  if (mode === 'exchange') {
    abilities.push({ name: '血契回流', rules: [{ kind: 'exchange', hpRate: .1, epRate: .2 }] },
      { name: '回澜', rules: [{ kind: 'convert', rate: .3 }] });
  } else if (mode === 'survival') {
    abilities.push(ward, revive, { name: '止息', rules: [{ kind: 'lock', turns: 2, cooldown: 4 }] });
  } else if (mode === 'contest') {
    abilities.push({ name: '破命印', rules: [{ kind: 'ignoreWard', turns: 3 }] },
      { name: '封魂印', rules: [{ kind: 'antiRevive', turns: 3 }] },
      { name: '凝碧', rules: [{ kind: 'manaShield', rate: .3 }] },
      { ...ward, opponent: true }, { ...revive, opponent: true });
  } else if (mode === 'status') {
    abilities.push(
      { name: '挫刃', rules: [{ kind: 'status', effect: { tag: 'atkDown', rate: .3, turns: 2, target: 'enemy', resistType: 'physical', chance: 1 } }] },
      { name: '穿甲印', rules: [{ kind: 'status', effect: { tag: 'defDown', rate: .2, turns: 2, target: 'enemy', resistType: 'physical', chance: .85 } }] },
      { name: '雾缚', rules: [{ kind: 'status', effect: { tag: 'weak', turns: 2, target: 'allEnemy', resistType: 'mental', chance: .8 } }] },
      { name: '枯潮', rules: [{ kind: 'healBlock', turns: 2, target: 'allEnemy' }] },
    );
  } else if (mode === 'rot') {
    abilities.push({ name: '腐败之触', rules: [{ kind: 'status', trigger: 'onHit',
      effect: { tag: 'corrosion', target: 'enemy', chance: guaranteed ? 1 : .6, ...(guaranteed ? { resistType: 'none' as const } : {}) } }] });
  } else if (mode === 'custom') {
    const parsed = parseSpecial({ effect: custom.trim() }, 'auto');
    pending = parsed.pending;
    if (!parsed.rules.length) pending ||= '请写明触发条件、效果、次数或具体数值。';
    if (parsed.rules.some(isActiveRule) && parsed.rules.some(r => !isActiveRule(r))) {
      pending = '请将主动技能与被动天赋分开测试。';
    }
    if (!pending) {
      abilities.push({ name: '自拟能力', rules: parsed.rules });
      if (parsed.rules.some(r => r.kind === 'antiRevive' || r.kind === 'suppressRevive')) abilities.push({ ...revive, opponent: true });
      if (parsed.rules.some(r => r.kind === 'ignoreWard' || r.kind === 'bypassWard')) abilities.push({ ...ward, opponent: true });
    }
  }
  return {
    mode, pending,
    sparring: mode === 'rot' || mode === 'status' || abilities.some(a => a.rules.some(r => r.kind === 'status' || r.kind === 'healBlock')),
    abilities: abilities.map(a => ({ ...a, active: isActiveRule(a.rules[0]), effect: a.rules.map(r => describeRule(r)).join('；') })),
  };
}

export function beginTraining(arena:number, tierIndex:number, grade:string, sky:string, manual:boolean,
  plan=trainingPlan('plain'), hp=100, ep=100) {
  if (!(window as Window & {duelMemoryOnly?:boolean}).duelMemoryOnly) throw Error('演练只可在独立窗口启动。');
  if (plan.pending) throw Error(plan.pending);
  const scene=arenas[arena];
  const {tier,level,ref,bonus}=trainingStats(tierIndex,grade);
  const a=ref.standard;
  const attrs={str:a,agi:a,con:a,int:a,cha:a,luck:5};
  const items:InventoryItem[]=[
    {id:'potion',name:'止血药剂',category:'消耗品',gradeDesc:'紫色',quantity:2,equipped:false,tags:[],effect:'恢复生命',addedAt:1},
    {id:'cleanse',name:'涤尘散',category:'消耗品',gradeDesc:'蓝色',quantity:1,equipped:false,tags:[],effect:'净化减益',addedAt:2},
  ];
  if(bonus) items.push({id:'blade',name:'寒鸦长刀',category:'武器',gradeDesc:grade,quantity:1,equipped:true,tags:[],effect:'窄刃长刀',combatStat:'攻击力 '+bonus,addedAt:3});
  useItems.setState({items});
  usePlayer.setState(s=>({profile:{...s.profile,tier,level,attrs,name:'行者',location:scene.zone}}));
  const kit=(id:string,moves:Skill[])=>{
    const skills: Skill[] = [], traits: Talent[] = [];
    for (const {name, effect, rules, active, opponent} of plan.abilities) {
      if (id !== (opponent ? 'C1' : 'B1')) continue;
      const entry = { name, effect, desc: '', addedAt: 1 };
      if (active) skills.push({ ...entry, id: 'S_' + name, skillType:'主动', level:'稀有',
        numeric: { kind:'skill', combat:{ rules } } });
      else traits.push({ ...entry, rarity:'S', numeric:{ kind:'talent', combat:{ rules } } });
    }
    return {id, skills:[...skills, ...moves], traits};
  };
  useCharacters.setState({characters:{
    B1:kit('B1',blade), C1:kit('C1',foes[arena]),
    C2:kit('C2',[move('冷箭','稀有','enemy',[hit(1.4)],'一箭破空。')]),
    C3:kit('C3',[move('风息','稀有','ally',[{tag:'heal',mult:1}],'治疗队友。',2),move('斜月','稀有','enemy',[hit(1.25)],'斜刺敌人。')]),
  }});
  const opponent=(id:string,name:string,weapon:string) => ({
    ...defaultNpcRecord(id), name,realm:tier+'·Lv.'+level,attrs,
    items:[{id:'weapon_'+id,addedAt:1,name:weapon,quantity:1,category:'武器',gradeDesc:'白色',effect:'',equipped:true,combatStat:'攻击力 '+Math.round(.08*ref.atk)}],
  });
  useNpc.setState({npcs:{C1:opponent('C1',scene.foe,['环首刀','青铜灯','钩镰','石锤'][arena]),C2:opponent('C2','伏弩手','手弩'),C3:opponent('C3','闻笛','短剑')}});
  const p=buildCombatant('B1','player'), foe=buildCombatant('C1','enemy');
  p.initHp=Math.max(1,Math.round(p.maxHp*hp/100)); p.initEp=Math.round(p.maxEp*ep/100);
  const blocks:Record<string,CombatStatBlock>={B1:p,C1:foe};
  if (arena===1) {foe.matk=Math.round(ref.atk*1.1);foe.attrs.int=Math.round(a*(tierIndex>=3 ? 5:1)*1.3);}
  if (arena===2) {blocks.C2=buildCombatant('C2','enemy');blocks.C3=buildCombatant('C3','player');}
  if (arena===3) {
    foe.maxHp=foe.initHp=Math.round(ref.hp*1.85);
    foe.bossPhases=[
      {hpPct:.7,strength:2,announce:'执刑官松开短链，铁锤带着碎石荡向外圈。'},
      {hpPct:.35,strength:3,cleanse:true,shieldPct:.06,announce:'最后一截钟绳断了。铜屑逆着气流飞起，在执刑官身前结成一面金属屏障。'},
    ];
  }
  // 陪练只改本局的初始属性。用原有持续治疗通道对照减疗前后差值。
  if (plan.sparring) {
    for (const [id, block] of Object.entries(blocks)) {
      if (id === 'B1') continue;
      const scale = plan.mode === 'status' ? .55 : .2;
      block.patk = Math.max(1, Math.round(block.patk * scale));
      block.matk = Math.max(1, Math.round(block.matk * scale));
      if (block.side === 'enemy') {
        if (plan.mode === 'status' && id === 'C2') {
          block.attrs = { ...block.attrs, con: Math.round(block.attrs.con * 1.5), cha: Math.round(block.attrs.cha * 1.5) };
        }
        block.maxHp = ref.hp * (plan.mode === 'status' ? 2 : 4);
        block.initHp = Math.round(block.maxHp * .9);
        block.bossPhases = [];
      }
    }
  }
  const targeted = plan.abilities.some(a => a.opponent);
  if (targeted) foe.initHp=Math.max(1,Math.round(foe.maxHp*.1));
  const preset = trainingModes.find(m => m.id === plan.mode)!;
  const reason = plan.mode === 'plain' ? scene.name : scene.name + ' · ' + preset.name;
  const battle=assembleBattle(blocks,{rules:'duel-v2',training:true,reason,location:scene.zone,
    endConditions:['击败对手'],battlefieldAffixes:deriveBattlefieldAffixes(sky,scene.zone)},manual);
  if (plan.sparring) {
    const recovery = Math.round(ref.hp * .04);
    for (const id of battle.context.enemyTeam) {
      battle.participants[id].status.push({
        id: 'spar-regen-' + id, name: '再生', source: id, tone: 'buff', startTurn: 1, addedAt: 1,
        combat: { hotPerRound: recovery }, effect: '每轮基础回复 ' + recovery + ' HP',
      });
    }
  }
  battle.log.push({id:newLogId(),type:'opening',round:0,text:scene.story,narration:scene.story,timestamp:Date.now()});
  if (plan.mode !== 'plain') {
    // 特殊演练固定行者先动，便于在相同生命与法力下复测主动技。
    battle.order = ['B1', ...battle.order.filter(id => id !== 'B1')];
    battle.stage = 'awaiting_player';
    const text = plan.abilities.map(a => (a.opponent ? scene.foe : p.name) + ' · ' + a.name + '　' + a.effect).join('\n');
    battle.log.push({id:newLogId(),type:'context',round:0,text,narration:preset.name + ' · 行者先手，初始生命 ' + p.initHp + '，法力 ' + p.initEp + '。',timestamp:Date.now()});
  }
  useCombat.getState().setConfig({manualAllyControl:manual,autoBattle:false,sfxOn:false});
  useCombat.setState({battle,undoSnapshot:null,apiBusy:false,apiStatus:''});
}

