import { describe, it, expect } from 'vitest';
import { resolvePromptConditions, evaluateSeed, evaluateCond, evaluateVarExpr, hasPromptConditions, passActiveWhen } from './promptConditions';

const R = (t: string, seed = '') => resolvePromptConditions(t, { seedContent: seed, random: () => 0 });

describe('evaluateSeed（,=或 &=与 !=非 ()分组）', () => {
  it('contains / 与 / 或 / 非', () => {
    expect(evaluateSeed('战斗', '一场激烈的战斗')).toBe(true);
    expect(evaluateSeed('战斗 & 受伤', '战斗中受伤了')).toBe(true);
    expect(evaluateSeed('战斗 & 治疗', '战斗中受伤了')).toBe(false);
    expect(evaluateSeed('逃跑, 战斗', '只有战斗')).toBe(true);
    expect(evaluateSeed('!和平', '战斗')).toBe(true);
  });
});

describe('<if …> 条件模板', () => {
  it('seed 分支', () => {
    expect(R('<if seed="战斗">打！<else>安宁</if>', '爆发了战斗')).toBe('打！');
    expect(R('<if seed="战斗">打！<else>安宁</if>', '风平浪静')).toBe('安宁');
  });
});

describe('<if cond="…"> 复合条件（var:/seed:/random: + &,|!()）', () => {
  it('& 与', () => {
    expect(R('<if cond="random:50 & seed:战斗">持剑而战<else>否</if>', '战斗开始')).toBe('持剑而战');
    expect(R('<if cond="random:0 & seed:战斗">持剑而战<else>否</if>', '战斗开始')).toBe('否');
  });
  it(', 或 | 或', () => {
    expect(R('<if cond="random:0, seed:战斗">A<else>B</if>', '战斗')).toBe('A');
    expect(R('<if cond="random:0 | seed:和平">A<else>B</if>', '战斗')).toBe('B');
  });
  it('! 非', () => {
    expect(R('<if cond="!seed:和平">A<else>B</if>', '战斗')).toBe('A');
  });
  it('() 分组：(真&假)假 或 seed真 → 真', () => {
    expect(R('<if cond="(random:0 & seed:x), seed:战斗">A<else>B</if>', '战斗')).toBe('A');
  });
  it('random: 概率（测试注入 rng=()=>0 → 恒 < 阈值）', () => {
    expect(R('<if cond="random:50">A<else>B</if>')).toBe('A');   // 0*100=0 < 50 → 真
    expect(R('<if cond="random:0">A<else>B</if>')).toBe('B');    // 0 < 0 → 假
  });
  it('evaluateCond 直调·空表达式判否', () => {
    expect(evaluateCond('', {})).toBe(false);
    expect(evaluateCond('seed:战斗', { seedContent: '爆发战斗' })).toBe(true);
  });
});

describe('计算标签 + $ref', () => {
  it('<random id> + $random:', () => {
    // rng=()=>0 → min..max 取 min
    expect(R('<random id="d" min="3" max="8" />掷出 $random:d')).toBe('掷出 3');
  });
  it('<random> 无 id 内联', () => {
    expect(R('结果 <random min="7" max="7" />')).toBe('结果 7');
  });
  it('<calc> 四则 + $ref', () => {
    expect(R('<random id="a" min="10" max="10" /><calc id="b" expr="$random:a * 2 + 1" />答案 $calc:b')).toBe('答案 21');
  });
  it('<max>/<min>', () => {
    expect(R('<max id="m" values="3, 9, 5" />最大 $max:m')).toBe('最大 9');
    expect(R('<min id="n" values="3, 9, 5" />最小 $min:n')).toBe('最小 3');
  });
});

describe('快速返回', () => {
  it('无标记原样返回', () => {
    expect(R('这是一段普通预设文本，没有任何条件模板。')).toBe('这是一段普通预设文本，没有任何条件模板。');
  });
  it('hasPromptConditions 快路径判断', () => {
    expect(hasPromptConditions('<if var="主角.HP百分比 < 30">x</if>')).toBe(true);
    expect(hasPromptConditions('普通文本')).toBe(false);
    expect(hasPromptConditions('')).toBe(false);
  });
});

