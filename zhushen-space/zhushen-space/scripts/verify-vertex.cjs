// 用临时 RSA 密钥在真实浏览器里验证上传、签名、401 重试、重启和删除，不访问外部服务。
const { chromium } = require('playwright-core');
const { generateKeyPairSync, verify } = require('node:crypto');
const assert = require('node:assert/strict');
const origin = new URL(process.argv[2] || 'http://127.0.0.1:5267/').origin;
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = {
  type: 'service_account', project_id: 'example-project',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  client_email: 'vertex-reader@example-project.iam.gserviceaccount.com',
  token_uri: 'https://ignored.invalid/token',
};

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1250, height: 850 } });
    page.setDefaultTimeout(60000);
    const issues = [];
    let tokens = 0, models = 0;
    page.on('pageerror', error => issues.push(error.message.slice(0, 120)));
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      const body = req.postData() || '';
      const headers = req.headers();
      if (body.includes('PRIVATE KEY') || headers.authorization?.includes('vertex-local:')) issues.push('credential leaked');
      if (url.pathname.includes('/api/gw/vertex') || url.host === 'ignored.invalid') issues.push('unexpected route');
      if (url.origin === origin) return route.continue();
      if (url.href === 'https://oauth2.googleapis.com/token') {
        const [header, payload, signature] = new URLSearchParams(body).get('assertion').split('.');
        assert(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url')));
        assert.equal(JSON.parse(Buffer.from(payload, 'base64url')).iss, account.client_email);
        return route.fulfill({ json: { access_token: 'test-token-' + ++tokens, expires_in: 3600 } });
      }
      if (url.host.endsWith('aiplatform.googleapis.com')) {
        assert.equal(url.href, 'https://us-central1-aiplatform.googleapis.com/v1/projects/example-project/locations/us-central1/publishers/google/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
        assert.equal(headers.authorization, 'Bearer test-token-' + tokens);
        assert(JSON.parse(body).contents.length > 0);
        if (++models === 1) return route.fulfill({ status: 401, json: { error: 'expired' } });
        return route.fulfill({ contentType: 'text/event-stream',
          body: 'data: {"candidates":[{"content":{"parts":[{"text":"在的"}]},"finishReason":"STOP"}]}\n\n' });
      }
      if (headers.authorization?.includes('test-token-') || body.includes('assertion=')) issues.push('unexpected destination');
      return route.abort();
    });
    const click = async (label, within = page) => within.getByText(label, { exact: true }).first().click();
    const library = page.locator('#settings-api-library');
    const editor = library.locator('.api-editor');
    const enter = async () => {
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      await click('系统设置');
      await click('综合设置');
      await click('API 接口');
      await library.waitFor();
    };
    const test = async () => {
      await click('测试连接', editor);
      await editor.getByText('连接成功', { exact: true }).waitFor();
    };
    try {
      await enter();
      await click('添加 Vertex AI 直连', library);
      const file = editor.locator('input[type=file]');
      const upload = obj => file.setInputFiles({ name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(obj)) });
      await upload({ type: 'not_account' });
      await editor.getByRole('alert').waitFor();
      await upload(account);
      await editor.getByText(/已导入 ·/).waitFor();
      assert.equal(await editor.getByLabel('项目 ID').inputValue(), account.project_id);
      assert.equal(await editor.getByLabel('区域').inputValue(), 'global');
      await editor.getByLabel('区域').fill('us-central1');
      await editor.getByLabel('模型 ID').fill('gemini-2.5-flash');
      await test();
      assert.deepEqual([tokens, models], [2, 2]);
      await test();
      assert.deepEqual([tokens, models], [2, 3]);
      const persisted = await page.evaluate(() => JSON.stringify(localStorage));
      assert(!persisted.includes('PRIVATE KEY') && !persisted.includes('test-token-'));
      await enter();
      await library.locator('.api-summary').first().click();
      await editor.getByText(/已导入 ·/).waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await test();
      assert.deepEqual([tokens, models], [3, 4]);
      assert(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 2));
      await click('移除凭据', editor);
      await click('确认移除', editor);
      await editor.getByText('导入服务账号 JSON', { exact: true }).waitFor();
      assert(await editor.getByText('测试连接', { exact: true }).isDisabled());
      const count = await page.evaluate(async () => {
        const db = await new Promise(resolve => { const open = indexedDB.open('lunhui-vertex-accounts'); open.onsuccess = () => resolve(open.result); });
        return new Promise(resolve => { const read = db.transaction('accounts').objectStore('accounts').count(); read.onsuccess = () => resolve(read.result); });
      });
      assert.equal(count, 0);
      assert.deepEqual(issues, []);
      console.log('Vertex UI passed', { tokens, models, credentialsRemaining: count });
    } catch (e) {
      console.error('UI', (await page.locator('body').innerText()).slice(-800), issues);
      throw e;
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
