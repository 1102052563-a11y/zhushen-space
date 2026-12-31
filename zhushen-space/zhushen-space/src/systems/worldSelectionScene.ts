import fixedEntries from '../data/fixedWorldEntries.json';
import type { WorldDetail } from './worldDetail';
import { parseWorldDoc } from './worldDetailInject';
import { selectionCut } from './worldSelectionCut';
import { leisureCut, isLeisureTemplate } from './worldSelectionLeisure';
import { upperShelves, upperTier } from './upperWorlds';

// 随选卡模块发布，离线更新无需重新下载旧的世界详情分片。
const openings: Readonly<Record<string, Readonly<Record<string, string>>>> = fixedEntries;

// 只有原档仍含已核对的错句时才替换。新资料和玩家另写的场景继续走通用分段。
const corrections = new Map<string, [string, string]>([
  ['鬼灭之刃·一', ['免死名额', '狭雾山修行初期的傍晚，山脚向导发现送炭人未归。雪正掩去山道上的足迹，尚可沿路找人或向山下求援。']],
  ['鬼灭之刃·三', ['柱合裁判已过', '那田蜘蛛山救援行动刚开始，山麓传来失联队士的求救声。支援队尚未进山，林间有丝线反光。']],
  ['哈利波特·一', ['第一次摸到魔杖', '1991 年新生采购日，对角巷奥利凡德店门前，等候试杖的新生发现两张订货单编号相同，店员正在找人核对。']],
  ['哈利波特·二', ['密室已开', '密室传闻刚在霍格沃茨传开，晚餐前的走廊被封锁。级长手里的返寝名单还缺两人，附近有一串湿脚印。']],
  ['进击的巨人·一', ['超大型再度出现前数日', '托洛斯特区遇袭前数日，训练场正清点机动装置。新兵发现待发的气罐压力异常，距下一组起飞还有一刻钟。']],
  ['火影忍者·三', ['木叶崩坏当夜或佐助夺还', '佐助离村后，夺还小队即将从木叶村门启程。值勤忍者收到两份方向相反的目击报告，追踪路线仍可调整。']],
  ['火影忍者·四', ['风影夺还或天送桥侦察', '风影夺还行动初期，砂隐村外的联合搜救队正等待向导。风沙将掩埋通往峡谷的两组新鲜足迹。']],
  ['火影忍者·五', ['天道耶鲁', '佩恩袭村初期，木叶医院外的疏散通道被落石堵住。守备队正在请求增援，仍有时间另辟转移路线。']],
  ['三体·七', ['交接仪式倒计时', '执剑交接前，地面安保组在交接设施外发现一份重复的通行记录。车队尚未抵达，仍可核验人员或调整路线。']],
  ['我欲封天·九', ['以四步之境的顶级存在身份', '终局交锋前，山海界残存的转移通道出现诅咒反应。守阵者尚未关闭通道，可从阵眼查找破绽。四步属超阶，不赋予玩家。']],
  ['ROOT DOUBLE·休闲', ['AD 首次分配之前', '事故发生前的普通上学日，鹿鸣高中放学铃刚响。走廊里有人拿着社团活动表，想找同学一起布置教室。']],
  ['人狼村之谜 (Raging Loop)·休闲', ['白天必须出席讨论投票', '止宴后的晴天，村外公路重新开放。路边休息处的旅人摊开地图，正在商量下一段旅程。']],
  ['CLANNAD·休闲', ['婚后初期', '光坂高校新学期的午休，戏剧部筹备刚开始。社团公告栏前，一叠招新传单被风吹散，新来的学生正好路过。']],
  ['海市蜃楼之馆·休闲', ['受邀 quant 访客', '受邀到馆的首日下午，临时管家助手在茶室门口核对座次，桌上多放了一套餐具。']],
]);

function usableText(value = '') {
  return /(?:^#{1,6}[ \t]+(?:ABORT|LIMITED)\s*$|<!--meta\b[^\n]*\bstatus=(?:ABORT|LIMITED)\b)/im.test(value) ? '' : value.trim();
}

// 背景中的卡片提要可能来自完全不同的篇章。仅净化选卡副本，资料库与入场后的剧情保持原样。
const competing = /锚点|卡片向优先|最早(?:可)?切入|切入(?:身份|时点|时机|时间|建议)|推荐(?:开局|切入)|开场白|开局建议|补叙：|【补\d|书页为准|主线对应时点/;
const filler = /主库战斗世界档案：忠于公开|休闲向作品档案：以可攻略角色|主角线与原作主线并行：低阶体验「井底规则」|的舞台、力量与冲突按公开简介与可核设定展开|核心舞台随题名展开/;
const survival = /生存压力|死亡倒计时|爆炸|封锁|辐射|核锁死|解药|绞杀|狼杀|投票处死|必死|强制投票|杀人|自杀|屠杀|末日求生|处刑|游戏失败|死亡游戏|生死存亡/;

function background(source: string, leisure: boolean, limit: number) {
  if (!source || filler.test(source)) return '';
  const { core } = parseWorldDoc(source);
  const pieces = core.length
    ? core.filter(c => /世界定位|舞台设定/.test(c.title) || (!leisure && c.title.includes('力量体系')))
    : [{ title: '', text: source }];
  // 不把整本年表、创作备注、建议开场白或结局当成眼下场景。
  const rows = pieces.flatMap(({ title, text }) => {
    const kept = text.replace(/\*\*/g, '').split(/(?<=[。！？])|\r?\n/).map(s => s.trim())
      .filter(s => s && !competing.test(s) && !(leisure && survival.test(s)));
    const body = kept.join(' ').slice(0, Math.floor(limit / pieces.length));
    return body ? [(title ? '【' + title + '】' : '') + body] : [];
  });
  return rows.join('\n').slice(0, limit);
}

export function selectionScene(detail: WorldDetail, tier: string, leisure: boolean, size: number) {
  const high = !leisure && upperTier(tier);
  if (high && Object.hasOwn(upperShelves[high].native, detail.name)) {
    const cut = upperShelves[high].native[detail.name];
    return { cut, fixed: true, text: '◆ ' + detail.name + '\n【固定现场】\n切入参考\n' + cut };
  }
  const raw = usableText(detail.cut);
  const plot = usableText(detail.plot);
  const correction = corrections.get(detail.name + '·' + (leisure ? '休闲' : tier));
  const otherMode = leisure ? /^[ \t]*\*\*[一二三四五六七八九]阶/m.test(raw) : /^>.*休闲(?:世界|[／/]|向)/m.test(raw);
  const scene = otherMode ? '' : correction && raw.includes(correction[0]) ? correction[1]
    : leisure ? leisureCut(raw) : selectionCut(raw, tier);
  // 保留玩家修订和有效的同阶原档。只有缺少可靠切入段时才补入预写现场。
  const key = leisure ? '休闲' : tier;
  const fixed = !scene && (leisure || /^[一二三四五六七八九]$/.test(key)) && openings[detail.name]?.[key];
  if (fixed) return { cut: fixed, fixed: true, text: '◆ ' + detail.name + '\n【固定现场】\n切入参考\n' + fixed };
  const cut = scene.slice(0, Math.floor(size * 0.45));
  const info = leisure && isLeisureTemplate(raw) && !cut ? '' : background(plot, leisure, size - cut.length);
  if (!info && !cut) return;
  return { cut, fixed: false, text: '◆ ' + detail.name + '\n' + info + (cut ? '\n切入参考\n' + cut : '') };
}
