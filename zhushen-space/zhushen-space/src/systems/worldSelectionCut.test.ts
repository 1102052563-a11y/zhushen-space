import { describe, expect, it } from 'vitest';
import { selectionCut } from './worldSelectionCut';

describe('任务世界的当阶切入参考', () => {
  it('只保留同一个现场。开场白、人物和奖励不能把后续剧情带回当前', () => {
    const cut = [
      '> 三阶小队，四阶城战',
      '**三阶（旧港）**',
      '切入身份/时点：码头巡夜人，天亮前。',
      '初始事件：栈桥有人呼救，仍可救人或求援。',
      '开场白建议：三年后，全城已沉没。',
      '关键NPC立场：市长离任。',
      '任务方向/奖励：纪念章。',
      '**四阶（城战）**',
      '炮兵正在集结。',
    ];
    expect(selectionCut(cut.join('\r\n'), '三')).toBe(cut.slice(1, 4).join('\n'));
    expect(selectionCut(cut.join('\n'), '五')).toBe('');
  });

  it('空标题下插入了低阶段落时，原身份和事件仍归原阶，不向低阶泄露', () => {
    const raw = [
      '**四阶（舰队撤离）**',
      '**一阶（码头）**',
      '切入身份/时点：短工。初始事件：涨潮。',
      '**二阶（近岸）**',
      '切入身份/时点：水手。初始事件：绞盘失灵。',
      '开场白建议：前方有火。',
      '切入身份/时点：指挥官。初始事件：舰队收到撤离令。',
      '**五阶（终局）**',
      '战事结束。',
    ].join('\n');
    expect(selectionCut(raw, '二')).toContain('绞盘失灵');
    expect(selectionCut(raw, '二')).not.toContain('舰队');
    expect(selectionCut(raw, '四')).toContain('指挥官');
    expect(selectionCut(raw, '四')).not.toMatch(/短工|水手|战事结束/);
    expect(selectionCut(raw, '三')).toBe('');
  });

  it('同阶短提要和多份详文只取一份有效现场，不拼接补场和支线', () => {
    const detail = '**三阶详** 身份：巡逻队员。事件：桥面塌陷。NPC：城主。';
    const raw = ['**三阶** 桥面巡查。', detail, detail, '**三阶补场** 隔天庆典。'].join('\n');
    const text = selectionCut(raw, '三');
    expect(text.match(/桥面塌陷/g)).toHaveLength(1);
    expect(text).not.toMatch(/巡查|城主|庆典/);
    expect(selectionCut('**一阶**\n**二阶**\n城门集合', '一')).toBe('');
    expect(selectionCut('**三阶**\n切入身份/时点：\n初始事件：\n开场白建议：未填', '三')).toBe('');
  });

  it('接收共用阶位范围，保留自由文本。自定义点名未定阶时只取最早的可用一段', () => {
    const raw = '**四至五阶(夜战)**\n城防失守\n【二阶】\n码头报到';
    expect(selectionCut(raw, '4阶')).toContain('城防失守');
    expect(selectionCut(raw, '五')).toContain('城防失守');
    expect(selectionCut(raw, '三')).toBe('');
    expect(selectionCut(raw, '')).toBe('【二阶】\n码头报到');
    expect(selectionCut('### 二阶\n晨雾未散。\n### 三阶\n夜深。', '二')).toContain('晨雾未散');
    const custom = '渡口封航，回城的路被堵住。\n留在船上或去问船夫。';
    expect(selectionCut(custom, '六')).toBe(custom);
  });

  it.each([
    '锚定主线对应时点', '具名冲突抉择', '开局第一幕发生具体冲突', '锚定「」',
    '正文／书页为准', '锚定该世界主线中与本阶破坏力匹配的具体时点', '真名被呼喊',
  ])('未填模板“%s”不能靠后附的通用支线伪装成有效切入点', marker => {
    const raw = '**一阶（阶段1）**\n初始事件：' + marker + '。\n**一阶·支线事件池1**\n可刷事件：假货拍卖。';
    expect(selectionCut(raw, '一')).toBe('');
    expect(selectionCut(raw + '\n**一阶详**\n初始事件：守门人失踪。', '一')).toContain('守门人失踪');
  });

  it('列举多条初始事件时只取首个场景，同时保留同一现场的可选行动', () => {
    const raw = [
      '**二阶（城外或王宫）**', '切入身份／时点：斥候或传令兵，锚定城门失守前夜或宫廷政变后。',
      '初始事件（城门）：守军发现地道，必须选择封门，或进洞侦察。',
      '初始事件（王宫）：国王被俘。',
    ].join('\n');
    const text = selectionCut(raw, '二');
    expect(text).toContain('斥候或传令兵，锚定城门失守前夜');
    expect(text).toContain('封门，或进洞侦察');
    expect(text).not.toMatch(/王宫|宫廷|国王/);
    expect(selectionCut('**二阶**\n初始事件（二选一）：①船上失火；②城外伏击。', '二')).not.toMatch(/二选一|城外/);
  });
});
