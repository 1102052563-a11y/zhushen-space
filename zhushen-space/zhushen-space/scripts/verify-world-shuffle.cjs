'use strict';
// 使用本地构建，截取实际送往选卡和正文的消息，不访问外网。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

async function scenario(browser, mode) {
  const history = [], stories = [];
  const high = mode === 'mobileHigh';
  const leisure = mode === 'leisure';
  const { page, button, start, errors, close, settled } = await openGame(browser, {
    models: ['text', 'world'], keys: ['drpg-misc', 'drpg-worldrecord'],
    progress(stores) {
      const rec = read(stores, 'drpg-worldrecord');
      return { turn: read(stores, 'drpg-misc').turnCount, card: rec.records?.find(r => r.id === rec.activeId)?.cardSnapshot };
    },
    async respond({ model, prompt }) {
      if (model === 'text') { stories.push(prompt); return '钟声响起，准备出发。'; }
      if (model !== 'world') return '[]';
      const draws = JSON.parse(prompt.match(/【本批安排】[^\n]+\n([^\n]+)/)?.[1] || '[]');
      history.push(draws);
      const rows = draws.map(([name, , , , objective]) => ({
        name, type: '不该出现', ecology: '不该出现', objective: '不该出现',
        desc: '卫队接到一封无署名的信。', identity: '见习信使', region: '车站',
        entryPoint: '钟塔广场刚刚开市。', peakPower: '领主', contractorDist: '天启乐园 6 人，轮回乐园 2 人',
        tier: high ? '至强巅峰' : '一阶', dangerLevel: high ? 'LV.148' : 'LV.5',
        mainMission: '完成交接', sideMission: objective, warning: '核对日程', reward: '世界之源 1%',
      }));
      // 故意缺卡两次。第三轮手动补卡后检查生态、目标完全一致。
      if (mode === 'repair' && history.length < 3) rows.pop();
      return JSON.stringify(rows.reverse());
    },
  });
  try {
    await start('选卡验证');
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByTitle(/展开.*选择世界/).click();
    await button(/^🌍 选择世界$/).click();
    if (high) {
      for (const tier of ['绝强', '巅峰绝强', '至强', '巅峰至强']) {
        await button(tier).click();
        await button(new RegExp(tier + '世界库共 24 个')).waitFor();
        await button(/随机点名 10 个/).click();
        assert.equal(await page.getByRole('spinbutton', { name: /^第 \d+ 个世界编号$/ }).count(), 10);
        await button('清空点名').click();
      }
      await page.getByRole('searchbox', { name: '搜索世界名或编号' }).fill('初火余烬');
      await button(/· 初火余烬$/).click();
      await page.locator('.atlas-world-config').getByRole('button', { name: '生成', exact: true }).click();
    } else {
      if (leisure) await button(/^🌴 休闲世界/).click();
      await page.getByPlaceholder(/^手动输入想生成的世界/).fill(leisure ? '六月小镇' : '潮音塔，山中信箱');
      await button(/单独生成/).click();
    }
    const view = page.getByLabel('本局安排');
    await view.waitFor();
    if (mode === 'repair') {
      await button('✕ 关闭').click();
      await button('仅补缺项').click();
      await button(/查看第 2 个世界 山中信箱/).click();
      assert.deepEqual(history[1], history[0].slice(1));
      assert.deepEqual(history[2], history[1]);
    }
    const [name, worldType, ecology, atmosphere, objective] = history.at(-1)[0];
    const text = await view.innerText();
    for (const value of [ecology, atmosphere, objective]) assert.ok(text.includes(value), text);
    assert.equal(await view.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
    assert.equal(await page.getByText('不该出现', { exact: true }).count(), 0);
    if (high) await page.getByText(/点燃所有宇宙的初火/).first().waitFor();
    if (leisure) await page.getByText(/仅主角 1 人/).first().waitFor();
    await button(/进入此世界$/).click();
    const result = await settled(2);
    const card = result.live.card;
    assert.deepEqual([card.name, card.worldType, card.ecology, card.atmosphere, card.objective], history.at(-1)[0]);
    assert.equal(card.worldType, high ? '原生世界' : leisure ? '休闲世界' : '衍生世界');
    for (const value of [name, worldType, ecology, atmosphere, objective]) assert.ok(stories.at(-1).includes(value), value);
    assert.deepEqual(errors, []);
    console.log('WORLD SHUFFLE', mode, 'OK', name, ecology, objective);
  } finally { await close(); }
}

run(scenario, ['mobileHigh', 'leisure', 'repair']).catch(error => { console.error(error); process.exitCode = 1; });
