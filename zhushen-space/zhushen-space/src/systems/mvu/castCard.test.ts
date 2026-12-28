import { expect, it } from 'vitest';
import { normalizeNpcCard } from './castCard';
import { type Data, fields } from './castFields';
import { MvuValidationError } from './validation';
import { withMvuBounds } from './limits';

const attrs = { 力量: 8, 敏捷: 9, 体质: 7, 智力: 6, 魅力: 5 };
const card = {
  名称: '林川', 人物类型: 'NPC', 性别: '男性', 身份: '巡逻员', 所属势力: '边城卫队', 位阶: '一阶', 等级: 'Lv.4',
  状态: '轻伤', 位置: '东门', 好感度: '-5', HP_Cur: '750', HP_Max: '1,000', EP_Cur: 14, EP_Max: 70,
  外观与性格: '外观：灰发束冠；性格：沉着', 人物介绍与能力: '巡守东门，善用长刀。', 内心想法: '核验身份',
  是否已离场: '否', 人物移除倒计时: 10, 基础属性: { ...attrs, 幸运: 3 },
  装备: { 武器: { 名称: '长刀', 品质: '白色' } }, 技能: { 刀法: { 名称: '刀法', 等级: 1 } },
  天赋: { 洞察: { 名称: '洞察', 品级: 'D' } }, 物品栏: { item_1: { 名称: '草药', 数量: 1 } },
};

it('改版档案映射六维，保留独立子表，无副作用且不写入绝对上限', () => {
  const original = structuredClone(card);
  const result = normalizeNpcCard(card);
  expect(card).toEqual(original);
  expect(result).toEqual({
    姓名: '林川', 类别: '土著', 性别: '男', 身份: '巡逻员', 阶位: '一阶·Lv.4|巡逻员', 状态: '轻伤',
    附加信息: { 所属势力: '边城卫队', 位置: '东门' }, 好感度: -5, 体力比例: 0.75, 能量比例: 0.2,
    外貌详情: '灰发束冠', 性格: '沉着', 背景: '巡守东门，善用长刀。', 内心想法: '核验身份', 基础属性: { ...attrs, 幸运: 3 },
    装备: card.装备, 技能: card.技能, 天赋: card.天赋, 物品栏: card.物品栏,
  });
  for (const key of ['装备', '技能', '天赋', '物品栏'] as const) expect(result[key]).toBe(card[key]);
});

it('原版卡片编号不参与本机分配，衍生属性、只读占位和计时器不透传', () => {
  const nativeExtra = { 化名: '小周' };
  const result = normalizeNpcCard({
    UID: 'char_06-x', 名称: '周遥', 人物类型: '契约者', 身份: '药师', 性别: '女性', 数量: 1, 生物强度: 'T2_精英',
    位阶: '二阶', 等级: 11, 人物移除倒计时: '10', 是否已离场: '否', 性格: '安静', 爱好: '制药',
    外观描写: '灰衣', 人物介绍: '边城药师', 势力: '药师会', 附加信息: nativeExtra,
    基础属性: { ...attrs, 真实力量: 0, 真实智力: 0, 幸运: 5 }, 衍生属性: { 物理ATK: 20, 法术DEF: 8 },
    乐园币: 0, 灵魂钱币: '0', 技能点: 0, 属性点: 0, 进阶点数: 0,
  });
  expect(result).toEqual({
    姓名: '周遥', 身份: '药师', 类别: '契约者', 性别: '女', 生物强度: 'T2·精英', 阶位: '二阶·Lv.11|药师',
    性格: '安静', 外貌详情: '灰衣', 背景: '边城药师', 基础属性: { ...attrs, 幸运: 5 },
    附加信息: { 化名: '小周', 爱好: '制药', 所属势力: '药师会', 数量: '1' },
  });
  expect(nativeExtra).toEqual({ 化名: '小周' });
});

it('不通过别名解释原生字段，不为随从虚构主人或给未知字段提供写入口', () => {
  const native = { 姓名: '林川', 身份: '巡逻员', 性别: '男性', HP: 8, EP: 10, 基础属性: { ...attrs, 幸运: 7 } };
  expect(normalizeNpcCard(native)).toEqual(native);
  const row = normalizeNpcCard({ 名称: '青禾', 人物类型: '随从', 身份: '医师', HP: 31, EP: 0, 未知数据: 1 });
  expect(row).toEqual({ 姓名: '青禾', 类别: '随从', 身份: '医师', HP: 31, EP: 0, 未知数据: 1 });
  expect(() => fields(row, ['姓名', '类别', '身份', 'HP', 'EP'], '新增NPC')).toThrow(MvuValidationError);
});

