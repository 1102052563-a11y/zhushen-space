import { describe, expect, it } from 'vitest';
import { isLeisureTemplate, leisureCut } from './worldSelectionLeisure';

describe('休闲世界切入参考', () => {
  it('同一档案跨越求学期与婚后时只给一段互相匹配的起点', () => {
    const result = leisureCut([
      '> 本世界为休闲／恋爱向，无生存压力与战斗。',
      '切入身份：光坂高校转校生／复学生、古河面包店短期店员。',
      '切入时点：高三樱花季·朋也与渚坡道初遇前后；或戏剧部筹备期；或After Story婚后初期。',
      '初始处境：住光坂车站附近公寓或寄宿家庭；班级与朋也同层。',
      '开场白建议：你已经加入了戏剧部。',
      '切入时点：后日谈。',
    ].join('\n'));
    expect(result).toContain('高三樱花季·朋也与渚坡道初遇前后');
    expect(result).toContain('光坂高校转校生');
    expect(result).toContain('光坂车站附近公寓');
    expect(result).not.toMatch(/复学生|面包店|寄宿家庭|后日谈|婚后|戏剧部/);
  });

  it('面对求生事件仅留下能单独成立的日常身份', () => {
    const result = leisureCut([
      '切入身份：**LABO 内被困的实习生／鹿鸣高中夏彦同班的转校生／救援队编外记录员**。',
      '切入时点：**2030-09-16 06:19 爆炸后、封锁确认、AD 首次分配之前**。',
      '初始处境：走廊应急灯亮起；辐射读数缓慢上升。',
      '开场白建议：药剂不够九小时。',
    ].join('\n'));
    expect(result).toContain('鹿鸣高中夏彦同班的转校生');
    expect(result).not.toMatch(/被困|爆炸|AD|应急灯|辐射|药剂/);
  });

  it('支持分行标题和初始处境列表，不接管原作角色', () => {
    const result = leisureCut([
      '**切入身份**', '社长本人（可改名）／乐谱管理员',
      '- **切入时点**：6/21 放学后，合唱赛报名刚开始。',
      '初始处境：', '- 住宿：车站东侧短租公寓。',
      '开场白建议：你已选定领唱。',
    ].join('\r\n'));
    expect(result).toContain('6/21 放学后，合唱赛报名刚开始');
    expect(result).toContain('乐谱管理员');
    expect(result).toContain('车站东侧短租公寓');
    expect(result).not.toMatch(/社长本人|领唱/);
  });

  it('共用一个动词的时间描述保留完整事件，主角之外有普通备选身份时沿用备选', () => {
    const result = leisureCut('切入身份：默认可作原作男主；次选公会登记员、随行记录者。\n切入时点：三人即将或刚刚开始共住时；或聚会前夜。');
    expect(result).toContain('三人即将开始共住时');
    expect(result).toContain('公会登记员');
    expect(result).not.toMatch(/原作男主|聚会前夜/);
  });

  it('运营季通用档只摘出真实可区分的地点', () => {
    const raw = [
      '切入身份：代价公证人／拒付见证人。中立名分可进出窗边议事厅／帘后侧殿静谈室、茶水角与屋上。',
      '切入时点：人手交接完成、运营季启动后的入职第一周清晨。不宜从关馆告白夜直接开局。',
      '初始处境：', '- 住宿：翠冠城银叶商圈附近一居室／短租，窗对主舞台灯光；储物柜有匿名信物。',
    ].join('\n');
    expect(isLeisureTemplate(raw)).toBe(true);
    const result = leisureCut(raw);
    expect(result).toContain('翠冠城银叶商圈');
    expect(result).toContain('窗边议事厅');
    expect(result).not.toMatch(/运营季|匿名信物|关馆|入职/);
  });

  it.each([
    '> 休闲世界无氛围。契约者以日常身份融入并展开攻略/关系推进。\n初始事件：某个真名角色。',
    '切入时点：优先题名事件前夜或当日清晨；若为系列第N话，则卡在前话关系债未清算时。',
  ])('缺个性内容的套话留空，交给本世界背景处理', raw => {
    expect(isLeisureTemplate(raw)).toBe(true);
    expect(leisureCut(raw)).toBe('');
  });

  it('过滤未核实草稿并保留玩家自定义的自由文本', () => {
    expect(leisureCut('## LIMITED\n资料不足')).toBe('');
    const custom = '开学第二周的周日。\n你在小镇桥头的小摊前等刚出炉的面包。';
    expect(isLeisureTemplate(custom)).toBe(false);
    expect(leisureCut(custom)).toBe(custom);
  });
});
