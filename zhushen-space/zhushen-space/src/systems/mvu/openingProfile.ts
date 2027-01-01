import { entries, object, type Row } from './contextRows';
import { INITIAL_TALENT_LEVEL } from '../skillLevelNorm';
import { isRealmOpening } from '../realmIdentity';
import type { VerifiedPatch } from './protocol';
import { creationBackgroundParts, talentFields } from './heroFields';
import { heroFields } from './profileReview';
import { MvuValidationError } from './validation';

// 用行动前的创角信息判断。自定义开场白没有固定标题，重 Roll 时不能读取已结算的时钟。
export function isMvuOpening(data: Row, input = '') {
  const turn = object(data.杂项)._累计回合;
  if (turn !== 0 && turn !== 1) return false;
  if (isRealmOpening(input)) return true;
  const world = object(data.世界);
  return !world.时间 && !world.名称 && String(object(data.主角档案).背景 ?? '').startsWith('【开局设定】');
}

const profileKeys = Object.keys(heroFields);
export const talentKeys = ['名称', ...Object.keys(talentFields)];
const placeholder = /^(?:未知|不详|待定|暂无|待补(?:充|全)?|未设定|未填(?:写)?|未觉醒|随机分配中|待分配|省略|略|null|undefined|[?？.…—-]+)$/i;

function missing(row: Row, keys: string[], pins: unknown) {
  return keys.filter(key => {
    if (Array.isArray(pins) && pins.includes(key)) return false;
    const value = row[key];
    if (typeof value === 'number' && ['烙印等级', '契约者编号', '竞技场排名'].includes(key)) return !Number.isFinite(value);
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || placeholder.test(text)) return true;
    if (text === '无' && !['头衔', '职业', '原职业', '竞技场排名', '属性加成', '备注'].includes(key)) return true;
    if (key === '背景') return text.startsWith('【开局设定】') && !/【补充背景】\s*\S/.test(text);
    // 创角只填写了效果时，旧格式会复制一份效果到描述栏。
    return key === '描述' && text === row.效果;
  });
}

export { missing as missingOpeningFields };

function openingBackground(previous: unknown, value: unknown) {
  if (typeof previous !== 'string' || typeof value !== 'string') return value;
  const { summary, detail, complete } = creationBackgroundParts(previous, value.trim());
  if (!summary) return value;
  if (!complete || detail.includes('【开局设定】') || detail.includes('【补充背景】')) return '';
  return detail;
}

// 同一份字段清单既用于请求，也用于检验合并后的条目。锁只认行动前快照。
function gaps(before: Row, after: Row) {
  const issues: string[] = [];
  const profile = object(before.主角档案);
  function add(section: string, keys: string[]) {
    if (keys.length) issues.push(section + '缺' + keys.join('、'));
  }
  const original = object(before.天赋), current = object(after.天赋);
  const added = Array.isArray(after.新增天赋) ? after.新增天赋.map(object) : [];
  const names = new Set<string>();
  function checkTalent(row: Row, old: Row) {
    const label = '主角天赋第' + (names.size + 1) + '项';
    const name = typeof row.名称 === 'string' ? row.名称.trim() : '';
    if (row.移除 || row.解除 || old.名称 && name !== old.名称) issues.push(label + '不能移除或改名');
    for (const key of ['品级', '等级', '属性加成']) {
      if (!missing(old, [key], undefined).length && row[key] !== old[key])
        issues.push(label + '应保留创角' + key);
    }
    if (names.has(name)) issues.push(label + '重复登记');
    names.add(name);
    add(label, missing(row, talentKeys, old._锁定));
  }
  for (const [key, old] of entries(original)) checkTalent(object(current[key]), old);
  for (const [key, row] of entries(current)) if (!Object.hasOwn(original, key)) checkTalent(row, {});
  // 原生模式允许整表写成数组，两个容器中的条目都会实际入库。
  if (Array.isArray(after.天赋)) for (const row of after.天赋) checkTalent(object(row), {});
  for (const row of added) checkTalent(row, {});
  if (!names.size) issues.push('主角缺初始天赋');
  const next = object(after.主角档案);
  const 背景 = openingBackground(profile.背景, next.背景);
  add('/主角档案 ', missing({ ...next, 背景 }, profileKeys, profile._锁定));
  add('/主角 ', missing(object(after.主角), ['外观', '状态'], profile._主角锁定));
  add('/世界 ', missing(object(after.世界), ['地点', '时间'], profile._主角锁定));
  add('/杂项 ', missing(object(after.杂项), ['轮回历'], undefined));
  return issues;
}

