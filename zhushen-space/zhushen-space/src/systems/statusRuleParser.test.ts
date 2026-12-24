import { describe, expect, it } from 'vitest';
import { describeRule, isActiveRule, parseSpecial, type Rule } from './combatRuleParser';
import { inferEffectsFromSkill } from './combatTags';
import { parseStatusText } from './statusRuleParser';

const corrosion = '每次攻击有60%概率施加一层腐败。每层降低目标8%防御，最多5层。达到3层时，目标受到的治疗效果降低50%。达到5层时，引爆全部腐败，造成目标最大生命值12%的真实伤害。引爆后清空层数。';
const status = (effect:unknown, trigger?:string) => ({kind:'status',effect,...(trigger?{trigger}:{})});
const pending = (input:unknown) => expect(parseSpecial(input)).toMatchObject({rules:[],pending:expect.any(String)});
const examples:[string,unknown][] = [
  ['降低敌人30%攻击力',status({tag:'atkDown',rate:.3,target:'enemy',turns:2})],
  ['使敌人防御降低20%，持续2回合',status({tag:'defDown',rate:.2,target:'enemy',turns:2})],
  ['敌方全体攻击力下降30%，持续3轮',status({tag:'atkDown',rate:.3,target:'allEnemy',turns:3})],
  ['令全体敌人禁疗2回合',{kind:'healBlock',target:'allEnemy',turns:2}],
  ['令全体敌人无法复活2回合',{kind:'antiRevive',target:'allEnemy',turns:2}],
  ['对敌方全体施加虚弱，持续2回合',status({tag:'weak',target:'allEnemy',turns:2})],
  ['无视全体敌人的免死，持续2回合',{kind:'ignoreWard',target:'allEnemy',turns:2}],
  ['令目标流血，持续2回合，每回合造成攻击力8%的伤害',status({tag:'bleed',target:'enemy',rate:.08,turns:2})],
  ['使敌人燃烧3回合，每轮造成20点伤害',status({tag:'burn',target:'enemy',flat:20,turns:3})],
  ['攻击命中后使目标中毒3层',status({tag:'poison',target:'enemy',stacks:3},'onHit')],
  ['受到攻击时有30%概率使攻击者沉默1回合',status({tag:'silence',target:'enemy',chance:.3,turns:1},'onHurt')],
  ['命中时有60%概率施加1层腐败',status({tag:'corrosion',target:'enemy',chance:.6,stacks:1},'onHit')],
  [corrosion,status({tag:'corrosion',target:'enemy',chance:.6,stacks:1},'onHit')],
  ['提升我方全体20%攻击力，持续3回合',status({tag:'atkUp',target:'allAlly',rate:.2,turns:3})],
  ['使自身防御提高20%，持续一回合',status({tag:'defUp',target:'self',rate:.2,turns:1})],
  ['使目标受到的治疗效果降低50%，持续2回合',status({tag:'wound',rate:.5,target:'enemy',turns:2})],
  ['赋予友方2层再生，持续3回合',status({tag:'regen',target:'ally',stacks:2,turns:3})],
  ['受击时获得2层荆棘，持续1回合',status({tag:'thorns',target:'self',stacks:2,turns:1},'onHurt')],
  ['回合开始时使我方全体防御提升10%',status({tag:'defUp',target:'allAlly',rate:.1,turns:2},'turnStart')],
  ['防御后获得1层敏捷，持续2回合',status({tag:'dexterity',target:'self',stacks:1,turns:2},'onDefend')],
  ['击杀目标后获得1层力量，持续3回合',status({tag:'strength',target:'self',stacks:1,turns:3},'onKill')],
];
describe('持续状态与控制规则',()=>{
  it.each(examples)('自由文案、机器字段与说明一致 %s',(effect,rule)=>{
    const parsed = parseSpecial({effect});
    expect(parsed).toEqual({rules:[rule]});
    const result = parsed.rules[0] as Rule;
    const mode = isActiveRule(result)?'active':'passive';
    expect(parseSpecial({numeric:{combat:{rules:[rule],effects:[]}}},mode)).toEqual(parsed);
    expect(parseSpecial({combat:{rules:[rule]}},mode)).toEqual(parsed);
    expect(describeRule(result)).not.toMatch(/undefined|NaN/);
  });
  it('战斗规格可以指定全体目标，显式冲突时停用',()=>{
    expect(parseSpecial({combat:{target:'allEnemy',rules:[{kind:'healBlock',turns:2}]}}))
      .toEqual({rules:[{kind:'healBlock',turns:2,target:'allEnemy'}]});
    expect(parseSpecial({combat:{target:'allAlly',rules:[status({tag:'defUp',rate:.2})]}}))
      .toEqual({rules:[status({tag:'defUp',rate:.2,target:'allAlly',turns:2})]});
    pending({combat:{target:'self',rules:[status({tag:'atkDown',rate:.2})]}});
    pending({combat:{target:'enemy',rules:[status({tag:'weak',target:'allEnemy'})]}});
    pending({rules:[{kind:'healBlock',target:'allAlly',turns:1}]});
  });
  it('支持多项被动规则，单条主动、混用和重复规则均按原有约束校验',()=>{
    const a=status({tag:'poison',stacks:2,target:'enemy'},'onHit');
    const b=status({tag:'bleed',turns:2,rate:.08,target:'enemy'},'onHit');
    expect(parseSpecial({rules:[a,b]},'passive')).toEqual({rules:[a,b]});
    pending({rules:[a,a]});
    pending({rules:[b,status({tag:'weak'})]});
    pending({rules:[{...a,cooldown:3}]});
    pending({rules:[a],effects:[{tag:'deal'}]});
    pending({rules:[status({tag:'silence'},'custom')]});
    expect(parseSpecial({rules:[a]},'active').pending).toBeTruthy();
  });
  it('严格检查各字段，不允许用速效、伤害或不支持的参数冒充持续状态',()=>{
    for (const effect of [
      {tag:'atkDown'}, {tag:'defUp',rate:0}, {tag:'weak',rate:.25}, {tag:'bleed',rate:1.5},
      {tag:'wound',rate:40}, {tag:'poison',chance:-1}, {tag:'stun',chance:.2,turns:0},
      {tag:'poison',stacks:3,maxStacks:2}, {tag:'silence',target:'self'}, {tag:'stun',resistType:'evil'},
      {tag:'corrosion',turns:3}, {tag:'corrosion',rate:.05}, {tag:'weak',removable:1},
      {tag:'regen',stackMode:'wrong'}, {tag:'charge'}, {tag:'heal'}, {tag:'deal'}, {tag:'__proto__'},
    ]) pending({rules:[status(effect)]});
    const e = {tag:'bleed',target:'enemy',rate:.08,turns:3,chance:.4,stacks:1,maxStacks:5,stackMode:'stack',resistType:'physical',removable:false};
    expect(parseSpecial({rules:[status(e)]})).toEqual({rules:[status(e)]});
  });
  it('模糊百分比、条件和修改固定腐败机制不可执行',()=>{
    for(const text of ['使敌人攻击力降低','攻击命中时有概率使目标中毒','使敌人防御降低120%','使目标沉默10回合',
      '令敌人同时虚弱和中毒，持续2回合','命中时有110%概率施加1层腐败',corrosion.replace('8%','20%'),corrosion.replace('5层时','4层时')])
      pending({effect:text});
  });
  it('直接伤害和已有标签不被替换，标签引擎单独提取附带状态',()=>{
    const separate={effect:'令目标防御降低20%，持续2回合',damage:'攻击150%'};
    expect(parseSpecial(separate,'active')).toEqual({rules:[]});
    expect(parseStatusText(separate,'active',{includeDamage:true})).toEqual({rules:[status({tag:'defDown',rate:.2,turns:2,target:'enemy'})]});
    expect(parseSpecial({...separate,damage:'无'}).rules.length).toBe(1);
    const effect='造成150%攻击伤害，并使敌人防御降低20%';
    expect(parseSpecial({effect})).toEqual({rules:[]});
    for (const input of [separate,{effect}]) {
      expect(inferEffectsFromSkill(input)).toMatchObject([
        {tag:'deal',mult:1.5}, {tag:'defDown',rate:.2,turns:2,target:'enemy'},
      ]);
    }
    expect(parseStatusText({effect},'active',{includeDamage:true})).toEqual({rules:[status({tag:'defDown',rate:.2,turns:2,target:'enemy'})]});
    for(const v of [
      {effect:'令敌方全体虚弱2回合',combat:{effects:[{tag:'weak',turns:2}]}},
      {effect:'命中后有30%概率施加中毒',numeric:{combat:{triggers:[{on:'onHit',effect:{tag:'poison'}}]}}},
      {effect:'净化自身流血与中毒'}, {effect:'获得100点护盾'}, {name:'腐败之触',effect:'劈砍'},
      {effect:'对中毒目标额外造成30%伤害'}, {effect:'攻击力+10%，力量+2'}, {effect:'免疫眩晕2回合'},
    ]) expect(parseSpecial(v)).toEqual({rules:[]});
  });
});
