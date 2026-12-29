import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useComposer } from '../store/composerStore';
import { useMisc, type MiscTask } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import SettlementCompanionModal from '../components/SettlementCompanionModal';
import { prepareSettlementDraft, seedOffer } from './settlementDraft';
import { seedExchangeInput, worldKeysInput } from './settlementIntent';
import { getSettlementWhitelist, clearSettlementWhitelist } from './settlementSelection';

const restore = [useComposer, usePlayer, useMisc, useMp, useWorldRecord].map(s => {
  const state = s.getState();
  return () => s.setState(state as never, true);
});
const worldName = '雾港';
const main:MiscTask = {id:'T_1',name:'跟随航线',desc:'出海',worldName,status:'已完成',kind:'主线',startTime:'',endTime:'',
  penalty:'',reward:'',addedAt:12};
beforeEach(() => {
  usePlayer.getState().setProfile({worldSource:100,tier:'一阶',level:3});
  useMisc.setState({worldName,worldTier:'一阶',tasks:[main],archivedTasks:[],lastWorldSettleAt:10});
  useComposer.getState().clear();
});
afterEach(() => { restore.forEach(reset=>reset()); clearSettlementWhitelist(); });

it('完成主线并达到100%才允许转化，打开弹窗和普通结算不会默认转化', () => {
  const html = renderToStaticMarkup(createElement(SettlementCompanionModal, {
    open:true, companions:[], ratioPct:50,onConfirm:()=>{},onCancel:()=>{},
  }));
  expect(html).toContain('转化为世界之种');
  expect(html).toContain('正常结算');
  expect(html).not.toContain('确认转化并填入草稿');
  expect(useComposer.getState().value).toBe('');
  prepareSettlementDraft(null);
  expect(useComposer.getState().value).toBe('【结算任务】');
  usePlayer.getState().setProfile({worldSource:99.9});
  expect(seedOffer()).toBeUndefined();
  usePlayer.getState().setProfile({worldSource:100});
  useMisc.setState({tasks:[{...main,status:'进行中'}]});
  expect(seedOffer()).toBeUndefined();
});

it('种子仅在明确选择后填入草稿，与改领钥匙互斥。改回默认时清除旧确认', () => {
  const offer = seedOffer()!;
  expect(offer.keysAvailable).toBe(false);
  expect(prepareSettlementDraft(null,{kind:'keys',offer})).toContain('重新打开');
  expect(prepareSettlementDraft(['C1'],{kind:'seed',offer})).toBeUndefined();
  expect(useComposer.getState().value).toBe(seedExchangeInput);
  expect(getSettlementWhitelist()).toEqual([]);
  expect(usePlayer.getState().profile.worldSource).toBe(100);
  prepareSettlementDraft(['C1']);
  expect(useComposer.getState().value).toBe('【结算任务】');
  expect(getSettlementWhitelist()).toEqual(['C1']);
  usePlayer.getState().setProfile({tier:'八阶',worldSource:150,level:72});
  useMisc.setState({worldTier:'八阶'});
  const high = seedOffer()!;
  expect(high.keysAvailable).toBe(true);
  prepareSettlementDraft(['C1'],{kind:'keys',offer:high});
  expect(useComposer.getState().value).toBe(worldKeysInput);
  expect(getSettlementWhitelist()).toEqual(['C1']);
  prepareSettlementDraft(['C1'],{kind:'seed',offer:high});
  expect(useComposer.getState().value).toBe(seedExchangeInput);
});

it('保护其他草稿和旧行程，切换世界或联机后不能用上次确认', () => {
  const offer = seedOffer()!;
  useComposer.getState().setValue('我想先调查码头');
  expect(prepareSettlementDraft(null,{kind:'seed',offer})).toContain('单独发送');
  expect(useComposer.getState().value).toBe('我想先调查码头');
  useComposer.getState().clear();
  useMisc.setState({lastWorldSettleAt:11});
  expect(prepareSettlementDraft(null,{kind:'seed',offer})).toContain('重新打开');
  useMisc.setState({lastWorldSettleAt:10});
  useMp.setState({status:'connected'});
  expect(seedOffer()).toBeUndefined();
  expect(prepareSettlementDraft(null,{kind:'seed',offer})).toContain('重新打开');
  expect(useComposer.getState().value).toBe('');
});
