import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { pickTargetItem, type ItemCommand } from './stateParser';
import { isHomeWorld, sameWorld } from './worldScope';

// 必须是物品自身无条件的限制，不能由「任务道具」「仅在本世界有效」推断要删除。
const ban = /^(?:本物品|该物品|本道具|该道具)?(?:禁止|不可|不得|不能|无法)(?:携带回|带回)(?:(?:轮回)?乐园|主神空间)?$/;
const exception = /除外|例外|解除|取消|限制.{0,4}失效|认证|公证|豁免|解锁|可保留|可携出|若|如果|除非|尚未|暂时|暂不|不再|能否|是否|未注明|(?<![不未])(?:可|能|允许)以?(?:携带回|带回)/;
const uncertain = /(?:不予|不再|取消|撤销|暂缓|未|待|准备|预计|预告|计划|可能|尚未实际|即将).{0,6}回收|回收.{0,8}(?:未执行|未生效|取消|撤销|预告|待定|计划|失败)/;

function restriction(item: InventoryItem) {
  const text = [item.effect, item.notes, item.intro, ...(Array.isArray(item.tags) ? item.tags : [])]
    .filter(s => typeof s === 'string').join('\n');
  if (exception.test(text)) return;
  return text.split(/[，,。；;：:、！!（()）【】|\n]+/).map(s => s.trim()).find(s => ban.test(s));
}

function candidates(requireBan = true) {
  const world = useMisc.getState().worldName;
  const visit = useWorldRecord.getState().getActive();
  if (isHomeWorld(world) || visit?.status !== 'active' || !sameWorld(visit.name, world) ||
      !visit.entryTimestamp || !Number.isFinite(visit.entryTimestamp)) return [];
  const bag = useItems.getState().items;
  const now = Date.now();
  const entered = visit.entryTimestamp;
  return bag.flatMap(item => {
    if (typeof item.id !== 'string' || !/^I_B1_\d+$/.test(item.id) || item.locked || item.equipped !== false || item.equipSlot || item.archived ||
        !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || !Number.isFinite(item.addedAt) ||
        item.addedAt < entered || item.addedAt > now || typeof item.name !== 'string' ||
        !/^[^<>{}\r\n，,；;×*]{1,96}$/.test(item.name) || item.name !== item.name.trim()) return [];
    const basis = restriction(item);
    if ((requireBan && !basis) || bag.filter(other => other.id === item.id || other.name === item.name).length !== 1) return [];
    return [{ item, basis }];
  });
}

// 地方证件常在清单和背包里使用不同的长短名称。只认专门回收段、已执行的回收、
// 本趟新入包且唯一的精确证号。普通别名、模糊匹配、预告、带豁免或重复证号均不补扣。
function recoveredDocuments(panel: string) {
  const text = panel.split('【禁带物品回收清单】')[1]?.split(/(?:^|\n)\s*【/)[0];
  if (!text) return [];
  return text.split(/\r?\n/).flatMap(line => {
    const hit = /^\s*[-*·•]?\s*([^，,。；;（）()×]{2,50})[（(]([\p{Script=Han}A-Z]{2,12}-\d{2,10})[)）]\s*×\s*1\s*[:：](.+)$/u.exec(line);
    if (!hit || !/已(?:于|在|由)?.{0,60}(?:剥离|强制|自动)回收/.test(hit[3]) ||
        !/(?:身份|凭[证牌]|牌照|证件)/.test(hit[3]) || /未回收|保留|豁免|他人|队友|随从|可带回|撤销|暂缓/.test(line)) return [];
    const number = hit[2];
    const matches = useItems.getState().items.filter(item => [item.name, item.effect, item.intro, item.notes]
      .some(value => typeof value === 'string' && new RegExp('(?<![A-Za-z0-9-])' + number + '(?![A-Za-z0-9-])').test(value)));
    const unique = matches.length === 1 && matches[0];
    const confirmed = unique && unique.quantity === 1 && candidates(false).some(c => c.item === unique) &&
      /身份|凭[证牌]|牌照|证件/.test([unique.name, unique.effect, unique.tags].join(' ')) &&
      !/豁免|准许携带|可带回|可保留|已公证|可携出|永久有效|借用/.test([unique.notes, unique.effect, unique.intro, unique.tags].join(' '));
    return [{ number, item: confirmed && unique || undefined }];
  });
}

