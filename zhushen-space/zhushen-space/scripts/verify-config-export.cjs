'use strict';
// 在独立浏览器中点真实按钮。只用测试接口和本地文件，不读取玩家数据。
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { openGame, run } = require('./verify-domain-common.cjs');

function checkConfig(text, keys = false) {
  const data = JSON.parse(text);
  assert.equal(data.kind, 'zhushen-global-config');
  assert.equal(data.includeApiKeys, keys);
  assert.equal(data.stores['drpg-settings'].historyLimit, 37);
  assert.equal(data.stores['drpg-settings'].apiLibrary[0].apiKey, keys ? 'local-test' : '');
  assert.equal(text.includes('local-test'), keys);
  assert.ok(data.stores['drpg-variables']);
}

async function scenario(browser, mode) {
  const { page, button, close, errors } = await openGame(browser, {
    keys: [], models: ['text'], settings: { historyLimit: 37 }, respond: () => '',
    onDialog: dialog => dialog.message().includes('导入将覆盖'),
  });
  const downloads = [];
  page.on('download', file => downloads.push(file));
  const exportButton = button('导出全局配置');
  const keys = page.getByRole('checkbox', { name: /导出时包含 API 密钥/ });
  const status = page.locator('.vm-options [role=status]');
  async function message(match) {
    await status.filter({ hasText: match }).waitFor();
    assert.ok(await status.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
    }), '应能直接看到文件名或操作结果');
  }
  try {
    if (mode === 'download') await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('https://local.test/');
    await button('系统设置').click();
    await button('变量管理').click();
    await page.getByText('配置备份', { exact: true }).click();
    if (mode === 'download') {
      await page.evaluate(() => {
        window.showSaveFilePicker = undefined;
        navigator.clipboard.writeText = async text => { window.copied = text; };
      });
      const download = async (trigger = exportButton) => {
        const [file] = await Promise.all([page.waitForEvent('download'), trigger.click()]);
        const name = file.suggestedFilename();
        await message(name);
        assert.match(await status.innerText(), /已发起下载/);
        return { name, path: await file.path() };
      };
      const redacted = await download();
      assert.match(redacted.name, /^轮回乐园-全局配置-.+-无密钥\.json$/);
      checkConfig(await readFile(redacted.path, 'utf8'));
      await keys.check();
      await exportButton.click();
      await message('明文保存');
      await button('取消导出').click();
      await message('已取消导出');
      assert.ok(!(await keys.isChecked()));
      await keys.check();
      await exportButton.click();
      await message('明文保存');
      const full = await download(button('确认导出含密钥文件'));
      assert.match(full.name, /-含密钥\.json$/);
      checkConfig(await readFile(full.path, 'utf8'), true);
      assert.ok(!(await keys.isChecked()));
      await button('复制无密钥 JSON').click();
      await message('已复制');
      checkConfig(await page.evaluate(() => window.copied));
      await page.locator('.vm-actions input[type=file]').setInputFiles(redacted.path);
      await message(/已导入 \d+ 项配置/);
      assert.equal(downloads.length, 2);
    } else if (mode === 'blocked') {
      await page.evaluate(() => {
        window.showSaveFilePicker = undefined;
        document.addEventListener('click', e => {
          if (e.target.matches('a[download]')) { window.blocked = true; e.preventDefault(); }
        });
        navigator.clipboard.writeText = async () => { throw new DOMException('禁止', 'NotAllowedError'); };
      });
      await exportButton.click();
      await message('已发起下载');
      assert.ok(await page.evaluate(() => window.blocked));
      assert.doesNotMatch(await status.innerText(), /已保存至/);
      await button('复制无密钥 JSON').click();
      await message('请手动复制');
      const manual = page.getByLabel('手动复制无密钥 JSON');
      checkConfig(await manual.inputValue());
      assert.ok(await manual.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length));
      assert.equal(downloads.length, 0);
    } else if (mode === 'pending') {
      await page.evaluate(() => {
        window.showSaveFilePicker = () => new Promise(resolve => { window.finish = resolve; });
      });
      await exportButton.click();
      await message('正在导出全局配置');
      assert.ok(await button('复制无密钥 JSON').isEnabled());
      const [file] = await Promise.all([page.waitForEvent('download'), button('改用直接下载').click()]);
      await message(file.suggestedFilename());
      checkConfig(await readFile(await file.path(), 'utf8'));
      await page.evaluate(() => window.finish({ createWritable() { window.secondWrite = true; } }));
      assert.ok(await exportButton.isEnabled());
      assert.ok(!(await page.evaluate(() => window.secondWrite)));
      assert.equal(downloads.length, 1);
    } else {
      // 只替换系统对话框，后续写入、关闭和读取均使用 Chromium 文件句柄。
      await page.evaluate(() => {
        window.showSaveFilePicker = async ({ suggestedName }) => {
          if (!navigator.userActivation.isActive || !suggestedName.endsWith('.json')) throw Error('没有点击或文件名');
          const dir = await navigator.storage.getDirectory();
          return dir.getFileHandle('自选备份.json', { create: true });
        };
      });
      await exportButton.click();
      await message('已保存至 自选备份.json');
      checkConfig(await page.evaluate(async () => {
        const dir = await navigator.storage.getDirectory();
        const handle = await dir.getFileHandle('自选备份.json');
        return (await handle.getFile()).text();
      }));
      await page.evaluate(() => {
        window.showSaveFilePicker = async () => { throw new DOMException('取消', 'AbortError'); };
      });
      await exportButton.click();
      await message('已取消导出');
      await page.evaluate(() => {
        window.showSaveFilePicker = async () => ({ name: '未写完.json', createWritable: async () => ({
          write: async () => {}, close: async () => { throw Error('空间不足'); },
          abort: async () => { window.aborted = true; },
        }) });
      });
      await exportButton.click();
      await message('配置导出失败。空间不足');
      assert.ok(await page.evaluate(() => window.aborted));
      assert.equal(downloads.length, 0, '取消或写入失败时不能另行下载');
      await page.evaluate(() => {
        window.showSaveFilePicker = async () => { throw new DOMException('不支持选择器', 'SecurityError'); };
      });
      const [file] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
      await message(file.suggestedFilename());
      checkConfig(await readFile(await file.path(), 'utf8'));
      assert.equal(downloads.length, 1);
    }
    assert.deepEqual(errors, []);
    console.log('CONFIG EXPORT', mode, 'OK');
  } finally { await close(); }
}

run(scenario, ['picker', 'download', 'blocked', 'pending']).catch(error => { console.error(error); process.exitCode = 1; });
