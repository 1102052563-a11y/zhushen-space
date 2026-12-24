import { describe, it, expect } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc, defaultNpcRecord, type NpcOwnedItem } from '../store/npcStore';
import { applyItemCommands } from './stateParser';
import { releaseRetiredSlots, SLOT_DEFS, normalizeEquipSlot, resolveEquipSlot, pickEquipSlot } from './equipSlots';

function gear(id:string,slot:string,category:InventoryItem['category']='武器'):InventoryItem {
  return {id,name:'测试'+id,quantity:1,category,equipped:true,equipSlot:slot,gradeDesc:'传说级',effect:'+1',tags:[],addedAt:1};
}
describe('主角和同伴的装备布局',()=>{
  it('只保留主武器、三个副手、九件防具、六个饰品位、一个载具位',()=>{
    expect(SLOT_DEFS.length).toBe(20);
    const keys=SLOT_DEFS.map(s=>s.key);
    expect(keys.filter(k=>k.startsWith('weapon:'))).toEqual(['weapon:main','weapon:off1','weapon:off2','weapon:off3']);
    expect(keys.filter(k=>k.startsWith('accessory:'))).toEqual(Array.from({length:6},(_,i)=>'accessory:#'+(i+1)));
    expect(keys.filter(k=>k.startsWith('armor:'))).toHaveLength(9);
    expect(keys).toContain('vehicle:#1');
    for (const slot of SLOT_DEFS) expect(normalizeEquipSlot(slot.key)).toBe(slot.key);
  });
  it('下一件武器和饰品优先选空槽，旧槽指令不会挤走副手或载具',()=>{
    const rings=Array.from({length:5},(_,i)=>gear('R'+i,'accessory:#'+(i+1),'饰品'));
    const arms=['main','off1','off2'].map(s=>gear('W'+s,'weapon:'+s));
    expect(pickEquipSlot(gear('test','','饰品'),rings)).toBe('accessory:#6');
    expect(pickEquipSlot(gear('new',''),arms)).toBe('weapon:off3');
    expect(resolveEquipSlot(gear('extra','','特殊物品'),arms,'treasure:#2')).toBe('');
  });
  it('模型返回字符串序号时装备到第六格，省略时填空位，越界不覆盖',()=>{
    const items=[gear('I_B1_1','accessory:#1','饰品'), ...[2,3,4].map(i=>({...gear('I_B1_'+i,'','饰品'),equipped:false}))];
    useItems.setState({items});
    const put=(id:number,slotIndex?:string)=>applyItemCommands([{type:'equipItem',data:{itemId:'I_B1_'+id,slot:'accessory',slotIndex},raw:'equipItem'}]);
    put(2,'5'); put(3); put(4,'6');
    expect(useItems.getState().items.map(i=>i.equipped && i.equipSlot)).toEqual(['accessory:#1','accessory:#6','accessory:#2',false]);
  });
  it('从旧进度恢复只清除过期穿戴关系，保留物品本身和其他栏位',()=>{
    const legacy=Array.from({length:5},(_,i)=>({...gear('T'+i,'treasure:#'+(i+1),'特殊物品'),locked:true,quantity:2,enhanceLevel:8,image:'原图'}));
    const good=gear('main','weapon:main');
    const list=[...legacy,good];
    const cleaned=releaseRetiredSlots(list);
    expect(cleaned[5]).toBe(good);
    expect(cleaned[0]).toEqual({...legacy[0],equipped:false,equipSlot:undefined});
    expect(releaseRetiredSlots(cleaned)).toBe(cleaned);
    expect(legacy[0].equipped).toBe(true);
    useItems.setState({items:list});
    const npc={...defaultNpcRecord('C12'),name:'林南',items:list as unknown as NpcOwnedItem[]};
    useNpc.setState({npcs:{C12:npc}});
    useItems.getState().equipItem('T0','treasure:#3');
    useNpc.getState().equipNpcItem('C12','T0','treasure:#4');
    for (const bag of [useItems.getState().items,useNpc.getState().npcs.C12.items]) {
      expect(bag).toHaveLength(6);
      expect(bag.filter(i=>i.equipped).map(i=>i.id)).toEqual(['main']);
      expect(bag.find(i=>i.id==='T0')).toMatchObject({locked:true,quantity:2,enhanceLevel:8,image:'原图'});
    }
  });
});