describe('<if var="变量名 op 值">（ctx.vars 运行时变量快照）', () => {
  const V = (t: string, vars: Record<string, string>, seed = '') => resolvePromptConditions(t, { seedContent: seed, random: () => 0, vars });
  it('数值比较 + else', () => {
    expect(V('<if var="主角.HP百分比 < 30">濒死<else>健康</if>', { '主角.HP百分比': '25' })).toBe('濒死');
    expect(V('<if var="主角.HP百分比 < 30">濒死<else>健康</if>', { '主角.HP百分比': '80' })).toBe('健康');
  });
  it('字符串相等 / 全角运算符归一', () => {
    expect(V('<if var="世界.名 == 火影世界">木叶</if>', { '世界.名': '火影世界' })).toBe('木叶');
    expect(V('<if var="主角.阶位 ＝ 三阶">A<else>B</if>', { '主角.阶位': '三阶' })).toBe('A');
  });
  it('~= 包含（清单类文本）', () => {
    expect(V('<if var="主角.技能清单 ~= 御剑术">剑修</if>', { '主角.技能清单': '御剑术、火球术' })).toBe('剑修');
    expect(V('<if var="主角.技能清单 ~= 冰箭">冰</if>', { '主角.技能清单': '御剑术' })).toBe('');
  });
  it('未知/空值变量：仅 != 判真', () => {
    expect(V('<if var="不存在 == 1">A<else>B</if>', {})).toBe('B');
    expect(V('<if var="不存在 != 1">A<else>B</if>', {})).toBe('A');
    expect(V('<if var="主角.称号 < 30">A<else>B</if>', { '主角.称号': '' })).toBe('B');   // 空值绝不落进字符串比较
  });
  it('非纯数字走字符串比（"Lv.5"/"三阶" 不被 parseFloat 截头）', () => {
    expect(V('<if var="主角.等级 == 3阶">A<else>B</if>', { '主角.等级': '3阶' })).toBe('A');
    expect(V('<if var="主角.等级 == 3">A<else>B</if>', { '主角.等级': '3阶' })).toBe('B');
  });
  it('cond 里 var: 原子与 seed 混合 + ! 取反', () => {
    expect(V('<if cond="var:主角.阶位 == 三阶 & seed:战斗">A<else>B</if>', { '主角.阶位': '三阶' }, '战斗开始')).toBe('A');
    expect(V('<if cond="!var:主角.阶位 == 三阶">A<else>B</if>', { '主角.阶位': '三阶' })).toBe('B');
  });
  it('ctx 未传 vars：非 != 一律判否走 else', () => {
    expect(R('<if var="主角.HP百分比 < 30">A<else>B</if>')).toBe('B');
  });
  it('evaluateVarExpr 直调：畸形表达式（无 op/无名）判否', () => {
    expect(evaluateVarExpr('主角.HP百分比', { vars: { '主角.HP百分比': '10' } })).toBe(false);
    expect(evaluateVarExpr('== 3', { vars: {} })).toBe(false);
    expect(evaluateVarExpr('', {})).toBe(false);
  });
});

describe('passActiveWhen（🎯 activeWhen 条件门·世界书条目/自定义注入共用）', () => {
  it('空/缺省=过；非空按 <if cond> 语法求值', () => {
    expect(passActiveWhen(undefined, {})).toBe(true);
    expect(passActiveWhen('   ', {})).toBe(true);
    expect(passActiveWhen('var:阶位 == 五阶', { vars: { 阶位: '五阶' } })).toBe(true);
    expect(passActiveWhen('var:阶位 == 五阶', { vars: { 阶位: '三阶' } })).toBe(false);
    expect(passActiveWhen('seed:战斗', { seedContent: '爆发了战斗' })).toBe(true);
    expect(passActiveWhen('var:阶位 == 五阶 , seed:战斗', { vars: {}, seedContent: '战斗打响' })).toBe(true);   // 或：seed 分支救场
  });
});

describe('旧版模板兼容', () => {
  it('已失效的条件和否定表达式都不能意外启用世界书或旧人设', () => {
    for (const condition of ['cell:a/b/c > 2', '!cell:a/b/c > 2', 'a/b/c > 2', 'db:foo', 'sql:SELECT 1', 'seed:战斗 | !cell:a/b/c > 2']) {
      expect(passActiveWhen(condition, { seedContent: '战斗' })).toBe(false);
      expect(R('前<if cond="' + condition + '">甲<else>乙</if>后', '战斗')).toBe('前后');
    }
  });
  it('旧的分阶段人设整段停用，其他条件和文本照常解析', () => {
    const old = '<if cell="人物/角色/好感度 >= 70">热络<else><if cell="人物/角色/好感度 >= 20">熟识<else>冷淡</if></if>';
    expect(R('前' + old + '<if seed="战斗">保留</if>后', '战斗')).toBe('前保留后');
    expect(R('前<if db="db.x.count()>0">A<else>B</if>后')).toBe('前后');
    expect(R('前<if sql="SELECT 1">A<else>B</if>后')).toBe('前后');
    expect(R('<if seed="战斗">' + old + '命中<else>未命中</if>', '战斗')).toBe('命中');
  });
  it('旧查询和引用不参与求值，也不会原样发送', () => {
    expect(R('甲{[db.x.find() as found]}乙$v:found{[sql "SELECT 1"]}丙')).toBe('甲乙丙');
    expect(R('甲<calc id="x" expr="cell:a/b/c + 1" />$calc:x乙')).toBe('甲乙');
  });
  it('基于变量与关键词的嵌套分支和多组条件保持生效', () => {
    const content = '<if var="HP > 0"><if seed="战斗">搏斗<else>待机</if><else>休息</if>';
    const ctx = { vars: { HP: '80' }, seedContent: '战斗开始' };
    expect(resolvePromptConditions(content, ctx)).toBe('搏斗');
    expect(resolvePromptConditions(content, { ...ctx, seedContent: '沉默' })).toBe('待机');
    expect(resolvePromptConditions(content, { ...ctx, vars: { HP: '0' } })).toBe('休息');
    expect(evaluateCond('var:HP > 20 & (seed:战斗 | seed:团战) & !(seed:撤退 | seed:休息)', ctx)).toBe(true);
  });
});
