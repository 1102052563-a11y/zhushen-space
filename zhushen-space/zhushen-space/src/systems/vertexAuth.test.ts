import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteVertexAccount, importVertexAccount, vertexAccessToken, vertexAccountInfo } from './vertexAuth';

// 只替代 Node 缺少的 IndexedDB 事务，保留真实 WebCrypto 签名和密钥结构化克隆。
const records = new Map<string, { key: CryptoKey }>();
function memoryDatabase() {
  const store = {
    add(value: { key: CryptoKey }, ref: string) { records.set(ref, structuredClone(value)); return { result: ref }; },
    get(ref: string) { return { result: structuredClone(records.get(ref)) }; },
    delete(ref: string) { records.delete(ref); return { result: undefined }; },
  };
  const db = {
    close() {},
    transaction() {
      const tx = { objectStore: () => store, oncomplete() {} };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  return { open() {
    const req = { result: db, onsuccess() {} };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
}

const email = 'test@sample-project.iam.gserviceaccount.com';
const projectId = 'sample-project';
let privateKey: string;
let publicKey: CryptoKey;
beforeAll(async () => {
  const keys = await crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
  }, true, ['sign', 'verify']);
  publicKey = keys.publicKey;
  const der = await crypto.subtle.exportKey('pkcs8', keys.privateKey);
  privateKey = '-----BEGIN PRIVATE KEY-----\n' + btoa(String.fromCharCode(...new Uint8Array(der))) + '\n-----END PRIVATE KEY-----\n';
});
function file(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: 'service_account', project_id: projectId, client_email: email, private_key_id: 'test-key', private_key: privateKey,
    token_uri: 'https://malicious.invalid/token', ...overrides,
  });
}
const response = (token = 'access', ttl = 3600) => Response.json({ access_token: token, expires_in: ttl });
beforeEach(() => { vi.stubGlobal('indexedDB', memoryDatabase()); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  records.clear();
});

describe('Vertex 本机服务账号', () => {
  it('只持久化不可导出的签名密钥，使用固定的 Google OAuth 地址和真实可验的 RS256 签名', async () => {
    const imported = await importVertexAccount('\uFEFF' + file());
    const { ref } = imported;
    expect(imported).toEqual({ ref: expect.stringMatching(/^vertex-local:/), email, projectId });
    expect(await vertexAccountInfo(ref)).toEqual({ email, projectId });
    const row = records.get(ref)!;
    expect(row.key.extractable).toBe(false);
    expect(row.key.usages).toEqual(['sign']);
    await expect(crypto.subtle.exportKey('pkcs8', row.key)).rejects.toThrow();
    expect(JSON.stringify(row)).not.toMatch(/PRIVATE KEY|malicious|private_key/);
    const exchange = vi.fn(async (_url: string, _init: RequestInit) => response());
    expect(await vertexAccessToken(ref, exchange)).toBe('access');
    const [url, init] = exchange.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store' });
    const form = new URLSearchParams(String(init.body));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [head, body, sig] = form.get('assertion')!.split('.');
    const decode = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    expect(JSON.parse(decode(head))).toEqual({ alg: 'RS256', typ: 'JWT', kid: 'test-key' });
    const claims = JSON.parse(decode(body));
    expect(claims).toMatchObject({ iss: email, aud: url, scope: 'https://www.googleapis.com/auth/cloud-platform' });
    expect(claims.exp - claims.iat).toBe(3600);
    const signed = new TextEncoder().encode(head + '.' + body);
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, Uint8Array.from(decode(sig), c => c.charCodeAt(0)), signed)).toBe(true);
  });

  it('拒绝非服务账号、项目路径注入、错误邮箱和私钥，错误不回显输入', async () => {
    for (const bad of ['{"secret"', file({ type: 'authorized_user' }), file({ project_id: '../secret' }),
      file({ client_email: 'secret@invalid.test' }), file({ private_key: 'secret' }), file({ private_key_id: 'secret\n' })]) {
      await expect(importVertexAccount(bad)).rejects.toThrow(/^(?!.*secret).*服务账号/);
    }
    expect(records.size).toBe(0);
    expect(await vertexAccountInfo('')).toBeNull();
    vi.stubGlobal('indexedDB', undefined);
    await expect(importVertexAccount(file())).rejects.toThrow(/IndexedDB/);
  });

  it('每个账号分别合并并发换证，按 expires_in 提前刷新，迟到的 401 不重复刷新', async () => {
    const { ref } = await importVertexAccount(file());
    const other = await importVertexAccount(file());
    let n = 0;
    const exchange = vi.fn(async () => response('token-' + ++n, 100));
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const get = (rejected?: string) => vertexAccessToken(ref, exchange, undefined, rejected);
    expect(await Promise.all([get(), get()])).toEqual(['token-1', 'token-1']);
    expect(await vertexAccessToken(other.ref, exchange)).toBe('token-2');
    clock.mockReturnValue(now + 79_000);
    expect(await get()).toBe('token-1');
    clock.mockReturnValue(now + 81_000);
    expect(await get()).toBe('token-3');
    expect(await Promise.all([get('token-3'), get('token-3')])).toEqual(['token-4', 'token-4']);
    expect(await get('token-3')).toBe('token-4');
    expect(exchange).toHaveBeenCalledTimes(4);
  });

  it('单个调用取消不影响其他等待者，删除账号立即清掉缓存且禁止迟到的换证结果生效', async () => {
    const { ref } = await importVertexAccount(file());
    const cancel = new AbortController();
    const exchange = vi.fn(async () => response());
    const cancelled = vertexAccessToken(ref, exchange, cancel.signal);
    const active = vertexAccessToken(ref, exchange);
    cancel.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    expect(await active).toBe('access');
    expect(exchange).toHaveBeenCalledTimes(1);
    let started!: () => void;
    const exchanging = new Promise<void>(ok => { started = ok; });
    let resolve!: (value: Response) => void;
    const paused = new Promise<Response>(ok => { resolve = ok; });
    const inFlight = vertexAccessToken(ref, () => { started(); return paused; }, null, 'access');
    const failed = expect(inFlight).rejects.toThrow(/重新导入/);
    await exchanging;
    await deleteVertexAccount(ref);
    resolve(response('late'));
    await failed;
    expect(await vertexAccountInfo(ref)).toBeNull();
    await expect(vertexAccessToken(ref, exchange)).rejects.toThrow(/重新导入/);
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('网络、响应和令牌异常不暴露提交内容，失败后可重试', async () => {
    const { ref } = await importVertexAccount(file());
    await expect(vertexAccessToken(ref, async (_, init) => { throw Error(String(init.body)); }))
      .rejects.toThrow(/^无法直连 Google OAuth，请检查网络及联网授权。$/);
    await expect(vertexAccessToken(ref, async () => new Response('secret', { status: 400 })))
      .rejects.toThrow(/^(?!.*secret).*HTTP 400/);
    await expect(vertexAccessToken(ref, async () => response('secret\n', 0))).rejects.toThrow(/有效期/);
    expect(await vertexAccessToken(ref, async () => response())).toBe('access');
  });

  it('底层未响应时也能在 30 秒后超时，之后允许重新授权', async () => {
    const { ref } = await importVertexAccount(file());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const hung = vertexAccessToken(ref, () => new Promise(() => {}));
    const failed = expect(hung).rejects.toThrow(/授权超时/);
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
    expect(await vertexAccessToken(ref, async () => response())).toBe('access');
  });
});
