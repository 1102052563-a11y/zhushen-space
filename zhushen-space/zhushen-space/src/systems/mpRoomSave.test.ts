import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMp } from '../store/multiplayerStore';
import { bookmarks, createRoomSaves, idleForSave, takeResume } from './mpRoomSave';
import { mpClient, roomInfo } from './mpClient';
import { hasExchange } from './mpExchange';
import { loadSlot, saveSlot } from './saveManager';

vi.mock('./mpClient', () => ({ mpClient:{send:vi.fn(()=>true), relay:vi.fn()}, roomInfo:vi.fn(),deleteRoomSave:vi.fn() }));
vi.mock('./mpExchange', () => ({ hasExchange:vi.fn(()=>false), leaveExchange:vi.fn() }));
vi.mock('./mpConfig', () => ({ myPlayerId:()=> 'host', roomBase:()=> 'http://local.test' }));
vi.mock('./saveManager', () => ({ saveSlot:vi.fn((id:string)=>Promise.resolve(id)), loadSlot:vi.fn(async()=>true),
  listSlots:async()=>bookmarks().map(b=>({id:'mp-room-'+b.saveId})), deleteSlot:vi.fn(async()=>{}) }));

const room = { roomId:'RAID01', mode:'adventure', name:'海岸', hostId:'host', hostName:'甲', maxSeats:4, status:'open' };
const seat = { seatId:'A', playerId:'guest', name:'乙' };
const state = useMp.getState;
const ctx = () => ({ready:async()=>true, beforeChange:async()=>true, messagesRef:{current:[]}, turns:{busy:false, isSettling:()=>false}});
const original = state();
const info = { saveId:'a3da9b37-423e-402d-b252-bc2987af3ea4', savedAt:42, turnId:3 };
beforeEach(()=>{
  const storage = new Map();
  const api = {getItem:(key:string)=>storage.get(key),setItem:(key:string,v:string)=>storage.set(key,v), removeItem:(key:string)=>storage.delete(key)};
  vi.stubGlobal('localStorage',api);
  vi.stubGlobal('sessionStorage',api);
  useMp.setState({status:'connected',role:'host',room,seats:[seat],turn:{turnId:3,revision:5,phase:'collecting',inputs:{}}});
});
afterEach(()=>{vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); useMp.setState(original,true);});

it('只在服务器确认后登记存档，核对回执所属角色、位置和编号',async()=>{
  const s=createRoomSaves(ctx);
  await s.onSaveRoom();
  const sent=vi.mocked(mpClient.send).mock.calls[0][0];
  if(sent.type!=='save_room') throw Error('没有保存请求');
  expect(sent).toMatchObject({turnId:3,revision:5});
  expect(bookmarks()).toHaveLength(0);
  await s.onRoomSaved({...info,saveId:sent.saveId});
  expect(bookmarks()[0].role).toBe('host');
  const from={...seat,role:'player'};
  s.acceptReceipt(from,{saveId:'old',ok:true});
  s.acceptReceipt({...from,playerId:'other'},{saveId:sent.saveId,ok:true});
  expect(state().saveNotice).toContain('等待本机保存确认');
  s.acceptReceipt(from,{saveId:sent.saveId,ok:true});
  expect(state().saveNotice).toContain('全队保存完成');
});
it('离线、已交行动、互借未结清时禁止保存',async()=>{
  const s=createRoomSaves(ctx);
  useMp.setState({ seats:[{...seat,offlineUntil:1}] });
  expect(idleForSave(state())).toContain('重连');
  useMp.setState({seats:[seat]});
  vi.mocked(hasExchange).mockReturnValueOnce(true);
  await s.onSaveRoom();
  expect(state().error).toContain('互借');
  useMp.setState({turn:{...state().turn!,inputs:{A:{name:'乙',at:1,text:'行动'}}}});
  await s.onSaveRoom();
  expect(saveSlot).not.toHaveBeenCalled();
  expect(mpClient.send).not.toHaveBeenCalled();
});
it('来宾本机失败必须回告房主，成功后仅能恢复对应存档一次',async()=>{
  const s=createRoomSaves(ctx);
  useMp.setState({role:'player',mySeatId:'A'});
  vi.mocked(saveSlot).mockRejectedValueOnce(Error('空间不足'));
  await s.onRoomSaved(info);
  expect(mpClient.relay).toHaveBeenCalledWith('room_save_ack',{saveId:info.saveId,ok:false});
  expect(bookmarks()).toHaveLength(0);
  await s.onRoomSaved(info);
  expect(mpClient.relay).toHaveBeenCalledWith('room_save_ack',{saveId:info.saveId,ok:true});
  const entry=bookmarks()[0];
  useMp.setState({room:null,role:null,status:'idle'});
  vi.mocked(roomInfo).mockResolvedValue({ok:true,status:200,data:{room:{...room,turn:state().turn}}});
  await s.onResumeRoom(entry);
  expect(loadSlot).not.toHaveBeenCalled();
  vi.mocked(roomInfo).mockResolvedValue({ok:true,status:200,data:{room:{...room,turn:state().turn,resumedFrom:info.saveId}}});
  await s.onResumeRoom(entry);
  expect(loadSlot).toHaveBeenCalledOnce();
  expect(takeResume()).toEqual(entry);
  expect(takeResume()).toBeUndefined();
});
