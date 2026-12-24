import { describe, it, expect } from 'vitest';
import { defaultNpcRecord } from '../store/npcStore';
import { isPetLike, isCompanionTag, ownerOf, selectPetTargets } from './petEvolution';

describe('按回合筛选演化目标', () => {
  const pets = [
    { ...defaultNpcRecord('C1'), name: '青羽|雄', extra: { 化名: '青团' } },
    { ...defaultNpcRecord('C10'), name: '墨羽' },
    { ...defaultNpcRecord('G2'), name: '火灵' },
  ];
  const selected = (text: string, raw = '') => selectPetTargets(pets, text, raw).map(r => r.id);

  it('按姓名、化名或完整编号识别接令、治疗和召唤，只处理命中的个体', () => {
    expect(selected('我命令宠物青羽留守。')).toEqual(['C1']);
    expect(selected('青团受伤，火灵挡下了箭矢。')).toEqual(['C1', 'G2']);
    expect(selected('我召唤火灵。')).toEqual(['G2']);
    expect(selected('伤口正在愈合。', '<state>hp.C10 += 15</state>')).toEqual(['C10']);
    expect(selected('我观察四周。', '<upstore>add("G2",{"4":"疲惫"})</upstore>')).toEqual(['G2']);
    expect(selected('我换了其它座位。')).toEqual([]);
  });

  it('参战及旧档文字倒计时仍需处理', () => {
    const state = [{ ...pets[0], inCombat: true }, { ...pets[1], status: '虚弱（剩 2 回合）' }, pets[2]];
    expect(selectPetTargets(state, '我在整理衣装。', '')).toEqual(state.slice(0, 2));
  });

  it('单纯回忆和登场提示不消耗请求，若正文或指令还有实际变化仍保留目标', () => {
    const memory = '我只提到了青羽的名字。';
    expect(selected(memory, '<state>presence = C1:mention</state>')).toEqual([]);
    expect(selected(memory, '<state>presence = C1:mention\nhp.C1 -= 2</state>')).toEqual(['C1']);
    expect(selected('我想起青羽，随即命令青羽去放哨。')).toEqual(['C1']);
  });

  it.each(['', '命令它们掩护。', '它受了重伤。', '青团回到岸上，另一只还在水中。', '召唤物已经消散。'])(
    '对无法可靠判断的指代、集体或空正文保留合批核对 %s', text => {
      expect(selectPetTargets(pets, text, '')).toEqual(pets);
    });
});

describe('isPetLike（宠物/召唤物 从 NPC 演化分流的唯一判据）', () => {
  it('宠物 / 召唤物 → true', () => {
    expect(isPetLike({ npcTag: '宠物' })).toBe(true);
    expect(isPetLike({ npcTag: '召唤物' })).toBe(true);
  });
  it('契约者 / 土著 / 随从 / 空 / 未定义 → false（仍留在 NPC 演化）', () => {
    expect(isPetLike({ npcTag: '契约者' })).toBe(false);
    expect(isPetLike({ npcTag: '土著' })).toBe(false);
    expect(isPetLike({ npcTag: '随从' })).toBe(false);
    expect(isPetLike({ npcTag: '' })).toBe(false);
    expect(isPetLike({ npcTag: undefined })).toBe(false);
    expect(isPetLike({})).toBe(false);
  });
});

describe('isCompanionTag（随行伙伴＝随从/宠物/召唤物——随行清单/编号表统一判据，防散写漏召唤物）', () => {
  it('随从 / 宠物 / 召唤物 → true', () => {
    expect(isCompanionTag({ npcTag: '随从' })).toBe(true);
    expect(isCompanionTag({ npcTag: '宠物' })).toBe(true);
    expect(isCompanionTag({ npcTag: '召唤物' })).toBe(true);   // 历史坑：散写 随从||宠物 时召唤物被漏掉
  });
  it('契约者 / 土著 / 空 → false', () => {
    expect(isCompanionTag({ npcTag: '契约者' })).toBe(false);
    expect(isCompanionTag({ npcTag: '土著' })).toBe(false);
    expect(isCompanionTag({})).toBe(false);
  });
});

describe('ownerOf（归属外键·缺省=主角B1）', () => {
  it('有 ownerId 用 ownerId，缺省回退 B1', () => {
    expect(ownerOf({ ownerId: 'C3' })).toBe('C3');
    expect(ownerOf({ ownerId: 'B1' })).toBe('B1');
    expect(ownerOf({ ownerId: undefined })).toBe('B1');
    expect(ownerOf({})).toBe('B1');
    expect(ownerOf({ ownerId: '' })).toBe('B1');
  });
});
