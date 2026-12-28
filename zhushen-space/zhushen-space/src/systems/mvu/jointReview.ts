import { object, type Row } from './contextRows';
import { beforeFields } from './fieldView';
import { heroReviewGaps } from './profileReview';

// 预设开场白的乐园名可变。自定义开场白没有标题，使用创角摘要和行动前时钟辨认。
export function jointOpening(data: Row, input: string) {
  const turn = object(data.杂项)._累计回合;
  if (turn !== 0 && turn !== 1) return false;
  if (/^#\s*[^\r\n]{1,40}[·・]开局(?:\s|$)/u.test(input.trimStart())) return true;
  const world = object(data.世界);
  return !world.时间 && !world.名称 && String(object(data.主角档案).背景 ?? '').startsWith('【开局设定】');
}

// 联合请求发出时还没有正文。把核对任务放在最终输出指令旁，只带可写字段名，
// 不在玩家消息中重复档案原文、隐藏字段或整份变量表，也不在本地由剧情推算操作。
export function jointReview(view?: Row) {
  const data = beforeFields(view ?? {});
  const { missing, actor, summary } = heroReviewGaps(data);
  const gaps = [...missing, ...actor];
  if (summary) gaps.push('背景（仅有创角摘要）');
  return [
    '正文写完后，在同一回复内按独立结算的标准逐段核对本轮成文、系统提示和行动前变量表。玩家行动是意图，以实际结果为准。按以下各组核对首次确认的事实和变化，逐条写全对应操作，不另列检查表。',
    '时间与地点：时间推进写 /世界/时间，身处乐园时同步 /杂项/轮回历，位置写 /世界/地点，/世界/名称 只读。',
    '主角：对照创角资料与正文补齐已确认的档案空栏，已有键用 replace。' +
      (gaps.length ? '本轮待核对：' + gaps.join('、') + '。' : '') +
      '重大个人转折用 insert /经历/- 写时间、地点、描述，每轮至多一条。',
    '限时效果：核对时间结算块和正文中的生效、续期、解除。新生效且尚未记录的适应期、保护期或增减益用 insert /限时状态/-，填名称、时长、效果及已知详情。按本轮结束时的剩余时长入账，已有倒计时由系统递减，勿重复插入或重置。',
    '人物与世界：首次实际在场的具名新人逐人 insert /NPC/中文姓名，按模板填全已知资料和子表。核对既有人物的返场离场、关系、记忆与宠物。核对 /杂项/契约者动向，人数须确知总数才改。确认的新真相按规则写 /杂项/真相/-。',
    '资源与任务：逐笔核对生命、法力、能量、货币、物品、装备、技能、天赋、任务进度与奖惩、世界之源及本轮触发的其他变量组。新增条目按模板写全子项与量化效果。',
    '输出前对照每项结果查漏。交易和转交按整笔记一次，不再重复改余额或库存。禁止重复结算已入库或面板已结算内容，不写猜测、预告、未选行动、未变化或锁定项。未知留空，不凑条数。',
  ].join('\n');
}