export function settlementReturnPrompt() {
  const list = candidates().map(({ item, basis }) => ({ 编号:item.id, 原名:item.name, 数量:item.quantity, 禁带依据:basis }));
  if (!list.length) return '主角背包没有可确认的禁带物品，回收物品填“无”。';
  return '主角本次入场后获得的禁带物品（只读）' + JSON.stringify(list) +
    '\n仅将本次离场确实收回的物品逐件写入最终清算，每行写“回收物品：原名×数量，禁止带回乐园”。' +
    '照抄原名，数量不能超过库存。未回收填“无”。不列其他人的物品、回收预告或有豁免的物品。前端按编号核对扣除，不另写物品扣除指令。';
}

// 普通指令会按别名或近似名称定位。同一目标已有任何操作时，保留原指令，绝不再补扣。
function touches(item: InventoryItem, cmd: ItemCommand) {
  if (cmd.type === 'transferCurrency' || cmd.type === 'transferSpiritStones') return false;
  const d = cmd.data ?? {};
  const row = d.item ?? d;
  const id = String(d.itemId ?? row.id ?? row['0'] ?? '');
  const name = String(row.name ?? row['1'] ?? d.itemName ?? '');
  return (!id && !name) || id === item.id || name === item.name ||
    pickTargetItem([item], id, name)?.id === item.id;
}

/** 仅在完整、已确认的世界结算卡发布事务中调用。补入结构化指令，保留原文。 */
export function settlementReturns(text: string) {
  const panel = /<世界结算>([\s\S]*?)<\/世界结算>/.exec(text)?.[1] ?? '';
  const lines = panel.split(/\r?\n/).map(s => s.replace(/\*\*/g, '').trim().replace(/^[-*•]\s*/, ''));
  const rows = lines.filter(line => /^(?:已)?回收物品\s*[:：]/.test(line));
  const none = /[:：]\s*无[。.]?$/;
  const documents = recoveredDocuments(panel);
  if (!documents.length && (!rows.length || rows.every(s => none.test(s)))) return;
  const conflict = rows.some(s => none.test(s)) || uncertain.test(panel);
  const bag = candidates();
  const checks: { item: InventoryItem; quantity: number; supplied: boolean }[] = [];
  const review = new Set<string>();
  for (const { number, item } of documents) {
    if (!item || conflict || panel.split(number).length !== 2 || rows.some(r => r.includes(item.name))) {
      review.add(number);
    } else checks.push({ item, quantity: 1, supplied: false });
  }
  for (const row of rows) {
    const match = /^(?:已)?回收物品\s*[:：]\s*([^×，,；;]+?)\s*×\s*([1-9]\d*)\s*[,，]\s*((?:禁止|不得|不能|不可|无法)(?:携带回|带回)(?:轮回)?乐园)[。.]?$/.exec(row);
    const name = match?.[1];
    const quantity = Number(match?.[2]);
    const item = bag.find(x => x.item.name === name)?.item;
    if (conflict || !item || !Number.isSafeInteger(quantity) || quantity > item.quantity ||
        lines.filter(line => line.includes(item.name)).length !== 1) {
      review.add(name ?? row.slice(0, 48));
      continue;
    }
    checks.push({ item, quantity, supplied: false });
  }
  return {
    supplement(commands: ItemCommand[]): ItemCommand[] {
      const extra: ItemCommand[] = [];
      for (const check of checks) {
        const { item, quantity } = check;
        if (commands.some(cmd => touches(item, cmd))) { check.supplied = true; continue; }
        const data = { owner: 'B1', itemId: item.id, quantity, reason: '世界结算回收禁带物品' };
        extra.push({ type: 'consumeItem', data, raw: 'consumeItem(' + JSON.stringify(data) + ')' });
      }
      return [...commands, ...extra];
    },
    notice() {
      const done: string[] = [];
      for (const { item, quantity, supplied } of checks) {
        const left = useItems.getState().items.find(x => x.id === item.id)?.quantity ?? 0;
        if (left !== item.quantity - quantity) review.add(item.name);
        else if (!supplied) done.push(item.name + '×' + quantity);
      }
      return [done.length && '已按世界结算卡回收' + done.join('、'),
        review.size && '未自动补扣「' + [...review].join('、') + '」，请核对背包'].filter(Boolean).join('。');
    },
  };
}
