import {describe, expect, it} from 'vitest';
import {checkProposal,ruleRequest} from './combatRuleBinding';

describe('人工绑定建议与持续状态',()=>{
  it('提示词中的完整示例均可按对应类型读取',()=>{
    const examples=ruleRequest.match(/\{"rules":\[\{"kind":[^。\n]*?\}\]\}/g) ?? [];
    expect(examples).toHaveLength(3);
    for(const raw of examples) {
      const {rules}=JSON.parse(raw);
      const mode=rules[0].trigger?'passive':'active';
      expect(checkProposal(raw,mode,true)).toEqual({rules});
    }
    expect(ruleRequest).toContain('damage');
    expect(ruleRequest).toContain('allEnemy');
  });
  it('旧规则与主动、被动状态共用同一校验',()=>{
    expect(checkProposal('令全体敌人禁疗2回合','active').rules).toEqual([{kind:'healBlock',target:'allEnemy',turns:2}]);
    expect(checkProposal('使用后使敌人防御降低20%','active').rules)
      .toEqual([{kind:'status',effect:{tag:'defDown',rate:.2,target:'enemy',turns:2}}]);
    const proposal=checkProposal('受到攻击时有30%概率使攻击者沉默1回合','passive');
    expect(proposal.rules).toHaveLength(1);
    expect(checkProposal(JSON.stringify(proposal),'passive',true)).toEqual(proposal);
    expect(checkProposal(JSON.stringify(proposal),'active',true).rules).toHaveLength(0);
    expect(checkProposal('每场首次受到致命伤害时保留1点生命','passive').rules)
      .toEqual([{kind:'deathWard',turns:0,uses:1}]);
  });
  it('禁止夹带无关字段、丢弃直接伤害、修改固定腐败参数',()=>{
    const valid={kind:'status',trigger:'onHit',effect:{tag:'corrosion',chance:.6,stacks:1}};
    for(const input of [{rules:[valid],command:'other'}, {rules:[{...valid,script:'custom'}]},
      {rules:[{...valid,effect:{...valid.effect,rate:.9}}]}, {rules:[valid,{kind:'status',effect:{tag:'deal'}}]}]){
      expect(checkProposal(JSON.stringify(input),'passive',true)).toMatchObject({rules:[],pending:expect.any(String)});
    }
    expect(checkProposal('造成150%攻击伤害，降低目标20%防御力','active').rules).toHaveLength(0);
  });
});
