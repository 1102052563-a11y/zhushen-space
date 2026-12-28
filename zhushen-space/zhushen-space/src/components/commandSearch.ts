import type { CmdItem } from './CommandPalette';

// 拼音/首字母/英文别名（按需补；不影响中文名子串匹配）
const ALIAS: Record<string, string> = {
  '选择世界': '选世界 世界卡 选副本 进世界 下一世界 xuanze shijie xzsj world enter',
  '钱包流水': '货币 乐园币 灵魂钱币 收支 明细 余额 qianbao liushui qb wallet ledger',
  '变量模式': '演化调度 变量设置 切换变量 原生 宽松 bianliang blms mvu variable',
  '装备': 'zhuangbei zb equip', '储存空间': 'beibao bb 背包 bag backpack chucunkongjian inventory',
  'NPC': 'npc renwu jiaose', '技能': 'jineng jn skill', '副职业': 'fuzhiye fzy job profession',
  '技能树': 'jinengshu jns skilltree tree', '称号': 'chenghao ch title', '成就': 'chengjiu cj achievement',
  '势力': 'shili sl faction', '领地': 'lingdi ld territory base', '冒险团': 'maoxiantuan mxt team',
  '队伍': 'duiwu dw party', '万族': 'wanzu wz cosmos race', '世界百科': 'shijiebaike sjbk codex wiki',
  '战斗': 'zhandou zd combat fight', '乐园设施': 'leyuansheshi lyss facility shop',
  '回合洞察': 'huihedongcha hhdc insight', '任务': 'renwu rw quest task',
  '参谋': 'canmou cm advisor 顾问 商量 提案 出主意 设计任务 埋伏笔 世界历',
  // P4·⌘K 深动作（不在右侧导航、只从命令面板直达的二级功能）
  '装备强化': 'zhuangbeiqianghua qh enhance forge 强化 强化所',
  '技能升级': 'jinengshengji jnsj upgrade skillup 升级 熔炉 融合',
  '竞技场': 'jingjichang jjc arena 排位',
  '欢愉宫': 'huanyugong hyg joy',
  '系统商店': 'xitongshangdian xtsd shop store 商店 主神商店 买 卖',
  '结算任务': 'jiesuanrenwu jsrw settle 结算 世界结算',
  '重算变量': 'chongsuanbianliang csbl revar reroll 重roll 重新计算',
  '频道': 'pindao pd channel', '私信': 'sixin sx dm message', '好友': 'haoyou hy friend',
  '联机': 'lianji lj multiplayer online coop', '聊天室': 'liaotianshi lts chat chatroom', '交易行': 'jiaoyihang jyh trade market',
  '剧情记忆': 'juqingjiyi jqjy jiyi jy memory summary 记忆设置 大总结 索引 剧情档案', '创意工坊': 'chuangyigongfang cygf workshop', '存档': 'cundang cd save archive load',
  '记忆小项': 'jiyixiaoxiang jyxx 小总结 记忆条目 事实 笔记 已归档 待总结',
  '伏笔设置': 'fubi fb 剧情伏笔 线索 催收 回收 约定',
  'NPC日记': 'npc riji rj npc diary 人物日记 伙伴日记',
  '群聊': 'qunliao ql group 建群 群组 群消息',
  '游玩时长': 'youwanshichang ywsc playtime shichang paihang leaderboard rank hours',
  '设置': 'shezhi sz setting config',
  // 两本原著百科同一个入口，故 轮回/神秘复苏 两个书名都要能搜到
  '原著WIKI': 'yuanzhu yz wiki baike novel 轮回乐园 lunhuileyuan lhly 神秘复苏 shenmifusu smfs',
};

// 完整名称先于别名。同一匹配级别保留原始顺序，方向键和回车使用同一组结果。
export function searchCommands(items: CmdItem[], text: string): CmdItem[] {
  const query = text.replace(/\s+/g, '').toLowerCase();
  if (!query) return items;
  const groups: CmdItem[][] = [[], [], [], [], []];
  for (const item of items) {
    const label = item.label.replace(/\s+/g, '').toLowerCase();
    const alias = ALIAS[item.label] || '';
    if (label === query) groups[0].push(item);
    else if (label.startsWith(query)) groups[1].push(item);
    else if (alias.split(' ').includes(query)) groups[2].push(item);
    else if (label.includes(query)) groups[3].push(item);
    else if (alias.includes(query)) groups[4].push(item);
  }
  return groups.flat();
}
