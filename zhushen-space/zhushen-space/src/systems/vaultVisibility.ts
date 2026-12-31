import { useItems, type InventoryItem } from '../store/itemStore';
import { panelSummary } from './panelHistory';
import { object } from './mvu/contextRows';

const carried = (name: string) => useItems.getState().items.some(it => it.quantity > 0 && it.name === name);

// 设施的本地防重仍需完整名单。只从发往模型的已发放清单剔除仅在箱内的名字。
export function visibleFacilityGrants(names: string[]) {
  const { personalVault } = useItems.getState();
  return names.filter(name => !personalVault.some(it => it.name === name) || carried(name));
}

// 仅判断容器外观和简介中的现有装物清单。容量、用途、材料、技能和同名随身物不是过期记录。
const container = /(?:袋|包|囊|箱|盒|匣|筐|篓|壶|瓶|筒|罐|桶|包裹|容器)子?(?:$|[（(【])/;
const contents = /(?:内装|内含|内附|内藏|装有|装着|放着|塞着|翻出|露出|(?:袋|包|箱|盒|匣|囊)(?:中|内|里|口)(?:可见|有))(?:有|着|了)?/;
const quantity = /^(?:[xX×]?[零〇一二三四五六七八九十百千万两半几\d]+(?:大|小)?[条包袋卷块枚颗粒把支瓶只张片罐份截件根束双组本盒套捆个斤克]?)?$/;
export function hasVaultContents(it: InventoryItem, text?: string) {
  const { personalVault } = useItems.getState();
  if (!personalVault.length || typeof text !== 'string' || !text ||
      !(container.test(it.name) || container.test(it.subType ?? ''))) return false;
  for (const line of text.split(/[。；;！？\n]/)) {
    const marker = contents.exec(line);
    if (!marker || /(?:可|能|允许|用来|用于|最多|能够|可以|未|曾|并未|没有)$/.test(line.slice(0, marker.index))) continue;
    const list = line.slice(marker.index + marker[0].length).replace(/[\s「」【】“”]/g, '');
    for (const row of personalVault) {
      if (!row.name || !line.includes(row.name) || carried(row.name)) continue;
      const name = row.name.replace(/[\s「」【】“”]/g, '');
      if (!name) continue;
      // 先找完整名称，再核对两侧的数量和清单分隔符，避免拆开名称中的“和”“与”。
      for (let i = list.indexOf(name); i >= 0; i = list.indexOf(name, i + name.length)) {
        const left = list.slice(0, i).split(/[、，,：:和与及]/).at(-1) ?? '';
        const right = list.slice(i + name.length).split(/[、，,：:和与及]/, 1)[0];
        if (quantity.test(left) && quantity.test(right)) return true;
      }
    }
  }
  return false;
}

// 自由文本通报没有物品引用。只过滤待发送的副本，保留本地账本和防重复发放的依据。
function mentionsVault(text: string) {
  return useItems.getState().personalVault.some(it =>
    (it.name && text.includes(it.name) && !carried(it.name)) || (it.id && text.includes(it.id)));
}

export function visibleVaultNotices(lines: string[]) {
  return lines.filter(line => !mentionsVault(line));
}

export function visiblePanelSummary() {
  const {personalVault, panelEvents} = useItems.getState();
  if (!personalVault.length) return panelSummary(panelEvents);
  const ids = new Set(personalVault.map(it=>it.id));
  return panelSummary(panelEvents.map(e=>({...e,items:e.items.filter(i=>!ids.has(i.id)),
    // 技能、天赋的回执只描述人物成长。同名物品封存不影响这些独立的操作。
    facts:e.facts?.filter(f=>f.target?.kind==='技能'||f.target?.kind==='天赋'||!mentionsVault(f.text))}))
    .filter(e=>e.items.length||e.coins.length||e.facts?.length));
}

// 战利品允许与库存同名。没有新的获取依据时，不因模型发现背包空缺补回储藏箱原件。
export function checkVaultGains(after:Record<string,unknown>,story:string) {
  const sealed=useItems.getState().personalVault;
  if (!sealed.length) return;
  for(const key of ['新增物品','新增装备']) for(const row of Array.isArray(after[key]) ? after[key] as unknown[] : []){
    const name=String(object(row).名称||'');
    if(name && sealed.some(it=>it.name===name) && !story.split(/[。！？\n]/).some(s=>s.includes(name) &&
      /获得|收获|买|购入|拾取|捡起|爆出|掉落|奖励|交给|递给|拿到|制作|制造|缴获|赠予|取到|入手|发放/.test(s)))
      throw Error('同名物品已封存，缺少本轮新获得的依据。');
  }
}
