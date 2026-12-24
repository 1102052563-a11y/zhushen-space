import { describe, expect, it } from 'vitest';
import { describeRule, isActiveRule, parseSpecial, type Rule } from './combatRuleParser';

const exchange = {
  name: '鲜血献祭', type: 'active',
  cost: { resource: 'hp', basis: 'maxHp', ratio: .15, minimumRemaining: 1 },
  effects: [{ action: 'restore', resource: 'ep', basis: 'maxEp', ratio: .35 }], cooldown: 3,
};
const pending = (input: unknown) => expect(parseSpecial(input)).toMatchObject({ rules: [], pending: expect.any(String) });
const wrapped = (...rules: unknown[]) => ({ numeric: { combat: { effects: [], rules } } });
const samples: [string, Rule][] = [
  ['消耗10%最大生命，恢复20%最大法力', { kind:'exchange', hpRate:.1, epRate:.2 }],
  ['消耗自身最大生命值的15%，恢复最大法力值的35%', { kind:'exchange', hpRate:.15, epRate:.35 }],
  ['支付20点生命，恢复40点蓝量', { kind:'exchange', hpFlat:20, epFlat:40 }],
  ['每场战斗首次受到致命伤害时保留1点生命', { kind:'deathWard', uses:1, turns:0 }],
  ['受到致命伤害时保留1点生命，获得一回合不死状态，每场战斗触发一次', { kind:'deathWard', uses:1, turns:1 }],
  ['死亡后复活，恢复30%最大生命，每场2次', { kind:'revive', uses:2, hpRate:.3 }],
  ['受到伤害时，将实际损失生命的30%转化为法力', { kind:'convert', rate:.3 }],
  ['用法力抵消30%受到的伤害', { kind:'manaShield', rate:.3 }],
  ['锁血两回合', { kind:'lock', turns:2 }],
  ['获得不死状态，持续一回合', { kind:'undying', turns:1 }],
  ['使目标2回合内无法复活', { kind:'antiRevive', turns:2 }],
  ['无视目标免死，持续1回合', { kind:'ignoreWard', turns:1 }],
  ['禁止目标接受治疗2回合', { kind:'healBlock', turns:2 }],
  ['击杀后禁止目标复活', { kind:'suppressRevive' }],
  ['攻击无视免死', { kind:'bypassWard' }],
];