export function openingProfileRule(data: Row) {
  const todo = gaps(data, data);
  return [
    '【首轮强制建档】首次进入乐园，本次更新必须一次生成全部可写档案字段。创角资料原样沿用，缺项结合人设、世界观和阶位当场确定，正文没展开也要登记。不得留空、填未知、待定或推迟到下轮。锁定、只读和系统计算项除外。',
    '在所属乐园开始适应期且没有既定时间时，入园第一刻写“所属乐园名·适应期 第1日 00:00”，用实际乐园名。世界时间、轮回历和同刻经历保持一致，已过时间按实际推进，不用“未知年份”“初始时刻”代替时分。',
    '逐项 replace /主角档案/字段名，核对' + profileKeys.join('、') + '。背景只写具体来历，不要复述开局设定或添加分隔符，系统保留创角摘要。编号缺失由乐园分配，保留前导零。尚无职业、头衔、排名分别写“未转职”“无”“未上榜”，不授予额外权益。同步写全 /主角/外观、/主角/状态、/世界/地点、/世界/时间 和 /杂项/轮回历。',
    '主角必须有初始天赋。每项写全' + talentKeys.join('、') + '。保留创角已有的有效等级，未指定等级写“' + INITIAL_TALENT_LEVEL + '”，等级不能填“无”。效果写触发条件、量化收益和限制，描述单独概括，不能照抄效果。无常驻属性加成或无备注时相应字段写“无”。登记不等于发动，不扣能量，不把加成写入基础属性。',
    Object.keys(object(data.天赋)).length
      ? '创角天赋已经入库，按原名逐项 replace /天赋/原名/字段，沿用玩家设定，禁止移除、改名或重复发放。'
      : '创角未指定天赋，按主角设定当场生成一项初始天赋，insert /天赋/-，value 为包含全部九项的对象。',
    '已有物品、装备、技能按原编号写齐适用详情，不重发。未获得的资产、奖励和任务不得虚构。',
    todo.length ? '本次必填清单（按表中顺序） ' + todo.join('；') + '。' : '',
  ].join('');
}

export function validateOpeningProfile(before: Row, after: Row) {
  const issues = gaps(before, after);
  if (issues.length) throw new MvuValidationError('MVU 首轮建档不完整，' + issues.join('；') + '。请重 Roll 本楼 MVU。');
}

// 只纠正首轮明确误填的“无”。同步工作副本与预览，不改原始回复，也不放宽 NPC 或其他档案的必填校验。
export function prepareOpeningProfile(before: Row, after: Row, patch: VerifiedPatch, notes: string[]) {
  const paths = patch.operations.flatMap(op => op.op === 'move' ? [op.from, op.to] : [op.path]);
  const none = (value: unknown) => typeof value === 'string' && value.trim() === '无';
  const current = object(after.天赋);
  for (const [key, old] of entries(before.天赋)) {
    const row = object(current[key]);
    if (!none(row.等级) || row.名称 !== old.名称 || (Array.isArray(old._锁定) && old._锁定.includes('等级'))) continue;
    const base = '/天赋/' + key.replace(/~/g, '~0').replace(/\//g, '~1');
    const path = base + '/等级';
    if (paths.includes('/天赋') || paths.includes(base) || paths.filter(p => p === path).length !== 1) continue;
    const op = patch.operations.find(o => o.op === 'replace' && o.path === path);
    if (op?.op !== 'replace' || op.value !== row.等级) continue;
    const keep = !missing(old, ['等级'], undefined).length;
    op.value = row.等级 = keep ? old.等级 : INITIAL_TALENT_LEVEL;
    notes.push(keep ? '首轮天赋等级误填“无”，保留创角等级' : '首轮天赋等级误填“无”，按初始等级补为' + INITIAL_TALENT_LEVEL);
  }
  // 只处理按顺序逐条追加的新天赋，数组编辑或整表替换仍交给原校验。
  const added = after.新增天赋;
  const queue = paths.filter(p => p === '/新增天赋' || p.startsWith('/新增天赋/'));
  if (Array.isArray(added) && queue.length === added.length && queue.every(p => p === '/新增天赋/-')) {
    let index = 0;
    for (const op of patch.operations) {
      if (op.op !== 'insert' || op.path !== '/新增天赋/-') continue;
      const value = object(op.value), row = object(added[index++]);
      if (!none(value.等级) || value.等级 !== row.等级 || value.名称 !== row.名称) continue;
      value.等级 = row.等级 = INITIAL_TALENT_LEVEL;
      notes.push('首轮天赋等级误填“无”，按初始等级补为' + INITIAL_TALENT_LEVEL);
    }
  }
  validateOpeningProfile(before, after);
}
