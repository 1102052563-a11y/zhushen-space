import { describe, expect, it } from 'vitest';
import { toHtmlWithImages, userToHtml, toHtmlWithImagesCached } from './narrativeHtml';

const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('正文结算框', () => {
  it.each('结算 日志 战报 战斗 掉落 奖励 登场 离场 信息卡 资源 敌方 环境效果 判定 目标 提示 任务 成长 装备替换 获得 获取 入手 拾取 战利品 开启 物品 宝箱 商店 交易 购买'.split(' '))(
    '原识别范围的复合标题 %s 保留文本与字段顺序', key => {
      const head = '【临时' + key + '｜第二阶段】';
      const html = toHtmlWithImages('**' + head + '**\n目标：守住北门。\n进度：2 / 3');
      expect(html).toContain('data-zs-box="block"');
      expect(text(html)).toBe(head + '目标：守住北门。进度：2 / 3');
    });
  it('按标题选择图标，未知标题、无标题引用、普通文字和自定义 HTML 互不影响', () => {
    const html = toHtmlWithImages('> 【边城】判定结果：未确认。\n\n＞ 任务已提交。\n\n【边城】\n正文。\n<div>【奖励】</div>');
    expect(html.match(/data-ruling="entry"/g)).toHaveLength(2);
    expect(html).toContain('data-zs-kind="quote"');
    expect(html).not.toContain('rec-verdict');
    expect(html).toContain('<div>【奖励】</div>');
  });
  it('朗读属性不变，分句不会单列右引号或破坏占位符', () => {
    const html = toHtmlWithImagesCached(605, '【行动日志】\n顾岚说：「营业到 21:00。」', [], { speakable:true, npcNames:['顾岚'] });
    expect(html).toContain('data-line="营业到 21:00。"');
    expect(html).toContain('data-speaker="顾岚"');
    expect(html).not.toContain('@@ZS');
    expect(html.match(/class="rec-line/g)).toHaveLength(1);
    expect(text(html)).toBe('【行动日志】顾岚说：「营业到 21:00。」🔊');
  });
  it('表达式和金额只改变读法，不会伪造结果或改写单位、数值', () => {
    const raw = '【关键判定 | 生还】\n判定结果：失败。\n消耗与变化：获得当地货币400000日元（当前合计508800日元）。\n生命值 104/120，法力值 90/90。';
    const html = toHtmlWithImages(raw);
    expect(html).toContain('rec-verdict no');
    expect(html).toContain('rec-money income');
    expect(html).toContain('rec-balance');
    expect(text(html)).toBe(raw.replaceAll('\n',''));
    expect(toHtmlWithImages('【判定】\n判定结果：未成功。')).not.toContain('rec-verdict');
  });
  it('兼容世界结算嵌套、击杀表及玩家和剧情检定', () => {
    const dice = '<检定结果>开锁 → 大失败（反噬）（d20:1+2=3）\n后果：断裂</检定结果>';
    for (const render of [userToHtml, toHtmlWithImages]) {
      const html = render(dice);
      expect(html).toContain('data-grade="大失败"');
      expect(html).toContain('反噬己方');
    }
    const s = toHtmlWithImages('<世界结算>\n【任务结算】\n阶段：2\n\n【奖励结算】\n货币：2600\n</世界结算>\n<击杀结算>+6\n守卫|同阶|主角 +6</击杀结算>');
    expect(s).toContain('data-zs-box="world"');
    expect(s.match(/data-zs-box="block"/g)).toHaveLength(2);
    expect(s).toContain('data-zs-box="kill"');
    expect(s).not.toContain('@@ZS');
  });
  it('文本中的引号、比较符和转义实体不能变成标签或数据属性', () => {
    const s = toHtmlWithImages('【时间结算｜" x="1】\n原值：2 < 4 & 5 > 3\n当前：12:10');
    expect(s).toContain('&lt;');
    expect(s).toContain('&amp;');
    expect(s).not.toMatch(/<[^>]* x="1/);
  });
});
