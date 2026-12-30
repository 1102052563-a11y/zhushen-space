import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCosmos } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { buildCosmosHistory } from './cosmosHistory';
import { buildCosmosIntel } from './cosmosIntel';
import { prepareCosmosEvolution, recordCosmosContacts, settleCosmosEvolution } from './cosmosEvolution';
import { buildCosmosInjection } from './promptInjections';
import { rollbackEvoDomains } from './saveManager';

const initial = useCosmos.getState(), misc = useMisc.getState(), player = usePlayer.getState(), worlds = useWorldRecord.getState();
const board = useCosmos.getState;
const star = () => board().entities.find(e => e.name === '星族')!;
const guard = (turn: number) => ({ turn, current: () => true });
const story = (mvu = false) => buildCosmosInjection(mvu).map(m => m.content).join('\n');
const contact = '你会见了星族的使者。';
const steps = ['星族夺取北境资源点', '星族守住北境星港', '星族打通东侧星路'];
function advance(turn: number, text: string, narrative = '') {
  useMisc.setState({ turnCount:turn });
  settleCosmosEvolution(guard(turn), { entities: [{ name:'星族', deeds:[{desc:text}] }] }, narrative);
}
beforeEach(() => {
  initial.seedFromCanon();
  initial.setSettings({ enabled:true, mvuEnabled:true, seedMode:'canon', frequency:3 });
  useCosmos.setState({ tracked:['星族'] });
  useMisc.setState({ worldName:'风海大陆', turnCount:1 });
  player.setProfile({ name:'鹭青' });
});
afterEach(() => {
  useCosmos.setState(initial,true);
  useMisc.setState(misc,true);
  usePlayer.setState(player,true);
  useWorldRecord.setState(worlds,true);
});

it('未到推演周期也保存本人接触，正式正文和同轮快讯只记一次', () => {
  recordCosmosContacts(1,contact,true);
  expect(star().contact).toEqual({ world:'风海大陆', turn:1, text:'你会见了星族的使者' });
  expect(board().news).toEqual([]);
  expect(story(true)).toContain('【关注情报】');
  advance(1,steps[0],contact);
  expect(board().news[0].mentions).toHaveLength(1);
  expect(buildCosmosIntel(board(),1).filter(r=>r.source==='正文接触')).toHaveLength(1);
  expect(buildCosmosHistory(board()).rows.filter(r=>r.source==='正文接触')).toHaveLength(1);
  useMisc.setState({worldName:'风海大陆外传'});
  expect(story(true)).not.toContain('【关注情报】');
});

it('新档的空世界名按所属母园记录，关注线索跟随开局剧情并在离园后隔离', () => {
  useMisc.setState({ worldName:'' });
  player.setProfile({ homeParadise:'天启乐园' });
  recordCosmosContacts(1,contact,false);
  advance(1,steps[0],contact);
  expect(star().contact?.world).toBe('天启乐园');
  expect(board().news[0].world).toBe('天启乐园');
  expect(story()).toContain('【关注情报】');
  useMisc.setState({ worldName:'风海大陆' });
  expect(story()).not.toContain('【关注情报】');
});

it('专属机制写入快讯、历史和相关剧情，受挫后撤下觉醒效果', () => {
  recordCosmosContacts(1,contact,false);
  steps.forEach((s,i)=>advance(i+1,s));
  expect(star().trait).toMatchObject({ progress:3, awakened:true });
  expect(board().news[0].items[0].change).toContain('星路掌控');
  expect(buildCosmosHistory(board()).rows.some(r=>r.text.includes('星路掌控 3/3'))).toBe(true);
  expect(prepareCosmosEvolution(guard(4),'正文','规则',true)).toContain('星路掌控 3/3');
  for (const mvu of [false,true]) expect(story(mvu)).toContain('星路掌控 3/3');
  advance(4,'星族失去北境星港');
  expect(star().trait).toMatchObject({ progress:2, awakened:false });
  expect(story(true)).not.toContain('【种族特性】');
});

it('关闭 MVU 或同名休闲世界不注入关注情报，模型不可伪造本地特性和本人会面', () => {
  initial.setSettings({ mvuEnabled:false });
  recordCosmosContacts(1, contact, true);
  expect(star().contact).toBeUndefined();
  settleCosmosEvolution(guard(1), { entities:[{ name:'星族', trait:{progress:3}, contact:{turn:1} } as typeof initial.entities[number]] });
  expect(star().trait).toBeUndefined();
  expect(star().contact).toBeUndefined();
  recordCosmosContacts(2,contact,false);
  useMisc.setState({turnCount:2});
  expect(story(true)).toBe('');
  expect(story()).toContain('【关注情报】');
  const id = worlds.activateWorld({ name:'风海大陆', tier:'四', turn:2 });
  worlds.updateRecord(id,{cardSnapshot:{worldType:'休闲世界'}});
  expect(story()).not.toContain('【关注情报】');
});

it('默认关闭两个开关，旧档仅保留明确开启的选项，回滚不会重新打开', () => {
  const off = { enabled:false, mvuEnabled:false };
  expect(useCosmos.getInitialState().settings).toMatchObject(off);
  const merge = useCosmos.persist.getOptions().merge!;
  expect(merge({},board()).settings).toMatchObject(off);
  expect(merge({ settings:{ enabled:'false', mvuEnabled:1 } },board()).settings).toMatchObject(off);
  expect(merge({ settings:{ enabled:true } },board()).settings).toMatchObject({ enabled:true, mvuEnabled:false });
  const saved = JSON.stringify({state:board()});
  initial.setSettings(off);
  rollbackEvoDomains({turn:1,stores:{'drpg-cosmos':saved}});
  expect(board().settings).toMatchObject(off);
  expect(story()).toBe('');
  expect(story(true)).toBe('');
});

it('加载和回退保留当时的关注、特性与亲历，清空棋盘或载入旧档不会继承另一局', () => {
  advance(1,steps[0],contact);
  const saved = JSON.parse(JSON.stringify(board()));
  advance(2,steps[1]);
  useCosmos.setState({tracked:['魂族']});
  rollbackEvoDomains({turn:1,stores:{'drpg-cosmos':JSON.stringify({state:saved})}});
  expect(star().trait?.progress).toBe(1);
  expect(star().contact?.turn).toBe(1);
  expect(board().tracked).toEqual(['星族']);
  const merge = useCosmos.persist.getOptions().merge!;
  expect(merge(saved,initial).tracked).toEqual(['星族']);
  expect(merge({entities:[]},board()).tracked).toEqual([]);
  initial.removeEntity('星族');
  expect(board().tracked).toEqual([]);
  useCosmos.setState({tracked:['魂族']});
  initial.clearCosmos();
  expect(board()).toMatchObject({entities:[],tracked:[],events:[],news:[]});
});
