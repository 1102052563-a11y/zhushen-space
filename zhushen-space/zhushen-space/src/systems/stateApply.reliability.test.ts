import { beforeEach, describe, expect, it } from 'vitest';
import { useGame } from '../store/gameStore';
import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { useVariables } from '../store/variableStore';
import { useLedger } from './ledger/ledgerStore';
import { parseEditItems } from './editParser';
import { applyAllUpdates, applyStateUpdates, type StateResult } from './stateApply';
import { applyItemCommands, parseAllStateUpdates, type ItemCommand } from './stateParser';
import { applyPlayerProfileCommands, applyTimedStatusCommands } from './statusCommands';
import { playerMaxHp } from './playerVitals';

const state = (s: string) => '<state>\n' + s + '\n</state>';
const settle = '<世界结算>获得货币：7000 乐园币</世界结算>';
const currency = () => useItems.getState().currency;
const getVar = (key: string) => useVariables.getState().variables.find(v => v.key === key)?.value;
const transfer = (data: Record<string, unknown>): ItemCommand => ({ type: 'transferCurrency', raw: '', data });

beforeEach(() => {
  useVariables.setState({ variables: [
    { key: '计数', label: '计数', value: 5, type: 'number', showInStatusBar: false },
    { key: '开关', label: '开关', value: true, type: 'boolean', showInStatusBar: false },
    { key: '编号', label: '编号', value: '', type: 'string', showInStatusBar: false },
  ] });
  useLedger.getState().clear();
  useItems.setState({ items: [], currency: { 乐园币: 0, 灵魂钱币: 0, 技能点: 0, 黄金技能点: 0 } });
  useMisc.setState({ localCurrencyName: '', localCurrency: 0 });
  useResource.setState({ resources: [{ id: 'rage', name: '怒气', cur: 40, max: 100 }] });
});

describe('正文状态落地', () => {
  it('按变量定义写入中文键、布尔值和引号数字，货币键不重复解析', () => {
    const raw = state('计数-="2" # 第 3 次\n开关 = "false"\n编号 = "0001"\n乐园币 += 50\ncurrency.乐园币 += 50');
    expect(applyStateUpdates(raw)).toEqual({ applied: 4, failed: [] });
    expect(getVar('计数')).toBe(3);
    expect(getVar('开关')).toBe(false);
    expect(getVar('编号')).toBe('0001');
    expect(currency().乐园币).toBe(50);
    applyStateUpdates(state('开关 = true // 1\n计数 += 1,250 （第2次）'));
    expect(getVar('开关')).toBe(true);
    expect(getVar('计数')).toBe(1253);
    expect(parseAllStateUpdates(state('ca.B1.炼金 += 2\nrc.B1.炼金::金粉 += 1')).map(u => u.key))
      .toEqual(['ca.B1.炼金', 'rc.B1.炼金::金粉']);
  });

  it('HP 和资源的尾注不改变操作符或把备注数字拼入余额', () => {
    const max = playerMaxHp();
    useGame.setState({ player: { ...useGame.getState().player, hp: max, maxHp: max } });
    applyStateUpdates(state('hp.B1 -= 20 # 第2击\nres.B1.rage += "15" （连击3）'));
    expect(useGame.getState().player.hp).toBe(max - 20);
    expect(useResource.getState().resources[0].cur).toBe(55);
    applyStateUpdates(state('hp.B1 += "5"\nres.rage -= 4 // 第9次'));
    expect(useGame.getState().player.hp).toBe(max - 15);
    expect(useResource.getState().resources[0].cur).toBe(51);
    applyStateUpdates(state('hp.B1 = 满血\nres.rage = 22/100'));
    expect(useGame.getState().player.hp).toBe(max);
    expect(useResource.getState().resources[0].cur).toBe(22);
  });

  it('副职业树的总进度不能由短指令修改，已解锁配方可按名称调整', () => {
    useCharacters.getState().addRecipe('B1', '炼金术', { id: 'R1', name: '金粉', progress: 2 });
    const results: StateResult[] = [];
    applyStateUpdates(state('ca.B1.炼金 = 宗师/80\nrc.B1.炼金::金粉 += "5"\nrc.B1.炼金::银粉 += 7'), {
      onStateResult: r => results.push(r),
    });
    expect(results.map(r => r.status)).toEqual(['skipped', 'applied', 'rejected']);
    const read = () => useCharacters.getState().characters.B1.subProfessions?.[0];
    expect(read()).toMatchObject({ tier: '新手', progress: 0, recipes: [{ progress: 7 }] });
    applyStateUpdates(state('rc.B1.炼金::金粉 = 4'));
    expect(read()?.recipes?.[0].progress).toBe(4);
  });

  it('非法值、未知变量和转交专用处理器的键不计为成功', () => {
    const events: StateResult[] = [];
    const result = applyStateUpdates(state('hp.B1 = 未知\nres.rage = 未知\n计数 += 1.2.3\n开关 = 也许\n陌生变量 = 1\ncharacter.B1.location = "酒馆"'), {
      onStateResult: e => events.push(e),
    });
    expect(result.applied).toBe(0);
    expect(result.failed).toHaveLength(5);
    expect(events.map(e => e.status)).toEqual([...Array(5).fill('rejected'), 'delegated']);
    expect(getVar('计数')).toBe(5);
    expect(getVar('开关')).toBe(true);
    expect(useResource.getState().resources[0].cur).toBe(40);
  });

  it('仅面板也能发放，过滤器看到的是结算校准后的金额', () => {
    expect(applyStateUpdates(settle).applied).toBe(1);
    expect(currency().乐园币).toBe(7000);
    let seen: unknown;
    applyStateUpdates(settle + state('乐园币 += 10'), {
      filterStateUpdates: list => { seen = list[0].value; return []; },
    });
    expect(seen).toBe(7000);
    expect(currency().乐园币).toBe(7000);
  });

  it('当地货币只接收整行指令，正文对白中的演算不入账', () => {
    applyStateUpdates('“假如下轮当地货币 += 100，就能买得起了。”');
    expect(useMisc.getState().localCurrency).toBe(0);
    applyStateUpdates(state('当地货币名 = 贝利\n当地货币 += 1,234 # 任务2\n本地货币 -= 4'));
    expect(useMisc.getState().localCurrencyName).toBe('贝利');
    expect(useMisc.getState().localCurrency).toBe(1230);
  });

  it('独立控制货币、特殊通道和通用变量，并按实际执行命令回报结果', () => {
    const events: string[] = [];
    const raw = settle + state('乐园币 += 7000\n技能点 += 8\n当地货币 += 200\n计数 += 1')
      + '<edit>\nitem.add {name:"铁剑"}\ncur.add 乐园币 120\ncur.add 灵魂钱币 3\n</edit>';
    const result = applyAllUpdates(raw, undefined, {
      allowSpecial: false, skipStateCurrency: true, deferItemCreate: true,
      filterItemCommands: cmds => cmds.filter(c => c.data.amount !== 120),
      onItemResult: (cmd, result) => events.push(cmd.data.amount + '/' + result.ok),
      onStateResult: r => events.push(r.key + '/' + r.status),
    });
    expect(result.deferredCreates).toHaveLength(1);
    expect(events).toEqual(['3/true', '计数/applied']);
    expect(currency()).toMatchObject({ 乐园币: 0, 灵魂钱币: 3, 技能点: 0 });
    expect(useMisc.getState().localCurrency).toBe(0);
    expect(getVar('计数')).toBe(6);
  });

  it('明确清除常驻状态可替换原格式胶囊，普通简写不会覆盖，限时状态保持', () => {
    const original = '中毒:💀(持续3回合)';
    usePlayer.getState().setProfile({ status: original });
    applyTimedStatusCommands('addStatus("B1",{"name":"护盾","duration":"3回合"})', 2);
    applyPlayerProfileCommands(state('character.B1.status = "受伤"'), '', 2);
    expect(usePlayer.getState().profile.status).toBe(original);
    applyPlayerProfileCommands(state('character.B1.status = "一切正常"'), '', 2);
    expect(usePlayer.getState().profile.status).toBe('');
    expect(usePlayer.getState().profile.statusEffects.some(x => x.name === '护盾')).toBe(true);
  });
});

