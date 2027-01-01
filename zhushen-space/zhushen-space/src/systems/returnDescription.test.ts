import { describe, expect, it } from 'vitest';
import { parseNarrativeReply } from './narrativeOutput';
import { mergeReturnDescription } from './settlementState';

const card='<世界结算>已回归，获得货币：12000 乐园币</世界结算>';
const pay='<state>\n乐园币 += 12000\ncharacter.B1.worldSource = 0\n</state>';
const status='<state>\ncharacter.B1.location = "房间"\ncharacter.B1.appearance = "风衣"\ncharacter.B1.status = "完好"\n</state>';
describe('世界结算分段回复',()=>{
  it('模板里的标签不参与发奖，回归的外观和位置归入同一组状态',()=>{
    const reply='<Interleaving><planning>预览<世界结算>及<state></planning>'+card+
      '<planning>草案<state>乐园币 += 100</state></planning>'+pay+'旁白'+status+'</Interleaving>';
    const text=parseNarrativeReply(reply).text;
    expect(text.match(/<世界结算>/g)).toHaveLength(1);
    expect(text.match(/<state>/g)).toHaveLength(1);
    expect(text).not.toContain('草案');
    expect(text).toContain('旁白');
    expect(text).toContain('乐园币 += 12000');
    expect(text).toContain('character.B1.location = "房间"');
    expect(mergeReturnDescription(text)).toBe(text);
  });
  it('没有有效正文时中止发布',()=>{
    expect(()=>parseNarrativeReply('<planning>仅规划</planning>')).toThrow();
  });
  it('行内示例不能提前闭合规划，附言引用不能变成第二份结算',()=>{
    const quote='\x60';
    const reply='<Interleaving><planning>'+quote+'<planning>'+quote+'示例'+quote+'</planning>'+quote+
      '<世界结算><state></planning>'+card+pay+'</Interleaving><tucao>关于'+quote+'<世界结算>'+quote+'的附言</tucao>';
    const text=parseNarrativeReply(reply).text;
    expect(text.match(/<世界结算>/g)).toHaveLength(1);
    expect(text.match(/<state>/g)).toHaveLength(1);
    expect(text).toContain('的附言');
  });
  it.each([pay, pay+status, status+status, status.slice(0,-8),
    '<state>character.B1.level = 5</state>','<state>技能点 += 20</state>',
    '<state>character.B1.location = "a"\ncharacter.B1.location = "b"</state>',
    '<state>character.B1.status = "x" 乐园币 += 500</state>'])('不掩盖重复发奖、重复字段或不完整的块 %#',other=>{
      const raw=card+pay+other;
      expect(mergeReturnDescription(raw)).toBe(raw);
  });
  it('同一个字段不能写两次，日常回合不合并',()=>{
    for(const raw of [card+pay.replace('</state>','character.B1.status = "a"\n</state>')+status,pay+status]){
      expect(mergeReturnDescription(raw)).toBe(raw);
    }
  });
});
