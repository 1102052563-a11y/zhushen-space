import type { PromptMessage } from '../narrativeDiagnostics';
import { entries, object, type Row } from './contextRows';
import { chestRow } from './chestPaths';

// 只从已经入选的变量视图提取问到的字段，不用原始仓库补回精简或封存内容。
export function lookupNote(view: Row, input: string) {
  if (!/核对|核验|复核|清点|查看|详情|查验|余额|核销|补领|查询/.test(input)) return '';
  const lines: string[] = [];
  if (/技能|等级|节点/.test(input)) {
    const points = object(view.主角档案)._技能点;
    if (Number.isSafeInteger(points)) lines.push('实余技能点 ' + points);
    for (const [,s] of entries(view.技能)) {
      if (typeof s.名称 !== 'string' || !s.名称 || !input.includes(s.名称) || typeof s.等级 !== 'string') continue;
      const match = typeof s.效果 === 'string' ? [...s.效果.matchAll(/【Lv\.(\d+)】\s*【([^【】\n]{1,28})】/g)].at(-1) : null;
      lines.push(s.名称 + ' = ' + s.等级 + (match ? '，已掌握节点 Lv.' + match[1] + '【' + match[2] + '】' : ''));
    }
  }
  if (/箱|匣|物品|装备|库存|背包|补领|领取|交付/.test(input)) {
    const opened = typeof view._面板已结算 === 'string' && /开箱|箱子|宝箱|入库|回执/.test(input)
      ? view._面板已结算.split('\n').filter(line => /^\S+ 开箱入库 /.test(line)).slice(-2) : [];
    if (opened.length) lines.push('已完成的开箱回执（负数为已消耗的箱，正数为已入库产物）', ...opened);
    const boxes = new Map<string,string[]>();
    for (const table of ['背包', '装备']) for (const [id,row] of entries(view[table])) {
      if (typeof row.名称 !== 'string' || !row.名称) continue;
      if (chestRow(row) || !row.类型 && row.名称.includes('宝箱')) {
        const ids = boxes.get(row.名称) ?? [];
        ids.push(id);
        boxes.set(row.名称,ids);
        if (Number.isSafeInteger(row.数量) && (Number(row.数量) > 1 || input.includes(row.名称) || input.includes(id)))
          lines.push((table === '装备' ? '/装备/' : '/物品/') + id + ' ' + row.名称 + ' ×' + row.数量);
      } else if (input.includes(row.名称) || row.名称.length >= 4 && input.includes(row.名称.slice(0,4))) {
        lines.push((table === '装备' ? '装备表 ' : '在包 ') + id + ' ' + row.名称 + ' ×' + row.数量);
      }
    }
    for (const [name,ids] of boxes) {
      if (ids.length > 1) lines.push('同名箱「' + name + '」分别为 ' + ids.join('、') + '，共 ' + ids.length + ' 个独立编号，不合并、不回收。');
      else if (opened.length && opened.some(line => line.includes(name))) lines.push('同名箱仍在包内的编号 ' + ids[0]);
    }
  }
  if (!lines.length) return '';
  return '\n【本轮查验结果】以行动前实存为准，旧正文中的初领等级、单次增量或预计回收均不代表当前状态。只查看不改账。\n' +
    lines.join('\n').replace(/[<>\p{Cf}]/gu,' ').slice(0,560);
}

// 明确点名查技能或开箱回执时，把可见的面板读数随这一次查询附上，旧楼、原行动和变量输入仍用原文。
export function addLookupNote(story: PromptMessage[], data: Row, input: string) {
  const note = lookupNote(data, input);
  if (!note) return story;
  let i = story.length - 1;
  while (i > 0 && story[i].role !== 'user') i--;
  if (i < 1 || story[i - 1].role !== 'system' || !story[i - 1].content.startsWith('【MVU · 剧情边界】')) return story;
  const copy = story.slice();
  const target = note.includes(' = Lv.') || note.includes('已完成的开箱回执') ? i : i - 1;
  const current = story[target];
  copy[target] = { ...current, content: current.content + '\n' + note };
  return copy;
}
