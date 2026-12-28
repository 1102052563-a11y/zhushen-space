import { describe, expect, it } from 'vitest';
import { looksDead } from './npcStore';

describe('NPC 状态中的死讯', () => {
  it.each([
    '得知失踪的信差已死亡后脸色发白，仍继续核账。',
    '听闻同僚当场身亡，留在门外等候。',
    '值守中，获悉马洛确认阵亡。',
  ])('听到他人死讯仍然存活：%s', status => {
    expect(looksDead(status)).toBe(false);
  });

  it('较长状态中末尾的死讯仍属于信差', () => {
    const status = '韩奎在侧账房核对账单，已交付今日工钱。'.repeat(7) + '得知失踪的信差已死亡后脸色发白，仍继续核账。';
    expect(status.length).toBeGreaterThan(120);
    expect(looksDead(status)).toBe(false);
  });

  it.each([
    '已死亡', '伤重已死亡', '死亡', '得知自己已死亡', '听闻噩耗后当场死亡',
    '听闻信差已死亡，随后本人也已死亡。',
    '得知同伴已阵亡后遭袭当场毙命。',
    '已死亡；此前听闻同僚当场身亡。',
  ])('仍识别本人死亡：%s', status => {
    expect(looksDead(status)).toBe(true);
  });
});
