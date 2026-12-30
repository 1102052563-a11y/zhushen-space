import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileSelectionBook } from '../../scripts/world-selection-presets';
import { parseWorldBook, type WorldBook } from '../store/settingsStore';
import { profileMessages } from './modelPrompts';
import { parseWorldLib, rollPickIds, selectionLibrary, TIER_CNS } from './worldLib';
import { cloudWorldCover, remoteWorldCover, worldCover } from './worldCovers';
import { normalizeSelectionTier, worldSelectionMessages, type WorldSelectionContext } from './worldSelectionPrompt';
import { generateSelection, readWorldCards, selectionBatchSize, selectionStatus } from './worldSelectionReply';

const raw = (path: string) => readFileSync(path, 'utf8');
const preset = (name: string) => raw('public/presets/' + name + '.json');
function asBook(data: string, builtinKey: string): WorldBook {
  return { ...parseWorldBook(data), enabled: true, id: builtinKey, builtin: true, builtinKey, createdAt: 1 };
}
const books = [asBook(preset('worldgen'), 'wb-worldsel'), asBook(preset('leisure'), 'wb-leisure')];
const ctx: WorldSelectionContext = {
  tier: '四', leisure: false, home: '天启乐园', books, systemPrompt: '三、五、六、七、八、九',
};

