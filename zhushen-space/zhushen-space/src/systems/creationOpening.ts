import { displayAge, type CreationData } from './characterCreation';
import { formatCreationTalent } from './creationTalent';
import { realmIdentity } from './realmIdentity';

/* 角色创建·开场白：用创建数据填充模板（设置里有自定义则用自定义） */
export function buildOpening(d: CreationData, customOpening?: string, mvu = false): string {
  const custom = customOpening?.trim();
  const realm = realmIdentity(d.paradise);
  const attrStr = `力${d.attrs.str} 敏${d.attrs.agi} 体${d.attrs.con} 智${d.attrs.int} 魅${d.attrs.cha} 幸${d.attrs.luck}`;
  const talentFull = formatCreationTalent(d);   // 天赋·正文固定格式整行（含评级/类型/等级/来源/效果/属性加成/简描）
  if (custom) {
    const A = d.attrs;
    // 占位符 → 值：英文名与中文别名都认，含单个六维(中英)、外观、契约者编号；未知占位符原样保留(便于发现拼错)。
    const vars: Record<string, string> = {
      name: d.name, 主角名: d.name, 名字: d.name, 姓名: d.name,
      age: d.age || '未知', 年龄: d.age || '未知',
      gender: d.gender || '未知', 性别: d.gender || '未知',
      race: d.race || '人类', 种族: d.race || '人类',
      raceDetail: d.raceDetail || '', 种族详情: d.raceDetail || '',
      personality: d.personality || '—', 性格: d.personality || '—',
      personalityDetail: d.personalityDetail || '', 性格描述: d.personalityDetail || '', 性格详情: d.personalityDetail || '',
      prevProfession: d.prevProfession || '普通人', 入园前职业: d.prevProfession || '普通人', 职业: d.prevProfession || '普通人',
      paradise: d.paradise, 乐园: d.paradise, 所属乐园: d.paradise,
      乐园大厅: realm.hall, 乐园居所: realm.room, 乐园商店: realm.shop, 乐园播报: realm.notice,
      difficulty: d.difficulty, 难度: d.difficulty,
      appearance: d.appearance?.trim() || '（待你在后续描写中确立）', 外观: d.appearance?.trim() || '（待你在后续描写中确立）',
      talentName: d.talentName || '（无）', 天赋名: d.talentName || '（无）', 天赋: d.talentName || '（无）',
      talentEffect: d.talentEffect || '', 天赋效果: d.talentEffect || '',
      talentDesc: d.talentDesc || '', 天赋描述: d.talentDesc || '', 天赋简描: d.talentDesc || '',
      talentRarity: d.talentRarity || '', 天赋评级: d.talentRarity || '', 天赋品级: d.talentRarity || '',
      talentCategory: d.talentCategory || '', 天赋类型: d.talentCategory || '', 天赋类别: d.talentCategory || '',
      talentLevel: d.talentLevel || '', 天赋等级: d.talentLevel || '',
      talentSource: d.talentSource || '', 天赋来源: d.talentSource || '',
      talentAttrBonus: d.talentAttrBonus || '', 天赋属性加成: d.talentAttrBonus || '',
      talentFull: talentFull || '（无）', 天赋全文: talentFull || '（无）', 天赋固定格式: talentFull || '（无）',
      contractId: d.contractId || '随机分配中', 契约者ID: d.contractId || '随机分配中', 契约者编号: d.contractId || '随机分配中', 编号: d.contractId || '随机分配中',
      attrs: attrStr, 六维: attrStr, 属性: attrStr,
      str: String(A.str), 力: String(A.str),
      agi: String(A.agi), 敏: String(A.agi),
      con: String(A.con), 体: String(A.con),
      int: String(A.int), 智: String(A.int),
      cha: String(A.cha), 魅: String(A.cha),
      luck: String(A.luck), 幸: String(A.luck),
    };
    return custom.replace(/\$\{([^}]+)\}/g, (m, key, offset) => {
      const k = String(key).trim();
      if ((k === '年龄' || k === 'age') && /^\s*岁/.test(custom.slice(offset + m.length))) return vars[k].replace(/\s*岁$/, '');
      return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m;
    });
  }
  const park = d.paradise;
  const user = d.name;
  const talent = d.talentName || '（未觉醒）';
  const assignTalent = mvu && !talentFull;
  const talentFmt = talentFull || (assignTalent ? '由乐园根据你的来历、性格和六维属性，在本次入园时分配一项' : '（未觉醒）');
  const talentDesc = [d.talentEffect, d.talentDesc].filter(Boolean).join('；');
  // 未命名时也保留玩家单独填写的品级、效果等约束。
  const talentTerms = assignTalent ? [
    d.talentRarity && '品级：' + d.talentRarity, d.talentCategory && '类型：' + d.talentCategory,
    d.talentLevel && '等级：' + d.talentLevel, d.talentSource && '来源：' + d.talentSource,
    d.talentAttrBonus && '属性加成：' + d.talentAttrBonus, talentDesc,
  ].filter(Boolean).join('；') : talentDesc || (mvu ? '' : '（尚无明确说明，等待在试炼中显现）');
  const talentIntro = assignTalent ? '乐园将按以下设定分配你的初始天赋' : `作为「${talent}」天赋的持有者，你被允许携带如下倾向与缺陷`;
  const talentRecord = assignTalent ? '获得初始天赋' : `以「${talent}」之天赋记录`;
  const talentNotice = mvu
    ? `> 初始天赋：${assignTalent ? '乐园已为你分配一项初始天赋' : `「${talent}」已登记`}。\n> 印记当场展示完整天赋档案，逐项列明名称、品级、类型、等级、来源、效果、属性加成、描述和备注。查看档案不会发动天赋。`
    : `> 初始天赋：${talent} 已记录完毕。`;
  const pastLife = `${displayAge(d.age)} · ${d.prevProfession || '普通人'}${d.personality ? `（${d.personality}）` : ''}`;
  const persona = d.personalityDetail?.trim() || d.personality?.trim() || '';   // 性格：优先用详细描述，回退到简短特质
  const contractNo = d.contractId || (mvu ? '入园时由乐园分配' : '随机分配中');
  const contractNotice = d.contractId ? `契约者编号：${d.contractId} 已写入。`
    : mvu ? '印记显示乐园刚刚分配的契约者编号。' : '随机分配契约者编号中。';
  const appearance = d.appearance?.trim() || (mvu ? '（入园时由印记记录）' : '（待你在后续描写中确立）');
  return [
    `# ${park}·开局`,
    `你在彻底的黑暗中苏醒。没有呼吸，没有心跳，连身体的轮廓都仿佛被剥离，只剩下意识在冰冷虚空中漂浮。`,
    `下一瞬，一行行淡金色的文字在你面前浮现——它们不是光，而是直接烙进灵魂的讯息。`,
    `> 【${park}】正在校验灵魂。\n> 标识：${user}\n> 生理状态：死亡 / 临界。\n> 适配判定：通过。\n> 所属乐园：${park}\n> 难度评级：${d.difficulty}\n> 主角背景：${pastLife}${persona ? `\n> 性格：${persona}` : ''}\n> 性别：${d.gender || '未知'}\n> 种族：${d.race || '人类'}${d.raceDetail ? `（${d.raceDetail}）` : ''}\n> 外观：${appearance}\n> 六维属性：${attrStr}\n> 初始天赋：${talentFmt}\n> 契约者编号：${contractNo}`,
    `某种冷漠却并不敌意的目光，从上而下打量着你。那不是人类的视角，更像是在审阅一份可回收资源。`,
    `它向你伸出了一只手——不是肉体的手，而是一份连注释都冷冰冰的契约。`,
    `只要应答，你将被记录为「${park}·一阶预备契约者」，${talentRecord}，投放诸多世界。`,
    `契约上列出了本园常见的委托方向——${realm.specialty}。正式任务下达时，将一并公示报酬、时限与失败条款。`,
    ...(talentTerms ? [`${talentIntro}：\n${talentTerms}`] : []),
    `没有人向你解释更多规则，因为在这里，"不清楚"本身也是一种测试。`,
    `黑暗深处，有某种东西在注视你。你伸出手。指尖碰到那枚悬浮的乐园印记。`,
    `——刺痛、自我剥离、数据化、编号写入。`,
    realm.arrival,
    `> 【${realm.notice}】${park}·${realm.hall}。欢迎加入，契约者。\n${talentNotice}\n> ${contractNotice}\n> 居所已分配至${realm.room}。补给可前往${realm.shop}。\n> 请查看您的天赋与技能情况。`,
    `从这一刻起，你的每一次"活着"，都将写在乐园的结算列表里。你将有三小时的时间适应环境，乐园将不会为你安排任务。`,
  ].join('\n\n');
}
