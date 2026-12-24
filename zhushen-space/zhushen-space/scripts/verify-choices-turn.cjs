'use strict';
// node scripts/verify-choices-turn.cjs [normal|retry|cancel]
// 纯本地模型桩。核对同一楼的四类结果、重试菜单、停止后迟到请求以及跨回合资料。
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');
const opening = '雨落在河岸上。';
const direction = '转往渡口';
const stale = '等待旧渡船';
const output = key =>
  '<details><summary>同人搜索内容</summary>角色所属作品：雨城\n角色名/别名：林青\n关键设定：' + key + '</details>' +
  '<details><summary>事实查证</summary>本轮可查证元素：河流\n需锁定的时代/事实锚点：' + key + '</details>' +
  '<choices>A. ' + key + '\nB. 提灯前行</choices>' +
  '<xiaojuchang><details><summary>小剧场</summary><b>' + key + '</b></details></xiaojuchang>';

async function scenario(browser, mode) {
  const prompts = [];
  let turns = 0;
  const { page, button, start, composer, until, settled, rollback, deliver, errors, close } = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-fanfic', 'drpg-fact'],
    models: ['text', 'plot'],
    settings: { plotChoices: true, fanficMode: true, factCheck: true, miniTheater: true },
    progress: data => ({
      turn: read(data, 'drpg-misc').turnCount,
      entry: read(data, 'drpg-fanfic').entries?.['林青']?.keySettings,
      anchors: read(data, 'drpg-fact').facts || [],
    }),
    delayed: mode === 'cancel' ? stale : undefined,
    async respond({ model, prompt, gate }) {
      if (model === 'text') return ++turns === 1 ? opening : '渡船已经靠岸。';
      if (model !== 'plot') return '[]';
      prompts.push(prompt);
      if (prompt.includes(stale)) { await gate; return output('迟到结果'); }
      if (mode === 'retry' && prompts.length === 2) return '<choices>没有有效选项</choices>';
      return output(turns === 2 ? '上船' : prompt.includes(direction) ? '登上栈桥' : '回望河岸');
    },
  });
  async function check(key) {
    await page.locator('.zs-theater').getByText(key, { exact: true }).first().waitFor({ state: 'attached' });
    const saved = await until(s => s.live.entry === key && s.live.anchors.includes(key));
    assert.ok(!saved.live.anchors.includes('迟到结果'));
    return saved;
  }
  async function rerun(hint, failed = false) {
    await button(/重算变量/).click();
    const entry = button(/选项 \/ 同人 \/ 事实 \/ 小剧场/);
    await entry.waitFor();
    assert.equal((await entry.innerText()).includes('更新失败'), failed);
    await entry.click();
    const dialog = page.getByRole('dialog', { name: '重新生成剧情选项等' });
    const field = dialog.getByLabel('方向提示词');
    assert.equal(await field.inputValue(), '');
    await field.fill(hint);
    const submit = dialog.getByRole('button', { name: /开始重新生成/ });
    await submit.evaluate(el => { el.click(); el.click(); });
    await dialog.waitFor({ state: 'hidden' });
  }
  try {
    await start('渡船旅人');
    await check('回望河岸');
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes(opening));
    if (mode === 'cancel') {
      await rerun(stale);
      await until(() => prompts.length === 2);
      await button(/⛔ 停止生成/).click();
    }
    if (mode === 'retry') {
      await rerun('换一种行动');
      await page.getByText(/选项、小剧场未生成/).first().waitFor();
      await check('回望河岸');
    }
    await rerun(direction, mode === 'retry');
    await check('登上栈桥');
    assert.equal(prompts.length, mode === 'normal' ? 2 : 3, '连点不能重复发起请求');
    assert.ok(prompts.at(-1).includes('A. 回望河岸'));
    if (mode === 'cancel') await deliver();
    await button(/剧情选项.*可多选/).click();
    await button(/登上栈桥/).click();
    assert.equal(await composer.inputValue(), '登上栈桥');
    await composer.press('Enter');
    await settled(2);
    const second = await check('上船');
    assert.equal(second.undo.entry, '登上栈桥');
    assert.deepEqual(second.undo.anchors, ['回望河岸', '登上栈桥']);
    await rollback(1);
    const back = await check('登上栈桥');
    assert.deepEqual(back.live, second.undo);
    assert.equal(turns, 2);
    assert.deepEqual(errors, []);
    console.log('CHOICES', mode, 'OK', prompts.length, '2 → 1');
  } catch (error) {
    console.error('CHOICES', mode, prompts.length, errors, (await page.locator('body').innerText()).slice(-950));
    throw error;
  } finally { await close(); }
}
run(scenario, ['normal', 'retry', 'cancel']).catch(error => { console.error(error); process.exitCode = 1; });