describe('内置世界选择目录', () => {
  it('按内置原名显示云端小图，原图按需获取，保留已核对的备用来源', () => {
    const catalog = JSON.parse(raw('src/data/worldCovers.json')) as Record<string, string>;
    const cloud = JSON.parse(raw('src/data/cloudWorldCovers.json')) as Record<string, string>;
    const libraries = [...TIER_CNS.map(tier => selectionLibrary(books, tier, false)), selectionLibrary(books, '休闲', true)];
    const names = new Set(libraries.flatMap(lib => [...lib.nameById.values()]));
    const invalid = Object.entries(catalog).filter(([name, url]) =>
      !names.has(name) || !url.startsWith('https://') || remoteWorldCover(name) !== url);
    expect(invalid).toEqual([]);
    for (const [name, file] of Object.entries(cloud)) {
      expect(names.has(name), name).toBe(true);
      expect(file).toMatch(/^[a-f0-9]{32}\.(jpg|png|webp)$/);
      expect(cloudWorldCover(name)).toBe('https://zhushen-space.pages.dev/world-covers/' + file);
      expect(worldCover(name)).toBe(cloudWorldCover(name) + '.sm.webp');
    }
    expect(cloudWorldCover('Z高达')).toBeTruthy();
    expect(worldCover('Z高达')).toEqual(worldCover('高达Z'));
    expect(worldCover('Z高达')).not.toEqual(worldCover('ZZ高达'));
    expect(worldCover(' 端脑 ')).not.toEqual(remoteWorldCover('端脑'));
    expect(remoteWorldCover('端脑')).toMatch(/^https:\/\//);
    expect(worldCover('恋与深空')).toBeTruthy();
    expect(remoteWorldCover('恋与深空')).toBeUndefined();
    expect(worldCover('黑暗塔1：枪侠')).toEqual(worldCover('黑暗塔（系列总览）'));
    expect(worldCover('轩辕剑')).not.toEqual(worldCover('轩辕剑贰'));
    expect(worldCover(' 我欲封天 ')).toContain('/3106580/');
    expect(worldCover('火影忍者')).toContain('/3425_');
    expect(worldCover('海贼王')).toContain('/1262497.jpg');
    expect(worldCover('CLANNAD')).toMatch(/^https:\/\//);
    expect(worldCover('宝可梦 红')).toBeTruthy();
    expect(worldCover('宝可梦 绿')).toBeTruthy();
    expect(worldCover('宝可梦 红')).not.toBe(worldCover('宝可梦 绿'));
    for (const name of ['火影忍者的同人世界', 'https://example.org/a.jpg', '__proto__', 'constructor', '']) {
      expect(worldCover(name)).toBeUndefined();
    }
  });

  it('合并导入书时保留原编号，撞号名称可以点名，同名不同号仍只抽取一次', () => {
    const book = (content: string) => ({ enabled: true, entries: [{ key: ['选择一阶世界'], enabled: true, content }] });
    const lib = selectionLibrary([book('1|青山\n5|青山'), book('1|雾港\n1|旧都\n10001|古塔')], '一', false);
    expect(lib.nameById.get(1)).toBe('青山');
    expect(lib.nameById.get(5)).toBe('青山');
    expect(lib.nameById.get(10001)).toBe('古塔');
    expect(lib.count).toBe(4);
    expect(new Set(lib.ids.map(id => lib.nameById.get(id)))).toEqual(new Set(['青山', '雾港', '旧都', '古塔']));
  });

  it.each([false, true])('可从原书和工坊重建发布副本，保留全部旧号、撞号世界和各阶适用范围（休闲 %s）', leisure => {
    const source = JSON.parse(raw('../../世界书/' + (leisure ? '休闲世界' : '世界选择') + '.json'));
    const catalog = JSON.parse(raw('../../世界详情工坊/清单/manifest.json'));
    const target = compileSelectionBook(source, catalog, leisure);
    expect(target).toEqual(JSON.parse(preset(leisure ? 'leisure' : 'worldgen')));
    for (const [i, tier] of (leisure ? ['休闲'] : TIER_CNS).entries()) {
      const lost = new Set<string>();
      const old = parseWorldLib(source.entries[i].content, name => lost.add(name));
      const lib = selectionLibrary(books, tier, leisure);
      const names = new Set(lib.nameById.values());
      expect([...old.nameById].filter(([id, n]) => lib.nameById.get(id) !== n)).toEqual([]);
      expect([...lost].filter(n => !names.has(n))).toEqual([]);
      const expected = catalog.worlds.filter((w: { tiers: string[] }) => w.tiers.includes(tier));
      expect(expected.filter((w: { name: string }) => !names.has(w.name))).toEqual([]);
      expect(names).toEqual(new Set([...old.nameById.values(), ...lost, ...expected.map((w: { name: string }) => w.name)]));
      expect(names.size).toBe(lib.count);
      expect(new Set(lib.ids.map(id => lib.nameById.get(id))).size).toBe(lib.ids.length);
      expect(rollPickIds(lib.ids)).toHaveLength(10);
    }
  });

  it('按适用阶位选世界，不让低阶专属世界、禁用条目或休闲世界混入高阶池', () => {
    const one = selectionLibrary(books, '一', false);
    const nine = selectionLibrary(books, '九', false);
    const leisure = selectionLibrary(books, '九', true);
    expect(one.nameById.get(1)).toBe('我欲封天');
    expect(one.nameById.get(1023)).toBe('剑星-废土边缘');
    expect([...one.nameById.values()]).toContain('民俗-纸人送葬');
    expect([...one.nameById.values()]).toContain('我的英雄学院');
    expect([...nine.nameById.values()]).not.toContain('我的英雄学院');
    expect([...nine.nameById.values()]).toContain('全知读者视角');
    expect([...leisure.nameById.values()]).toContain('天色*アイルノーツ');
    expect([...one.nameById.values()]).not.toContain('CLANNAD');
    expect(selectionLibrary([{ ...books[0], enabled: false }], '一', false).count).toBe(0);
    expect(selectionLibrary([{ ...books[0], entries: [{ ...books[0].entries[0], enabled: false }] }], '一', false).count).toBe(0);
  });
});

describe('实际发出的世界选择消息', () => {
  it.each(['off', 'gemini', 'deepseek'] as const)('%s 使用唯一名单、正确阶位和完整字段，排除未点名的目录与旧流程', profile => {
    const names = ['我欲封天', '自定义·雾港'];
    const messages = profileMessages('worldSelection', profile, worldSelectionMessages(ctx, names, [
      { name: names[0], plot: '对应世界背景', cut: '**一阶（凡人）**\n不应出现\n**四阶（试炼）**\n正确段落\n**五阶**\n高阶段落' },
      { name: '雾港', plot: '误匹配近似世界' },
    ]));
    const all = messages.map(m => m.content).join('\n');
    expect(all).not.toMatch(/world_count|<mission>|googlesearch|<think|触发指令|轮回乐园 0 人|不应出现|高阶段落|误匹配近似世界|【世界编号表】|蛊真人|LV\.51-60/);
    for (const expected of ['正确段落', '对应世界背景', '【主角所属乐园】天启乐园', 'LV.31–40', '仅输出 2 个对象', JSON.stringify(names),
      '"type"', '"identity"', '"sideMission"', '"region"', '"contractorDist"', '"peakPower"']) expect(all).toContain(expected);
    expect(all.length).toBeLessThan(3500);
  });

  it('休闲只使用休闲书的单人规则，不注入普通世界人数分布', () => {
    const input = worldSelectionMessages({ ...ctx, leisure: true }, ['CLANNAD'], [])[1].content;
    expect(input).toContain('一阶');
    expect(input).toContain('仅主角一名');
    expect(input).not.toMatch(/天启乐园人数最多|派驻人数|world_count|<mission>|googlesearch|【世界编号表】|Kanon/);
    expect(input.length).toBeLessThan(650);
  });

  it('旧原书同时启用也不把固定 12 个和其他阶位带进来，保留个人规则与自定义名称', () => {
    const legacy = asBook(raw('../../世界书/世界选择.json'), 'wb-worldsel');
    legacy.entries[3].content += '\n我的四阶额外约定';
    const custom = { ...books[0], builtin: false, entries: [{ ...books[0].entries[0], key: ['雾港'], content: '自定义规则保留' }] };
    const input = worldSelectionMessages({ ...ctx, books: [legacy, books[1], custom] }, ['雾港'], [])[1].content;
    expect(input).toContain('自定义规则保留');
    expect(input).toContain('我的四阶额外约定');
    expect(input).not.toMatch(/world_count|<mission>|所有阶位|我欲封天|圣光乐园 0 人|googlesearch/);
    expect(normalizeSelectionTier(' 4 阶世界')).toBe('四');
    expect(normalizeSelectionTier('四阶')).toBe('四');
    expect(normalizeSelectionTier('')).toBe('');
  });

  it('休闲原书和发布副本只注入点名世界的作品备注', () => {
    const legacy = asBook(raw('../../世界书/休闲世界.json'), 'wb-leisure');
    for (const book of [legacy, books[1]]) {
      const input = worldSelectionMessages({ ...ctx, leisure: true, books: [book] }, ['花散 (Hanachirasu)'], [])[1].content;
      expect(input).toContain('硬核剑道理论');
      expect(input).not.toMatch(/赛博朋克武侠|Kanon|trigger_condition|<mission>|world_count/);
    }
  });

  it('过滤标记为中止的草稿。档案没有本阶切入点时仍提供背景和完整名单', () => {
    const names = ['海岸', '车站', '市集'];
    const input = worldSelectionMessages(ctx, names, [
      { name: '海岸', plot: '# 海岸\n<!--meta lib=主库 status=ABORT -->\n需先核验', cut: '## ABORT\n不提供任务字段' },
      { name: '车站', plot: '列车从此出发', cut: '## ABORT\n不提供任务字段' },
      { name: '市集', plot: '山路商贩', cut: '**五阶（别处）**\n高阶战斗' },
    ])[1].content;
    expect(input).toContain('覆盖 2/3');
    expect(input).toContain('列车从此出发');
    expect(input).toContain('山路商贩');
    expect(input).toContain(JSON.stringify(names));
    expect(input).not.toMatch(/ABORT|需先核验|不提供任务字段|高阶战斗/);
  });

  it('旧休闲书和导入的 YAML 目录只发送匹配的备注，玩家追加内容仍在', () => {
    const legacy = asBook(raw('../../世界书/休闲世界.json'), 'wb-leisure');
    legacy.entries[1].content += '\n玩家补充的通行规则';
    const custom = { ...legacy.entries[0], content: '- id: 1\n  name: "港口"\n  note: 交班时段\n- id: 2\n  name: "山谷"\n  note: 雪线' };
    legacy.entries.push(custom);
    const input = worldSelectionMessages({ ...ctx, leisure: true, books: [legacy] }, ['港口'], [])[1].content;
    expect(input).toContain('玩家补充的通行规则');
    expect(input).toContain('交班时段');
    expect(input).not.toMatch(/googlesearch|轮回乐园 0 人|world_count|山谷|雪线|Kanon/);
  });

  it('十个长档均有位置，名单放在资料之后，补卡只发所缺世界', () => {
    const details = Array.from({ length: 10 }, (_, i) => ({ name: '港口' + i, plot: '档'.repeat(15000), cut: '切'.repeat(10000) }));
    const names = details.map(d => d.name);
    const text = worldSelectionMessages(ctx, names, details)[1].content;
    for (const n of names) expect(text).toContain('◆ ' + n);
    expect(text.length).toBeLessThan(22000);
    expect(text.indexOf(JSON.stringify(names))).toBeGreaterThan(text.lastIndexOf('◆ '));
    const repair = worldSelectionMessages(ctx, [names[1]], details, true)[1].content;
    expect(repair).toContain('本次只补');
    expect(repair).not.toContain(names[0]);
  });
});

const make = (name: string) => ({
  name, type: '衍生世界', tier: '四阶', desc: '港口的潮水正在上涨', entryPoint: '清晨，桥边',
  mainMission: '协助 {北塔} 的守卫点亮 [两盏] 灯，交付 "铜钥匙"', identity: '天启乐园巡灯人',
  sideMission: '救援三人', warning: '当心潮水', reward: '世界之源 2%', dangerLevel: 'LV.35',
  region: '旧港', contractorDist: '天启乐园 8 人，轮回乐园 1 人', peakPower: '守卫长 LV.50（五阶）',
});
const complete = (names: string[]) => readWorldCards(JSON.stringify(names.map(make)), names, ctx);
const live = () => true;

describe('世界卡回包与补缺', () => {
  it('截断后保留前面所有完整字段，忽略思考中的伪卡、未点名卡和不完整尾卡', () => {
    const text = '<thinking>' + JSON.stringify([make('乙')]) + '</thinking>\n```json\n['
      + JSON.stringify(make('甲')) + ',' + JSON.stringify(make('丙')) + ',{"name":"乙","desc":"截断';
    const cards = readWorldCards(text, ['甲', '乙'], ctx);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ name: '甲', mainMission: make('甲').mainMission, peakPower: make('甲').peakPower, region: '旧港' });
    expect(selectionStatus(['甲', '乙'], cards).missing).toEqual(['乙']);
  });

  it('识别旧包装与中英文字段，不靠相似名称或下标补空，重复卡选字段更齐的一张', () => {
    const rows = [{ name: '甲', desc: '简写' }, { 世界名称: '【衍生世界：乙】', 世界简介: '乙简介', 主线任务: ['任务一', '任务二'], 主角身份: '向导' },
      make('甲'), make('甲外传2'), null, { name: '丙' }];
    const cards = readWorldCards(JSON.stringify({ worlds: rows }), ['甲', '甲外传', '乙', '丙'], ctx);
    expect(cards.map(c => c.name)).toEqual(['甲', '乙']);
    expect(cards[0].desc).toBe(make('甲').desc);
    expect(cards[1]).toMatchObject({ mainMission: '任务一；任务二', identity: '向导' });
    expect(selectionStatus(['甲', '甲外传', '乙', '丙'], cards)).toMatchObject({ missing: ['甲外传', '丙'], incomplete: ['乙'] });
    expect(readWorldCards("{name:'港口',desc:'晴天',}", ['港口'], { ...ctx, leisure: true })[0])
      .toMatchObject({ tier: '一阶', contractorDist: '仅主角 1 人（天启乐园）', worldType: '休闲世界' });
  });

  it('乱序、漏卡和缺字段只补一次，最终恢复点名顺序，完整卡不被补卡覆盖', async () => {
    const names = ['甲', '乙', '丙', '丁'];
    const calls: string[][] = [];
    const result = await generateSelection({ names, live, request: async (batch, repair) => {
      calls.push(batch);
      return repair ? [ ...complete(['乙', '丙']), { ...complete(['甲'])[0], desc: '不应替换' } ]
        : readWorldCards(JSON.stringify([make('丁'), { ...make('丙'), sideMission: '' }, make('甲')]), batch, ctx);
    } });
    expect(calls).toEqual([names, ['乙', '丙']]);
    expect(result?.cards.map(c => c.name)).toEqual(names);
    expect(result?.cards[0].desc).toBe(make('甲').desc);
    expect(result?.pending).toEqual([]);
  });

  it('接口长度决定批量，失败时保留成功卡，尚未生成的世界可重试', async () => {
    const names = ['甲', '乙', '丙', '丁', '戊'];
    expect(selectionBatchSize(4096)).toBe(5);
    expect(selectionBatchSize(60000)).toBe(10);
    const result = await generateSelection({ names, live, maxTokens: 1500, request: async batch => {
      if (batch.includes('丙')) throw new Error('网络中断');
      return complete(batch);
    } });
    expect(result?.cards.map(c => c.name)).toEqual(['甲', '乙']);
    expect(result?.pending).toEqual(['丙', '丁', '戊']);
    expect(result?.error).toBe('网络中断');
  });

  it('连续漏卡限制请求次数，取消后不补、不再分批、不提交迟到结果', async () => {
    let calls = 0;
    const request = async () => { calls++; return []; };
    const result = await generateSelection({ names: ['甲', '乙'], live, request });
    expect(result?.missing).toEqual(['甲', '乙']);
    expect(calls).toBe(2);
    await generateSelection({ names: ['乙'], live, request, retry: true });
    expect(calls).toBe(3);
    const stopped = await generateSelection({ names: ['甲', '乙'], live: () => calls < 4, maxTokens: 700, request });
    expect(calls).toBe(4);
    expect(stopped).toBeUndefined();
  });

  it('补卡仍残缺时保留原有信息，不给无关新世界占位', async () => {
    const a = { ...make('甲'), reward: '' };
    const result = await generateSelection({ names: ['甲', '乙'], live, request: async (batch, repair) =>
      readWorldCards(JSON.stringify(repair ? [{ name: '甲', desc: '只有简介' }, make('无关世界')] : [a]), batch, ctx) });
    expect(result?.cards).toHaveLength(1);
    expect(result?.cards[0].mainMission).toBe(a.mainMission);
    expect(result?.missing).toEqual(['乙']);
    expect(result?.incomplete).toEqual(['甲']);
  });
});