describe('特殊能力白名单', () => {
  it.each(samples)('可识别明确文案 %s', (effect, rule) => {
    const mode = isActiveRule(rule) ? 'active' : 'passive';
    expect(parseSpecial({ effect }, mode)).toEqual({ rules:[rule] });
    expect(parseSpecial(wrapped(rule), mode)).toEqual({ rules:[rule] });
    expect(parseSpecial({ combat:{rules:[rule]} })).toEqual({ rules:[rule] });
    expect(describeRule(rule)).not.toMatch(/undefined|NaN/);
  });
  it('接受 HP 代价对象和指定最大法力恢复，拒绝错误基准与附带效果', () => {
    const expected = { rules:[{kind:'exchange', hpRate:.15, epRate:.35, cooldown:3}] };
    expect(parseSpecial(exchange, 'active')).toEqual(expected);
    expect(parseSpecial({ combat: exchange })).toEqual(expected);
    pending({ ...exchange, cost:{...exchange.cost, basis:'currentHp'} });
    pending({ ...exchange, cost:{...exchange.cost, minimumRemaining:0} });
    pending({ ...exchange, effects:[...exchange.effects, {tag:'deal'}] });
    pending({ ...exchange, effects:[{...exchange.effects[0], target:'enemy'}] });
  });
  it('天赋多规则保留顺序，免死有默认次数，装备主动效果不能变为常驻', () => {
    const values = [{kind:'deathWard'}, {kind:'convert', rate:.4}];
    expect(parseSpecial(wrapped(...values),'passive')).toEqual({rules:[{kind:'deathWard',uses:1,turns:0}, values[1]]});
    expect(parseSpecial({affix:'每场战斗首次受到致命伤害时保留1点生命',activeEffect:'不死2回合'}, 'passive'))
      .toEqual({rules:[{kind:'deathWard',uses:1,turns:0}]});
  });
  it('拒绝缺失与越界数值、条件、重复、主动混配、冲突的双份配置', () => {
    for (const bad of [
      {kind:'exchange',hpRate:.1,hpFlat:5,epFlat:23}, {kind:'exchange',hpRate:0,epRate:1},
      {kind:'deathWard',uses:5}, {kind:'revive'}, {kind:'lock',turns:0}, {kind:'undying',turns:1.5},
      {kind:'convert',rate:NaN}, {kind:'manaShield',rate:2}, {kind:'revive',uses:1,hpRate:Infinity},
      {kind:'suppressRevive',chance:.1}, {kind:'unknown'}, null, 0, [],
    ]) pending(wrapped(bad));
    const lock = {kind:'lock',turns:1};
    pending(wrapped(lock, {kind:'deathWard'}));
    pending(wrapped(lock, {kind:'ignoreWard',turns:1}));
    pending(wrapped({kind:'deathWard'}, {kind:'deathWard'}));
    pending({ combat:{effects:[{tag:'deal'}], rules:[lock]} });
    pending({ ...wrapped(lock), combat:{rules:[{kind:'revive',hpRate:.3}]} });
    pending({ combat:{rules:'not-json'},effect:'锁血2回合' });
    pending({ combat:{rules:[{kind:'convert',rate:.2},{kind:'invalid'}]} });
  });
  it.each(['扣血回蓝','不死','锁血','以血换蓝','死亡后复活','获得不死状态','触发复活，恢复300%最大生命',
    '有30%概率免死一次','复活队友，恢复30%最大生命','时间回溯','生命互换','消耗10%当前生命，恢复20%最大法力',
    '受到致命伤害保留1点生命并获得不死状态','锁血10回合'])('含糊或不支持的效果必须待适配 %s', text => pending({effect:text}));
  it('已标记待适配、额外战斗效果和矛盾目标无法执行', () => {
    const lock = {kind:'lock', turns:2};
    pending({pending:'条件未知', ...wrapped(lock)});
    pending({combat:{pending:true,rules:[lock]}});
    pending({combat:{target:'enemy',rules:[lock]}});
    pending({combat:{target:'self',rules:[{kind:'antiRevive',turns:1}]}});
    pending({numeric:{kind:'talent',combat:{rules:[lock]}}});
    pending({numeric:{combat:exchange},effects:[{tag:'deal'}]});
    pending({effect:'待适配，锁血2回合'});
    pending({effect:'生命低于30%时锁血2回合'});
    pending({effect:'时停并获得2回合不死'});
    expect(parseSpecial({type:'passive',...wrapped(lock)},'active')).toMatchObject({rules:[],pending:expect.any(String)});
    pending({effect:'造成伤害并禁止治疗2回合'});
    pending({effect:'受伤后将实际损失生命转化为法力', attrBonus:'生命上限+20%'});
    pending({effect:'锁血，冷却3回合'});
  });
  it('独立解析装备的每条常驻词缀，不借用其他栏位的倍率或持续时间', () => {
    const affix='【精通】：暴击率+10%；【回澜】：将实际损失生命的20%转化为法力；【余命】：免死1次';
    expect(parseSpecial({affix, effect:'攻击造成120%伤害',combatStat:'穿透+5%',activeEffect:'不死2回合'},'passive'))
      .toEqual({rules:[{kind:'convert',rate:.2},{kind:'deathWard',uses:1,turns:0}]});
    pending({affix:'【精通】：暴击率+10%；【回澜】：将实际损失生命转化为法力'});
  });
  it('技能栏分开的消耗、冷却和效果也能识别', () => {
    expect(parseSpecial({cost:'10%最大生命',effect:'恢复20%最大法力',cooldown:'3回合'}))
      .toEqual({rules:[{kind:'exchange',hpRate:.1,epRate:.2,cooldown:3}]});
    expect(parseSpecial('锁血一回合，冷却三回合')).toEqual({rules:[{kind:'lock',turns:1,cooldown:3}]});
  });
  it('名称、种族、普通战技、伤害和一般回复不构成特殊规则', () => {
    for (const input of [
      {name:'不死鸟',race:'不死族',skillType:'主动',effect:'攻击造成150%伤害'},
      {name:'锁血',effect:'造成物理伤害，附加中毒'}, {effect:'对不死族伤害提升30%'},
      {effect:'为自身施加法力护盾，获得50点护盾'},
      {effect:'受到伤害时，恢复10点法力'}, {effect:'攻击不死生物时造成200%伤害'},
      {effect:'造成伤害后恢复20%法力'}, {name:'复活',effect:'恢复最大生命的20%'},
      {effect:'生命上限+250，法力上限+100，暴击率+10%'}, {effect:'受到攻击时获得100点护盾'},
      {name:'不死',desc:'守卫不死族的墓地'}, {effect:'造成100%伤害', combat:{effects:[{tag:'deal',mult:1}]}},
      undefined, null,
    ]) expect(parseSpecial(input)).toEqual({rules:[]});
  });
});