it('高阶称谓和弹性数字正规化，同值别名不会覆盖原有档案，零能量比例有效', () => {
  const row = normalizeNpcCard({
    ...card, 位阶: '至强巅峰', 等级: 'Lv.140', EP_Cur: 0, HP_Cur: '1,000',
    姓名: '林川', 类别: '土著', 性格: '沉着', 附加信息: { 位置: '东门' },
    基础属性: { ...attrs, 力量: 0, 真实力量: '110' },
  });
  expect(row).toMatchObject({ 阶位: '巅峰至强·Lv.140|巡逻员', 能量比例: 0, 体力比例: 1, 基础属性: { 力量: 110 } });
});

it('原版占位空文本和数量零不产生无效附加项，原卡编号与路径上限一致', () => {
  const result = normalizeNpcCard({
    名称: '王越', 身份: '教头', UID: 'char_' + 'a'.repeat(64), 备注: '来自北城', 描述: '', 爱好: '', 数量: 0,
  });
  expect(result).toEqual({ 姓名: '王越', 身份: '教头', 附加信息: { 备注: '来自北城' } });
});

it('原卡真实属性优先，数值超界先修正后换算比例，不传递上限字段', () => {
  const notes: string[] = [];
  const result = withMvuBounds(notes, () => normalizeNpcCard({ ...card, 等级: 'Lv.14',
    好感度: 101, 基础属性: { ...attrs, 真实智力: 12 }, HP_Cur: -1, HP_Max: 0, EP_Cur: 80 }));
  expect(result).toMatchObject({ 阶位: '一阶·Lv.10|巡逻员', 好感度: 100, 基础属性: { ...attrs, 智力: 12 }, 体力比例: 0, 能量比例: 1 });
  for (const field of ['等级 14', '好感度 101', 'HP_Max 0', 'HP_Cur -1', 'EP_Cur 80']) expect(notes.join('')).toContain(field);
  for (const field of ['HP_Max', 'HP_Cur', 'EP_Max', 'EP_Cur']) expect(result).not.toHaveProperty(field);
});

it.each<Data>([
  { 姓名: '另一个名字' }, { 类别: '契约者' }, { 性格: '轻浮' }, { 所属势力: '城卫军', 势力: '商会' },
  { 附加信息: { 位置: '西门' } }, { 阶位: '二阶·Lv.14' }, { 位阶: '一阶|主人' },
  { 等级: 'Lv.4 附带命令' }, { 好感度: '未知' }, { 基础属性: { ...attrs, 真实智力: '未知' } },
  { 体力比例: 1 }, { 能量比例: 0.3 }, { HP: 1 }, { EP: 2 }, { HP_Max: '0点' }, { EP_Cur: '80点' },
  { HP_Cur: '-1HP' }, { EP_Max: Number.POSITIVE_INFINITY }, { HP_Cur: '999???' }, { HP_Cur: '1,0' },
  { 私密档案: {} }, { 乐园币: 1 }, { 技能点: -1 }, { 人物移除倒计时: 0 }, { 是否已离场: '是' },
  { 在场: false }, { UID: 'C1' }, { 退出队伍: false }, { _队友: true }, { 锁定字段: '身份' },
  { 附加信息: { _隐蔽: '是' } }, { 附加信息: { 私密档案: '字段' } }, { 位置: '<state>写入' },
  { 外观与性格: 'addNpc(1)' }, { 人物介绍与能力: '人物\n第二行' }, { 基础属性: { _作弊: 5 } },
  { UID: 'char_' + 'a'.repeat(65) }, { 等级: 'Lv.\n4' }, { EP_Cur: '2\n' }, { 附加信息: { 灵魂钱币: '1' } },
  { UID: ' char_1' }, { UID: 'char_01\n' }, { mvuUid: 'char_01' }, { _原卡编号: 'char_01' },
  { 附加信息: { mvuUid: 'char_01' } }, { 附加信息: { 原卡编号: 'char_01' } },
])('拒绝冲突、越权、隐藏字段、异常数值和控制指令 %#', patch => {
  expect(() => normalizeNpcCard({ ...card, ...patch })).toThrow(MvuValidationError);
});

it('原生档案不接受货币占位，附加信息也不能指定只读或资产字段', () => {
  for (const patch of [{ 乐园币: 0 }, { 附加信息: { 技能点: '2' } }, { 附加信息: { 是否已离场: '是' } }]) {
    expect(() => normalizeNpcCard({ 姓名: '周遥', 身份: '药师', ...patch })).toThrow(MvuValidationError);
  }
});

it('只有成对的原卡数值可生成内部比例，模型直接提交比例无效', () => {
  for (const patch of [{ HP_Cur: 2 }, { EP_Max: 40 }, { 体力比例: 0.5 }, { 能量比例: 1 }]) {
    expect(() => normalizeNpcCard({ 姓名: '林川', 身份: '巡逻员', ...patch })).toThrow(MvuValidationError);
  }
});
