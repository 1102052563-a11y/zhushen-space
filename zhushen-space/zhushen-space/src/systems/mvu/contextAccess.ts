import { beforeFields, locks } from './fieldView';
import { object, type Row } from './contextRows';
import { pointer, type VerifiedPatch } from './protocol';

const filtered = new Set(['背包','装备','技能','天赋','称号','在场NPC','宠物','副职业','势力','任务','主角档案']);
const own = (row: unknown, key: string) => !!row && typeof row === 'object' && Object.hasOwn(row, key);

// 整行和整表操作也要核对子项，避免用移出、清空父节点来间接删除未发送的字段。
function containsHidden(original: unknown, visible: unknown): boolean {
  if (original === visible || !original || typeof original !== 'object') return false;
  return Object.entries(original).some(([key, value]) =>
    !own(visible, key) || containsHidden(value, (visible as Row)[key]));
}

// 检查独立叙事是否值得重新预检，不授予任何字段写入权限。
function independentRecord(path: string, op: Row) {
  if (op.op === 'replace') return /^\/(?:世界\/(?:时间|地点|天气)|杂项\/轮回历|主角\/(?:外观|状态)|任务\/T_\d+\/(?:进度|完成本环|本环总结|状态))$/.test(path) ||
    /^\/NPC\/C\d+\/(?:外观|外貌详情|背景|状态|当前动机|短期目标|附加信息\/(?:位置|所属势力)|好感度|信任|尊重|私密档案(?:\/[^/]+)?)$/.test(path);
  if (op.op !== 'insert') return false;
  if (/^\/(?:经历|NPC\/C\d+\/记忆)\/-$/.test(path)) return true;
  // 新人只能随身带自己的穿戴。转移库存、转交对象或引用队列必须保留关联。
  const row = object(op.value);
  if (!/^\/NPC\/[\p{Script=Han}·]+$/u.test(path) || row.姓名 !== path.slice(5) ||
      Object.keys(row).some(k => /背包|装备|新增物品|物品栏|交易|货币|移交/.test(k))) return false;
  return row.物品 === undefined || Array.isArray(row.物品) && row.物品.every(v => {
    const item = object(v);
    return item.类型 === '防具' && item.数量 === 1 && typeof item.槽位 === 'string' &&
      item.槽位.startsWith('armor:') && !/借|交付|转交|寄存|赠送|收购|交换/.test(String(item.获得途径));
  });
}

// 索引和人物都确实在场，但明细不在发送范围。只识别整批不应写入的说明项，
// 不把 insert 变成 replace，也不拆数量、持有者、交易、移交或任何整行操作。
function hiddenDetail(path: string, op: Row, base: Row, visible: Row) {
  const match = /^\/NPC\/(C\d{1,12})\/(技能|天赋|物品)\/([^/~]+)\/(目标|消耗|冷却|效果|备注|攻防|评分)$/.exec(path);
  if (!match || op.path !== path || typeof op.value !== 'string' || !op.value.trim()) return;
  const [, id, kind, key, field] = match;
  const group = kind === '物品' ? '背包' : kind;
  const actor = object(object(base.在场NPC)[id]), sent = object(object(visible.在场NPC)[id]);
  if (actor.在场 !== true || sent.在场 !== true || actor.姓名 !== sent.姓名 ||
      !own(actor[group], key) || !own(sent[group], key)) return;
  const row = object(object(actor[group])[key]), brief = object(object(sent[group])[key]);
  const pins = locks(actor);
  if (typeof row.名称 !== 'string' || row.名称 !== brief.名称 || typeof row[field] !== 'string' ||
      own(brief, field) || pins.has(group) || pins.has([group, key, field].join('/')) ||
      row.已锁定 === true || locks(row).has(field)) return;
  if (group === '背包') {
    if (!key.startsWith('I_' + id + '_') || row._编号 !== key || row.数量 !== brief.数量 ||
        row.已锁定 !== false || !['效果', '备注', '攻防', '评分'].includes(field)) return;
  } else if (group === '技能' ? !key.startsWith('S_' + id + '_') || !['目标', '消耗', '冷却', '效果'].includes(field) : field !== '效果') return;
  if (op.op === 'insert' || op.op === 'replace' && field === '备注') return id;
}

