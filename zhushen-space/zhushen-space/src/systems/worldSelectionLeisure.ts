// 只处理选卡时的参考。资料库和入场后用的原文保持不变。
const EMPTY_OUTLINE = /休闲世界无氛围。契约者以日常身份融入|你在属于这个世界的空气里站定|优先题名事件前夜或当日清晨/;
const SEASON_OUTLINE = /运营季启动后的入职第一周清晨/;

export function isLeisureTemplate(raw: string): boolean {
  return EMPTY_OUTLINE.test(raw) || SEASON_OUTLINE.test(raw);
}

// 只检查候选的开局片段，不因为作品背景里有灾难或禁忌说明就丢掉日常片段。
const PRESSURE = /被困|被俘|爆炸|封锁|设施封闭|辐射|求生|灾难|逃亡|追杀|袭击|枪击|杀人|绞杀|仪式杀|牺牲者|惨剧|处刑|死亡|生死|杀戮|自杀|跳楼|战场|限时逃|人质|绑架|监禁|感染扩大|隔离令|俘虏|拘束|出口消失|幸存者|防毒面罩|配枪|废墟外围警戒/;
const PLACEHOLDER = /某个真名角色|角色[A-Z]（真名|与.*舞台匹配的|为模板进入|quant 访客|第N话|留驻正当性|可玩家化|住在能日常遇见|[：:—]$/;

function hint(label: string, value: string) {
  return value && !PRESSURE.test(value) && !PLACEHOLDER.test(value) ? label + '：' + value : '';
}

// 运营季批次的入职时间、匿名信物和关馆事件是跨作品共用的，地点仍有区分度。
function localSetting(text: string) {
  const district = text.match(/住宿：([^，。\n]{1,50})附近一居室/)?.[1];
  const site = text.match(/中立名分可进出([^／/、，。\n]{1,36})/)?.[1];
  return hint('地点参考', [district, site].filter(Boolean).join('·'));
}

// 多条路线的时点、身份和处境通常按顺序列出。只留首组，避免把后日谈接到入学场景。
function choices(text: string) {
  return text.replace(/男生[／/]女生宿舍/g, '宿舍').replace(/（[^（）]*）/g, '')
    // “即将或刚刚开学”共用后面的动词，直接按“或”切会只剩“即将”。
    .replace(/(即将|尚未)[或／/](?:刚刚?|已经)/g, '$1')
    .split(/[；;。]/, 1)[0].split(/或(?:者|是)?|[／/](?!\d)/)
    .map(s => s.trim().replace(/「([^」]*)$/, '$1').replace(/[，、,]+$/, '').trim());
}

function ordinaryRole(text: string) {
  // 部分档案先写“原作人物本人”，后面才列当地人身份。只保留可以独立成立的普通身份。
  const [first, backup] = text.split(/[。；;](?:次选|次顺|备选)(?:身份)?[：:]?/, 2);
  const preset = /本人|本尊|冒充|直接继承|叠入|代入|扮演|最顺|默认(?:可作|以)|视点|视角|[男女]主$|主角$/;
  const [lead, example] = (backup && preset.test(first) ? backup : first)
    .replace(/^.*?①\s*/, '').replace(/^(?:契约者)?(?:最顺：|(?:宜|推荐|可)?以(?!下))/, '').split('——', 2);
  const role = /(?:身份是|融入为|包括|种之一|可选)$/.test(lead) ? example || '' : lead;
  return choices(role).flatMap(s => s.split(/、|」「/)).map(s => s.replace(/^「([^」]*)$/, '$1')).find(s =>
    s.length >= 2 && !preset.test(s) && !/^(?:学生时代|住?男生|住?女生|身份|次选)$/.test(s)
    && !PRESSURE.test(s) && !PLACEHOLDER.test(s)) || '';
}

export function leisureCut(raw: string): string {
  const source = raw.trim();
  if (!source || /^#{1,6}\s+(?:ABORT|LIMITED)\b/im.test(source) || EMPTY_OUTLINE.test(source)) return '';
  if (SEASON_OUTLINE.test(source)) return localSetting(source);

  // 兼容粗体小标题、同一行的字段和“初始处境”下的住宿列表。只读第一段开场材料。
  const intro = source.replace(/\*\*/g, '').replace(/^[ \t]*[-*][ \t]+/gm, '')
    .replace(/^【([^】\n]+)】/gm, '$1')
    .split(/^(?:开场白|可攻略|日常玩法|切入补充|氛围[／/])/m, 1)[0];
  const role = intro.match(/^(?:切入身份|切入)(?:（[^）\n]*）)?[ \t]*(?:[：:]|\r?\n)\s*(.*)/m)?.[1] || '';
  const time = intro.match(/^(?:切入时点|时点)[ \t]*(?:[：:]|\r?\n)\s*(.*)/m)?.[1] || '';
  const place = intro.match(/^(?:初始处境|住宿|初始地点)[ \t]*[：:][ \t]*(\S.*)/m)?.[1] || '';

  // 玩家自己的自由文本没有工坊结构，保持原有书写格式。
  if (!role && !time && !place) return source;
  const when = choices(time)[0].replace(/——情绪斜率最陡.*$/, '').replace(/(?:后)?的入职第一周清晨$/, '后');
  const where = choices(place)[0].replace(/^住宿：/, '');
  // 如果时点本身依赖危机，一并撤掉该时点的初始处境，避免仍让玩家在现场求生。
  return [
    hint('切入时点', when),
    hint('身份参考', ordinaryRole(role)),
    !PRESSURE.test(when) && hint('初始处境', where),
  ].filter(Boolean).join('\n');
}
