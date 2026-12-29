import { PRIVATE_ARCHIVE_FIELDS } from './privateArchive';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanonRoute } from '../store/canonRouteStore';
import { useCharacters } from '../store/characterStore';
import { useGame } from '../store/gameStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { createDraft, displayAge, resolveCreation, startingQuantity } from './characterCreation';
import { buildOpening, initializeCreation, prepareCreation } from './creationSession';
import { computeMaxEp, computeMaxHp } from './derivedStats';

const hero = resolveCreation({
  ...createDraft(), name: '蓝山', age: '24', difficulty: '普通', gender: '女', appearance: '短发',
  prevProfession: '木匠', attrs: { str: 5, agi: 6, con: 7, int: 8, cha: 9, luck: 5 },
});

describe('新角色建档', () => {
  beforeEach(() => {
    usePlayer.setState(usePlayer.getInitialState());
    useGame.setState(useGame.getInitialState());
    useCanonRoute.setState(useCanonRoute.getInitialState());
    useCharacters.setState({ characters: {} });
    useItems.setState({ items: [] });
    useNpc.setState({ npcs: {} });
  });

  it('随从在预览确认到正式入队后仍有完整的原始档案，不把对象转成字符串', () => {
    const privateArchive = Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k, k === '处女' ? '未知' : 0]));
    const ally = { name: '春晓', gender: '女', age: 25, privateArchive };
    const prepared = prepareCreation({ ...hero, companions: [ally] });
    prepared.initialize(() => {});
    expect(useNpc.getState().npcs.C1.privateArchive).toEqual(privateArchive);
  });

  it('年龄与开场一致，不重复单位，保留非数字描述和自定义模板的原值', () => {
    const data = { ...hero, age: '28 岁' };
    expect(['28 岁', '28', '28岁', undefined, '外观十八岁'].map(displayAge))
      .toEqual(['28岁', '28岁', '28岁', '未知', '外观十八岁']);
    expect(buildOpening(data)).toContain('28岁 · 木匠');
    expect(buildOpening(data)).toContain('三小时');
    expect(buildOpening(data, '${age}岁 / ${年龄}岁 / ${age}')).toBe('28岁 / 28岁 / 28 岁');
  });

  it('开局先按自带天赋计算满血蓝，不将效果写入原始六维', () => {
    initializeCreation({ ...hero, talentName: '护心', talentEffect: '体质+2、法力上限+15' }, vi.fn());
    expect(useGame.getState().player).toMatchObject({ maxHp: 180, hp: 180, maxMp: 135, mp: 135 });
    expect(usePlayer.getState().profile.attrs).toEqual(hero.attrs);
  });

  it('携带数量从预览到入包保持一致，错误值只给一件', () => {
    expect([2, '2', -3, 0, 1.1, NaN, [], true, {}].map(startingQuantity)).toEqual([2, 2, 1, 1, 1, 1, 1, 1, 1]);
    initializeCreation({ ...hero, startItems: [{ name: '普通干粮', quantity: '2' }] }, vi.fn());
    expect(useItems.getState().items).toMatchObject([{ name: '普通干粮', quantity: 2 }]);
  });

  it('先写主角、路线、血蓝、天赋与背包，全部随从入队后再补全数值', () => {
    const writes: string[] = [];
    const observers = [
      usePlayer.subscribe(() => writes.push('主角')),
      useCanonRoute.subscribe(() => writes.push('路线')),
      useGame.subscribe(() => writes.push('血蓝')),
      useCharacters.subscribe(() => writes.push('天赋')),
      useItems.subscribe(() => writes.push('背包')),
      useNpc.subscribe(() => writes.push('随从')),
    ];
    try {
      initializeCreation({
        ...hero, canonRoute: true, talentName: '巧匠', talentEffect: '加速制作',
        talentRarity: '', talentSource: '', talentCategory: '',
        startItems: [null, {}, { name: '锤子', grade: '绿色', attack: '1-3', score: 12, killCount: 0, quantity: -1 }],
        companions: [{}, { name: '何雨', npcTag: '同事', bioStrength: 'T1', age: 21 }, { name: '乔松' }],
      }, () => writes.push('补全'));
    } finally {
      observers.forEach(unsubscribe => unsubscribe());
    }
    expect(writes).toEqual(['主角', '路线', '路线', '血蓝', '血蓝', '血蓝', '血蓝', '天赋', '背包', '随从', '随从', '补全']);
    expect(usePlayer.getState().profile).toMatchObject({
      name: '蓝山', preParadiseJob: '木匠', appearance: '短发', baseAppearance: '短发', attrs: hero.attrs,
      background: '【开局设定】所属乐园：轮回乐园｜游戏难度：普通（40属性点）｜性别：女｜种族：人类｜年龄：24｜性格：—｜主角背景：木匠',
    });
    expect(useCanonRoute.getState()).toMatchObject({ enabled: true, stationIndex: 0 });
    const hp = computeMaxHp(hero.attrs);
    const ep = computeMaxEp(hero.attrs);
    expect(useGame.getState().player).toMatchObject({ maxHp: hp, hp, maxMp: ep, mp: ep });
    expect(useCharacters.getState().characters.B1.traits).toMatchObject([{
      name: '巧匠', effect: '加速制作', desc: '加速制作', rarity: 'C', category: '特殊异能类', source: '开局自带',
    }]);
    expect(useItems.getState().items).toMatchObject([{
      name: '锤子', category: '其他物品', gradeDesc: '绿色', combatStat: '1-3', score: '12', killCount: '0',
      quantity: 1, equipped: false, acquisition: '开局携带', tags: ['开局携带'],
    }]);
    expect(useNpc.getState().npcs.C1).toMatchObject({
      name: '何雨', age: '21', npcTag: '同事', bioStrength: 'T1',
      partyMember: true, onScene: true, isBond: true, isFriend: true, keepForever: true,
    });
    expect(useNpc.getState().npcs.C2).toMatchObject({ name: '乔松', npcTag: '随从' });
  });

  it('未选路线、天赋、物品或随从时不写入额外数据', () => {
    const complete = vi.fn();
    initializeCreation(hero, complete);
    expect(complete).not.toHaveBeenCalled();
    expect(useCanonRoute.getState().enabled).toBe(false);
    expect(useCharacters.getState().characters.B1).toBeUndefined();
    expect(useItems.getState().items).toEqual([]);
    expect(useNpc.getState().npcs).toEqual({});
  });

  it('随从数值补全失败仍保留已建档的队伍', () => {
    initializeCreation({ ...hero, companions: [{ name: '乔松' }] }, () => { throw new Error('补全失败'); });
    expect(useNpc.getState().npcs.C1.name).toBe('乔松');
  });
});