export function npcDetailHolds(ops: unknown[], paths: string[], base: Row, data: Row) {
  const visible = beforeFields(data), groups = new Map<string, number[]>(), seen = new Set<string>();
  let loan = -1, narrative = false;
  for (const [i, raw] of ops.entries()) {
    const op = object(raw), path = paths[i];
    if (independentRecord(path, op)) {
      if (path.startsWith('/NPC/')) narrative = true;
    } else if (path === '/物品/-' && op.op === 'insert') {
      const item = object(op.value);
      if (loan >= 0 || item.数量 !== 1 || item.类型 !== '凡物' || item.品级 !== '白色' ||
          !Array.isArray(item.标签) || !item.标签.includes('借用品') ||
          typeof item.备注 !== 'string' || !/(?:借用|出借).*(?:须还|须归还|必须返还)/.test(item.备注)) return;
      loan = i;
    } else {
      const id = hiddenDetail(path, op, base, visible);
      if (!id || seen.has(path)) return;
      seen.add(path);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id)!.push(i);
    }
  }
  if (!narrative || !groups.size) return;
  const held = [...groups.values()];
  // 仅单笔须归还的临时借物与同批物品备注一并保留给原事务，不当成玩家获赠。
  if (loan >= 0) {
    if (seen.size !== 1 || !paths[held[0][0]].endsWith('/备注') ||
        paths.some(path => /^\/任务\/[^/]+\/(?:完成本环|本环总结|状态)$/.test(path))) return;
    held[0].push(loan);
    held[0].sort((a, b) => a - b);
  }
  return held;
}

/** 只检查解析器还原后的内部路径。业务规划器仍独立检查新增、归属、锁和证据。 */
export function checkContextAccess(base: Row, data: Row, op: VerifiedPatch['operations'][number]) {
  // 仅补回本轮确实入选、随后才折叠的空白或重复栏。不能从本地全量表反推可见性。
  const visible = beforeFields(data);
  if (op.op === 'insert' && op.path === '/交易事件/-') {
    const event = object(op.value);
    // 交易中的原编号也是库存写入目标。新增队列索引仍由成交规划器逐笔解析。
    for (const side of ['交出', '收到']) {
      const lines = event[side];
      if (!Array.isArray(lines)) continue;
      for (const line of lines) {
        const { 编号: id, 对方物品编号: peer } = object(line);
        // 面板刚售罄的原编号已离开库存，留给回执判重。无匹配回执的未知编号由交易规划器拒绝。
        if (typeof id === 'string' && /^I_B1_\d+$/.test(id) && (own(base.背包, id) || own(base.装备, id))) {
          const group = own(base.背包, id) ? '背包' : '装备';
          if (!own(object(visible[group])[id], '数量')) throw Error('交易物品编号或数量未列在本轮变量表中');
        }
        if (typeof peer !== 'string') continue;
        const owner = /^I_([CG]\d+)_\d+$/.exec(peer)?.[1];
        if (owner) {
          const actor = object(object(visible[owner.startsWith('C') ? '在场NPC' : '宠物'])[owner]);
          if (!own(object(actor.背包)[peer], '数量')) throw Error('交易对方物品未列在本轮变量表中');
        }
      }
    }
  }
  for (const path of op.op === 'move' ? [op.from, op.to] : [op.path]) {
    const parts = pointer(path);
    const [group, id] = parts;
    if (group === '返场NPC') {
      const target = op.op === 'insert' ? (typeof op.value === 'string' ? op.value : object(op.value).原编号) : '';
      if (typeof target !== 'string' || !target || (!own(visible._离场NPC, target) && !own(visible.在场NPC, target)))
        throw Error('返场人物未列在本轮变量表中，已保留原记录');
      continue;
    }
    if (!filtered.has(group)) continue;
    const label = group === '背包' ? '物品' : group === '在场NPC' ? 'NPC' : group;
    const reject = () => { throw Error(label + '编号或字段未列在本轮变量表中，已保留原记录'); };
    if ((group === '副职业' || group === '势力') && (!id || !Object.hasOwn(object(visible[group]), id))) reject();
    let original: unknown = base, sent: unknown = visible;
    for (const key of parts) {
      // 新增键、追加队列及同一补丁中新行的后续操作由原协议处理。
      if (!own(original, key)) { original = undefined; break; }
      if (!own(sent, key)) reject();
      original = (original as Row)[key];
      sent = (sent as Row)[key];
    }
    if (containsHidden(original, sent)) reject();
  }
}