describe('货币转账', () => {
  it('调用方可单独跳过 state 与最终面板的货币，其他状态仍应用', () => {
    const raw = '<edit>cur.add 乐园币 7000</edit>' + settle + state('乐园币 += 7000\n计数 += 2');
    applyAllUpdates(raw, undefined, { skipStateCurrency: true });
    expect(currency().乐园币).toBe(7000);
    expect(getVar('计数')).toBe(7);
  });

  it('不混入尾注或其他数字，拒绝含糊、非整数和负数', () => {
    const cur = (v: string) => parseEditItems('<edit>cur.add 乐园币 ' + v + '</edit>');
    expect(cur('１，５００ （第2次）')[0].data.amount).toBe(1500);
    expect(cur('100 # 任务2')[0].data.amount).toBe(100);
    for (const bad of ['10.5', '-10', '12,34', '20 40', '任务2奖励30']) expect(cur(bad)).toEqual([]);
  });

  it('缺省方向只入账一次，收入与同额同理由支出互不去重', () => {
    const d = { type: '乐园币', amount: 100, reason: '任务' };
    const apply = (extra: Record<string, unknown>) => applyItemCommands([transfer({ ...d, ...extra })])[0];
    expect(apply({}).ok).toBe(true);
    expect(currency().乐园币).toBe(100);
    expect(apply({ to: 'B1' }).skipped).toBe(true);
    expect(apply({ from: 'B1' }).ok).toBe(true);
    expect(currency().乐园币).toBe(0);
    for (const amount of [0, -5, 0.5, true, '10a2', Infinity]) expect(apply({ amount }).ok).toBe(false);
    apply({ to: 'C2' });
    apply({ from: 'C2', to: 'C3' });
    apply({ from: 'B1', to: 'B1' });
    expect(currency().乐园币).toBe(0);
  });

  it('非法金额不占用合法凭据，千分位数字按实际金额判重', () => {
    const out = applyItemCommands([true, 1, '1,000', '2,000', 1000].map(amount => transfer({ amount, to: 'B1' })));
    expect(out[0]).toMatchObject({ ok: false, reason: 'invalid' });
    expect(out[4].skipped).toBe(true);
    expect(currency().乐园币).toBe(3001);
  });
});
