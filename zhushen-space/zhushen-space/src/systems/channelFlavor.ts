/* 公共频道的职业命名与刷新选题。 */
import { CHANNEL_DEFS, type ChannelKey } from '../store/channelStore';

export const CHANNEL_MOTIVES: Partial<Record<ChannelKey, string[]>> = {
  general: [
    '刚回乐园还没缓过劲', '竞技场里碰到的打法', '想吃的一口家乡菜', '专属房间住着不顺手',
    '带回来的召唤物', '练新能力的进度', '跟老队友闹了别扭', '上个世界没见到最后一面的人',
    '宝箱开出的意外收获', '休息日约人消遣', '冒险团里流传的小道消息', '试探下一场任务的风险',
  ],
  trade: [
    '眼看要进本，急售换药', '求购材料', '询价鉴定', '挂骗子曝光', '以物换物', '包圆试压整单价', '甩卖清仓', '代工定制',
    '拍卖预告', '问维修成本', '比同档货的词缀', '稀货炫耀', '亏本吐槽', '囤货被套', '免费白送(有条件)',
  ],
  team: [
    '开荒招募', '速刷搭子', '固定队招人', '求带萌新', '缺奶缺坦', '跨阶借人', '团队纠纷仲裁',
    '问战利品怎么分', '鸽子挂人', '找上次的队友', '临时替补', '土豪包躺', '试用期考核招募',
  ],
  battle: [
    '实时战况转播', '求支援', '集火目标通报', '战败复盘', '击杀炫耀', '遗言帖', '战术求教',
    '装备耐久告急', '悬赏敌人', '偷袭预警', '停战谈判喊话', '战场捡漏汇报',
  ],
  world: [
    '副本见闻', '风土人情', '奇遇分享', '美食测评', '土著趣事', '世界风险预警', '失踪者线索',
    '遗迹探报', '传闻求证', '风景晒图', '当地禁忌科普', '土著恋爱奇谈', '离奇死法盘点',
  ],
  intel: [
    '机制解析', '敌情通报', '攻略发布', '情报悬赏', '数据考据', '辟谣打假', '阴谋论推演',
    '血泪教训', '冷门技巧', '前人笔记解读', '乐园规则钻研', '概率玄学争论',
  ],
  // system 频道 = 乐园公告，无发帖动机池
};

export const CHANNEL_JOB_RULE = `【新面孔的 job】
新人的 author 用他进入乐园前就在用的网名。像普通中文游戏账号，长短随意，偶有真名、小名、字母或数字。取完名再想他后来获得的职业。昵称不能暗示职业，更别从本条消息里的东西现编一套名字。
job 是现代无限流网文里的职业。先想他在任务世界有什么独门手段，再压成 3～6 字、能用来称呼人的名字。末尾可用刀客、祭司、使、猎手、医师、行者、匠等，读一遍「他是个___」要通顺。不要写工序、物件、招式或四字动宾短语。低阶也能有奇招，限制能力范围即可，别用皮匠学徒、铁匠、斥候凑数。
熟人照旧。不要让全频道的人都靠今天聊的东西吃饭。`;

// Fisher-Yates 前 n 个（池子不足 n 时全取）
function pickN<T>(pool: T[], n: number): T[] {
  const arr = [...pool];
  const take = Math.min(n, arr.length);
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(Math.random() * (arr.length - i));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, take);
}

// 最多给两个频道提供选题，避免模型把备选话题当作每个频道都要交的作业。
export function buildMotiveDraw(enabledKeys: ChannelKey[], perChannel = 5): string {
  const lines: string[] = [];
  for (const key of pickN(enabledKeys.filter(key => CHANNEL_MOTIVES[key]?.length), 2)) {
    const pool = CHANNEL_MOTIVES[key];
    if (!pool || pool.length === 0) continue;
    const label = CHANNEL_DEFS.find((d) => d.key === key)?.label ?? key;
    lines.push(`- ${label}：${pickN(pool, perChannel).join('、')}`);
  }
  if (lines.length === 0) return '';
  return `【备选话题】仅供另开话题时参考，可以换成别的事，别照抄。\n${lines.join('\n')}`;
}

// genCount 是所有频道合计的条数。只在刷新公屏时分散话题，不打断点名回复、追评或战报。
export function buildFeedTopicRule(keys: ChannelKey[], count: number): string {
  const active = keys.filter(key => key !== 'system');
  if (!active.length || count < 4) return '';
  const topics = Math.min(5, Math.floor(count / 4) + 1);
  const limit = Math.ceil(count / 3);
  const suggestions = active.includes('general')
    ? buildMotiveDraw(['general'], Math.min(3, topics - 1))
    : buildMotiveDraw(active, 1);
  const switchRule = active.length > 1
    ? '切回某个频道续聊时，只看这个频道的原话。核对谁问、谁答、谁手里有东西，别把两个人写成同一昵称。回别人的话要用 replyToName 指向对方，不能自己答应帮自己。\n'
    : '';
  return `【这一屏在聊什么】
这批发言合起来至少聊 ${topics} 件互不相干的事，同一件事连同追问、插话和后续最多 ${limit} 条。换个说法、换个人打听同一件事仍算一件。只算本批新发言，系统公告不算，不给每个频道分配条数。
公屏上有很多互不认识的人。接着旧话聊的同时，让别处的人发自己的消息。几段话可以穿插，隔几条再回先前的人。有人聊得来，有人只发一条就走。别把所有话题串到同一地点或同一件东西上，不写话题标题或编号。
${switchRule}${suggestions}`;
}
