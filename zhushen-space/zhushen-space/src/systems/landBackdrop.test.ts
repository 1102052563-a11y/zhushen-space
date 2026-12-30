import { afterEach, expect, it } from 'vitest';
import { useTerritory } from '../store/territoryStore';
import { landArt, resolveBackdrop, stepBackdrop, type Backdrop } from './landBackdrop';

const initial = useTerritory.getState();
const panorama = 'data:image/webp;base64,AAAA';
afterEach(() => { useTerritory.setState(initial, true); });

it('十二张底图均来自内置资源，不能把读档中的任意文字作为图片地址', () => {
  expect(new Set(landArt.map(a=>a.key)).size).toBe(12);
  for (const item of landArt) {
    expect(resolveBackdrop(item.key, panorama)).toEqual(item);
    expect(item.src).toContain('/land-art/'+item.key+'.webp');
  }
  expect(resolveBackdrop('../example' as Backdrop).key).toBe('default');
});

it('保留旧档的全景图，恢复默认和换图都不会清除上传图', () => {
  expect(resolveBackdrop().key).toBe('default');
  expect(resolveBackdrop(undefined, panorama).key).toBe('custom');
  expect(resolveBackdrop('default', panorama).key).toBe('default');
  expect(resolveBackdrop('custom', panorama).src).toBe(panorama);
  expect(resolveBackdrop('custom').key).toBe('default');
});

it('从默认或上传图进入内置图库，首尾循环切换', () => {
  expect(stepBackdrop('default', 1)).toBe('bio');
  expect(stepBackdrop('custom', -1)).toBe('faith');
  expect(stepBackdrop('faith', 1)).toBe('bio');
  expect(stepBackdrop('bio', -1)).toBe('faith');
  let key: Backdrop = 'default';
  for (const item of landArt) {
    key = stepBackdrop(key, 1);
    expect(key).toBe(item.key);
  }
});

it('底图与领地形态、名称、建筑、图库分离，重置新档时清空', () => {
  initial.clearTerritory();
  useTerritory.setState({backdrop:'bio'});
  expect(useTerritory.getState()).toMatchObject({name:'',form:'',unlocked:false});
  useTerritory.setState({unlocked:true,name:'月白',form:'移动山水画',panorama});
  const before = useTerritory.getState();
  useTerritory.setState({backdrop:'empire'});
  expect(useTerritory.getState()).toEqual({...before,backdrop:'empire'});
  initial.clearTerritory();
  expect(useTerritory.getState()).toMatchObject({name:'',form:'',unlocked:false,backdrop:undefined,panorama:undefined});
});
