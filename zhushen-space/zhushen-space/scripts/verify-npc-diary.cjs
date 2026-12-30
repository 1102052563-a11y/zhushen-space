'use strict';
// 在项目目录运行 node scripts/verify-npc-diary.cjs。预览使用虚构人物、临时浏览器和模拟接口。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const qa = resolve(process.env.DIARY_QA || resolve(__dirname, '../.qa/diary'));
const opening = '日落后，旧港的灯塔亮了。雾笛拖着长音，惊起了一群栖在缆绳上的海鸟。';
const entry = '海雾散了。北港的夜班船比平日迟了两个钟头，靠岸时，舷窗里只亮着一盏小灯。\n\n我把那张旧船票翻来覆去看了好几遍。背面分明写着【【明天见】】，可他今天就站在栈桥尽头，还提着那把断了骨的伞。\n\n我~~没等他~~只是去取信。至于信里提到的██灯塔██，等潮水退了，我再去看一眼。';
const generated = '风暴过后，我们在旧码头清点了物资。船票被海水浸透了，放在火炉旁晾了一夜，字迹还是有点模糊。明早去找人借一盏灯。';
const records = [
  ['林疏影', 12, '契约者', [
    { at: 3, date: '雾港历 · 六月十七日', weather: '多云转晴', content: entry, collection: '旧船票 · 蓝色印章只剩下一半。' },
    { at: 2, date: '六月十五日', content: '今晚的月亮很亮，码头已经封锁。' },
    { at: 1, date: '六月十二日', content: '在码头见到一名陌生客人。' },
  ]],
  ['沈砚', 64, '随从', [{ at: 2, date: '六月十五日', content: '往内陆多走了三公里，找到了灯塔的图纸。' }]],
  ['江白', -20, '土著'], ['温言', 0, '契约者'], ['渡船人', 28, '土著'], ['白桦', 17, '契约者'],
  ['海鸥', 66, '宠物'], ['星火', 65, '召唤物'], ['影子', 51, '竞技对手'],
  ['故人', -5, '土著', [{ at: 1, date: '六月九日', content: '我把最后一张船票夹在了书里。' }]],
].map(([name, favor, npcTag, entries], i) => ({
  id: 'C' + (i + 1), name, npcTag, favor, gender: '女', status: name === '故人' ? '已死亡' : '正常', realm: '二阶|Lv.14', items: [],
  onScene: i !== 1, updatedAt: i, isDead: name === '故人', extra: entries ? { 日记: entries } : {},
}));
async function scenario(browser) {
  mkdirSync(qa, { recursive: true });
  const calls = [];
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-npc'], models: ['text', 'npcObserve', 'npcDiary'], settings: { navGrouped: true },
    progress: stores => ({ turn: read(stores, 'drpg-misc').turnCount, cast: read(stores, 'drpg-npc').npcs }),
    async respond({ model, prompt }) {
      if (model === 'text') return opening;
      calls.push({ model, prompt });
      return '日期：六月十八日\n天气：晴朗\n' + generated;
    },
  });
  const { page, start, composer, until, button, errors, close } = game;
  page.setDefaultTimeout(30000);
  const diary = page.locator('.diary-dialog');
  const nav = page.getByRole('navigation', { name: '游戏功能' });
  const action = name => diary.getByRole('button', { name, exact: typeof name === 'string' });
  const open = async () => {
    if (page.viewportSize().width < 1024) await button('功能菜单').click();
    await nav.getByText('NPC日记', { exact: true }).click();
    await diary.waitFor();
  };
  async function check(name, capture = false) {
    await page.evaluate(() => document.fonts.ready);
    const overflow = await diary.evaluate(el => [...el.querySelectorAll('.diary-frame,.diary-pages,.diary-list,.diary-scroll,.diary-foot,.diary-owner,.nr-header,button')]
      .filter(x => x.clientWidth && (x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().right > innerWidth + 1 || x.getBoundingClientRect().left < -1))
      .map(x => x.className + ' (' + x.scrollWidth + '/' + x.clientWidth + ')'));
    assert.deepEqual(overflow, [], name + '横向溢出');
    if (capture) await page.screenshot({ path: resolve(qa, 'NPC日记-' + name + '.png'), animations: 'disabled' });
  }
  try {
    await start('远舟');
    await open();
    await diary.getByText('还没有可以查看的人物').waitFor();
    await check('空名册');
    await action('查看 NPC 档案').click();
    await page.getByRole('dialog', { name: 'NPC 档案' }).waitFor();
    await page.evaluate(rows => localStorage.setItem('drpg-npc', JSON.stringify({ version: 0, state: {
      npcs: Object.fromEntries(rows.map(row => [row.id, row])),
    } })), records);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button('返回当前对话').click();
    await composer.waitFor();
    await open();
    await diary.locator('.diary-text').waitFor();
    assert.equal(await diary.locator('.diary-person').count(), 7);
    await check('桌面', true);
    await action('辨认涂黑的字').click();
    assert.equal(await diary.locator('.diary-ink').innerText(), '灯塔');
    await action(/前 1 篇/).click();
    assert.match(await diary.locator('.diary-text').innerText(), /月亮/);
    await action(/最新/).click();
    await action('辨认涂黑的字').waitFor();
    await action('有日记').click();
    assert.equal(await diary.locator('.diary-person').count(), 3);
    assert.doesNotMatch(await diary.innerText(), /解锁/);
    await action(/故人/).click();
    await diary.getByText('我把最后一张船票夹在了书里。').waitFor();
    assert.equal(await action('生成日记').count(), 0);
    await action('全部').click();
    await diary.locator('input').fill('C4');
    await action(/温言/).click();
    await diary.getByText('还没有日记').waitFor();
    assert.equal(await action('生成日记').isEnabled(), true);
    await action('清除搜索').click();
    await action(/林疏影/).click();
    await action('生成日记').click();
    assert.equal(calls.length, 0);
    await action('取消').click();
    await action('关闭日记').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await open();
    await check('手机', true);
    await action('切换人物').click();
    await check('手机选人', true);
    await action(/江白/).click();
    await diary.getByText('还没有日记').waitFor();
    await action('生成日记').click();
    await diary.getByText(generated).waitFor();
    assert.equal(calls.length, 1);
    assert.match(calls[0].prompt, /江白/);
    assert.equal(calls[0].model, 'npcDiary');
    await action('切换人物').click();
    await action(/林疏影/).click();
    await page.setViewportSize({ width: 320, height: 640 });
    await check('窄屏');
    await action('生成日记').click();
    await check('窄屏替换');
    await action('确认生成').click();
    await diary.getByText(generated).waitFor();
    // NPC 压缩存储会合并短时间内的写入，先等两位人物的日记都落盘。
    const now = await until(({ live }) => live.cast?.C3?.extra.日记?.[0]?.content === generated &&
      live.cast?.C1?.extra.日记?.[0]?.content === generated);
    assert.equal(now.live.turn, 1);
    assert.equal(now.live.cast.C3.extra.日记.length, 1);
    assert.equal(now.live.cast.C1.extra.日记.length, 3);
    assert.equal(now.live.cast.C1.extra.日记[2].at, 2);
    assert.deepEqual(calls.map(c => c.model), ['npcDiary', 'npcDiary']);
    await action('查看档案').click();
    const detail = page.getByRole('dialog', { name: '林疏影的档案' });
    await detail.getByTitle('查看日记').waitFor();
    await detail.getByRole('button', { name: '日记' }).click();
    await diary.getByText(generated).waitFor();
    await page.keyboard.press('Escape');
    await diary.waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button('返回当前对话').click();
    await composer.waitFor();
    await open();
    await diary.getByText(generated).waitFor();
    await action('切换人物').click();
    await action(/故人/).click();
    await action('查看档案').click();
    await page.getByRole('dialog', { name: '故人的档案' }).getByTitle('查看日记').click();
    await diary.getByText('我把最后一张船票夹在了书里。').waitFor();
    assert.equal(await action('生成日记').count(), 0);
    assert.deepEqual(errors, []);
    console.log('NPC 日记检查通过。已验证入口、空状态、搜索、切换、低好感阅读、已故角色只读、遮字、负好感生成、替换、跳转和窄屏。');
  } catch (err) {
    console.error(errors, (await page.locator('body').innerText()).slice(-500));
    await page.screenshot({ path: resolve(qa, 'error.png') });
    throw err;
  } finally { await close(); }
}
run(scenario, ['diary']).catch(error => { console.error(error); process.exitCode = 1; });
