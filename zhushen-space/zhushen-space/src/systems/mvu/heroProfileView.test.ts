import { expect, it } from 'vitest';
import { lkPlayerField, useLocks } from '../../store/lockStore';
import { usePlayer } from '../../store/playerStore';
import { object, type Row } from './contextRows';
import { buildHero, planHero } from './hero';
import { compactHeroProfile } from './heroProfileView';
import { heroReviewGaps } from './profileReview';
import { applyMvuPatch } from './protocol';

it('只收起可以提示首次补写的空白档案，保留原入口、锁定、零值和布尔值', () => {
  const source = {
    主角: { 姓名: '白榆', 阶位: '一阶', 生命值: 0, 法力值: 0, 外观: '', 状态: '一切正常', 乐园币: 0 },
    主角档案: {
      身份: '', 职业: ' ', 原职业: '', 所属乐园: '', 契约者编号: '', 烙印等级: '',
      性别: '', 种族: '', 外貌基底: '', 体型: '', 性格: '', 背景: '', 种族详情: '', 性格详情: '', 生图提示词: '',
      头衔: '', 竞技场排名: '', 生物强度: 'T1', _锁定: ['生物强度', '性格'], _主角锁定: ['外观'],
      _已通关: [], _生命名称: '', _法力名称: ' ', _血条样式: '', _生命系数: {}, _法力系数: {},
      _有立绘: false, _立绘标签: '', _立绘提示词: '', _立绘外观: '', _形象特征: null,
      _真实属性: { 力量: 0 }, _黄金技能点: 0, _技能点: 0, _潜能点: 0, 未知旧字段: '',
    },
    基础属性: { 力量: 0 }, 自定义变量: { 职业: '' }, 在场NPC: { C1: { 性格: '' } },
  };
  const saved = structuredClone(source);
  const result = compactHeroProfile(source);
  expect(result.主角档案).toEqual({
    头衔: '', 竞技场排名: '', 生物强度: 'T1', 性格: '', _锁定: ['生物强度', '性格'], _主角锁定: ['外观'],
    _有立绘: false, _真实属性: { 力量: 0 }, _黄金技能点: 0, _技能点: 0, _潜能点: 0, 未知旧字段: '',
  });
  for (const key of ['主角', '基础属性', '自定义变量', '在场NPC'] as const) expect(result[key]).toBe(source[key]);
  expect(heroReviewGaps(source).missing).toHaveLength(14);
  expect(compactHeroProfile(result)).toBe(result);
  expect(source).toEqual(saved);
});

it('仅合并同一描述的逐字副本，身份、职业、原职业、稳定外貌和动态外观互不替代', () => {
  const current = '黑发，灰衣';
  const source = {
    主角: { 外观: current, 状态: current },
    主角档案: {
      职业: '医师', 身份: '医师', 原职业: '医师', 头衔: '医师', 背景: '【开局设定】医师',
      契约者编号: '000031', 外貌基底: current, _立绘外观: current,
      种族: '人类', 种族详情: '人类', 性格: '沉稳', 性格详情: '沉稳',
      生图提示词: 'black hair', _立绘标签: 'black hair', _立绘提示词: 'black hair',
    },
  };
  expect(compactHeroProfile(source)).toEqual({
    主角: source.主角,
    主角档案: {
      职业: '医师', 身份: '医师', 原职业: '医师', 头衔: '医师', 背景: '【开局设定】医师',
      契约者编号: '000031', 外貌基底: current, 种族: '人类', 性格: '沉稳', 生图提示词: 'black hair',
    },
  });
  expect(source.主角档案.种族详情).toBe('人类');
});

it('保留独立描述、已锁定副本、自定义系数、历史外观和形象内有意留空的设定', () => {
  const source = {
    主角: { 外观: '白衣' },
    主角档案: {
      性格: '谨慎', 性格详情: '谨慎，厌恶风险', 种族: '精灵', 种族详情: '精灵',
      外貌基底: '灰衣', _立绘外观: '灰衣', 生图提示词: 'white', _立绘标签: 'gray', _立绘提示词: 'gray hair',
      _锁定: ['种族详情'], _主角锁定: [], _已通关: ['边城'], _生命名称: '血池', _法力名称: '怒气',
      _生命系数: { con: 0 }, _法力系数: { int: 10 }, _形象特征: { forms: { 默认: { appearance: '' } } },
    },
  };
  expect(compactHeroProfile(source)).toBe(source);
  const limited: Row = { 主角: { 外观: '' }, 其他: { _生命系数: {} } };
  expect(compactHeroProfile(limited)).toBe(limited);
});

it('省略的首填字段仍由完整快照逐字段 replace，已锁定字段与确定后的外貌基底不可改写', () => {
  const player = usePlayer.getState(), pins = useLocks.getState();
  try {
    player.setProfile({ profession: '', contractorId: '', baseAppearance: '', personality: '' });
    pins.clearLocks();
    pins.lock(lkPlayerField('personality'));
    const apply = (key: string, value: string) => {
      const { data } = buildHero();
      const next = applyMvuPatch([{ op: 'replace', path: '/主角档案/' + key, value }], data);
      planHero(data, next, '', usePlayer.getState().profile.level)();
    };
    const original = buildHero().data;
    const view = object(compactHeroProfile(original).主角档案);
    expect(view).not.toHaveProperty('外貌基底');
    expect(view).not.toHaveProperty('契约者编号');
    expect(view).toHaveProperty('性格', '');
    expect(() => apply('性格', '活泼')).toThrow('锁定');
    apply('外貌基底', '银发灰眸');
    apply('契约者编号', '000009');
    const current = object(compactHeroProfile(buildHero().data).主角档案);
    expect(current).toMatchObject({ 外貌基底: '银发灰眸', 契约者编号: '000009' });
    expect(current._锁定).toEqual(expect.arrayContaining(['外貌基底', '契约者编号', '性格']));
    expect(() => apply('外貌基底', '金发')).toThrow('已经确定');
    expect(original.主角档案).toMatchObject({ 外貌基底: '', 契约者编号: '' });
  } finally {
    usePlayer.setState(player, true);
    useLocks.setState(pins, true);
  }
});
