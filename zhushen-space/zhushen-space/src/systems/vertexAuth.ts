// 服务账号仅在本机使用。配置里只保存随机引用，IndexedDB 只保存不可导出的签名密钥和必要元数据。
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const RSA = 'RSASSA-PKCS1-v1_5';
const LOCAL_REF = /^vertex-local:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const MISSING = '本机没有这个 Vertex 服务账号，请重新导入 JSON。';
const STORAGE_ERROR = '无法读写本机 Vertex 密钥库，请检查浏览器是否支持 IndexedDB 保存密钥并允许本地存储。';

type AccountInfo = { projectId: string; email: string };
type Account = AccountInfo & { keyId?: string; key: CryptoKey };
type Exchange = (url: string, init: RequestInit) => Promise<Response>;

// 独立数据库，不随游戏存档、设置导出或云同步。事务提交后才报告写入成功。
async function accountStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('lunhui-vertex-accounts', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('accounts');
      open.onerror = () => reject();
      open.onsuccess = () => resolve(open.result);
      open.onblocked = () => {
        open.onsuccess = () => open.result.close();
        reject();
      };
    });
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction('accounts', mode);
        tx.onabort = () => reject();
        const request = run(tx.objectStore('accounts'));
        tx.oncomplete = () => resolve(request.result);
      });
    } finally {
      db.close();
    }
  } catch {
    throw Error(STORAGE_ERROR);
  }
}

async function readAccount(ref: string): Promise<Account | undefined> {
  if (!LOCAL_REF.test(ref)) return;
  const account = await accountStore<Account | undefined>('readonly', store => store.get(ref));
  if (account && (account.key?.type !== 'private' || account.key.extractable !== false || !account.key.usages?.includes('sign'))) {
    throw Error(STORAGE_ERROR);
  }
  return account;
}

export async function vertexAccountInfo(ref: string): Promise<AccountInfo | null> {
  const account = await readAccount(ref);
  return account ? { projectId: account.projectId, email: account.email } : null;
}

export async function importVertexAccount(json: string): Promise<AccountInfo & { ref: string }> {
  if (json.length > 65536) throw Error('服务账号 JSON 文件过大，请选择 Google Cloud 下载的密钥文件。');
  let data: Record<string, unknown>;
  try { data = JSON.parse(json.trim()); }
  catch { throw Error('无法解析服务账号 JSON，请选择完整的密钥文件。'); }
  if (data?.type !== 'service_account') throw Error('请选择 Google Cloud 服务账号 JSON（type 为 service_account）。');
  const { project_id: projectId, client_email: email, private_key: pem, private_key_id: keyId } = data;
  if (typeof projectId !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) {
    throw Error('服务账号缺少有效的项目 ID（project_id）。');
  }
  if (typeof email !== 'string' || email.length > 254 || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.gserviceaccount\.com$/i.test(email)) {
    throw Error('服务账号缺少有效的邮箱（client_email）。');
  }
  if (keyId !== undefined && (typeof keyId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(keyId))) {
    throw Error('服务账号的密钥 ID（private_key_id）无效。');
  }
  if (!globalThis.crypto?.subtle || !crypto.randomUUID) throw Error('Vertex 直连需要安全环境，请使用 HTTPS、localhost 或新版客户端。');
  const encoded = typeof pem === 'string' && /^-----BEGIN PRIVATE KEY-----([A-Za-z0-9+/=\r\n]+)-----END PRIVATE KEY-----$/.exec(pem.trim());
  if (!encoded) throw Error('服务账号缺少有效的 PKCS#8 私钥（private_key）。');
  let key: CryptoKey;
  try {
    const der = Uint8Array.from(atob(encoded[1]), c => c.charCodeAt(0));
    try {
      key = await crypto.subtle.importKey('pkcs8', der, { name: RSA, hash: 'SHA-256' }, false, ['sign']);
    } finally {
      der.fill(0);
    }
    if ((key.algorithm as RsaKeyAlgorithm).modulusLength < 2048) throw Error();
  } catch {
    throw Error('无法导入服务账号私钥，请使用完整的 Google Cloud RSA 密钥文件。');
  }
  const ref = 'vertex-local:' + crypto.randomUUID();
  const account: Account = { projectId, email, keyId, key };
  await accountStore('readwrite', store => store.add(account, ref));
  return { ref, projectId, email };
}

const utf8 = new TextEncoder();
function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// https://developers.google.com/identity/protocols/oauth2/service-account
// 不使用 JSON 提供的 token_uri 等地址，不允许浏览器跟随重定向或携带 Cookie。
async function renew(ref: string, exchange: Exchange, signal: AbortSignal) {
  const account = await readAccount(ref);
  if (!account) throw Error(MISSING);
  const now = Date.now();
  const iat = Math.floor(now / 1000);
  const header = { alg: 'RS256', typ: 'JWT', kid: account.keyId };
  const claims = { iss: account.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 };
  const jwt = [header, claims].map(part => base64url(utf8.encode(JSON.stringify(part)))).join('.');
  const signature = await crypto.subtle.sign(RSA, account.key, utf8.encode(jwt))
    .catch(() => { throw Error('Vertex 本地签名失败，请重新导入服务账号 JSON。'); });
  if (signal.aborted) throw signal.reason;
  let response: Response;
  try {
    response = await exchange(TOKEN_URL, {
      method: 'POST', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt + '.' + base64url(new Uint8Array(signature)),
      }).toString(),
    });
  } catch {
    // 网络层异常和服务端错误体可能含请求内容，禁止原样转发到诊断日志。
    throw Error('无法直连 Google OAuth，请检查网络及联网授权。');
  }
  if (!response.ok || response.redirected) {
    throw Error(`Google OAuth 授权失败（HTTP ${response.status}），请检查服务账号、密钥状态和设备时间。`);
  }
  const data = await response.json().catch(() => null);
  const ttl = data?.expires_in;
  if (typeof data?.access_token !== 'string' || !/^[\x21-\x7e]+$/.test(data.access_token) ||
      !Number.isFinite(ttl) || ttl <= 0) throw Error('Google OAuth 返回的访问令牌或有效期无效。');
  const lifetime = Math.min(ttl, 3600) * 1000;
  return { token: data.access_token as string, refreshAt: now + lifetime - Math.min(300_000, lifetime / 5) };
}

type Session = {
  cached?: Awaited<ReturnType<typeof renew>>;
  pending?: Promise<string>;
  controller?: AbortController;
};
const sessions = new Map<string, Session>();

// 调用方只取消自己的等待，不中断同一账号的其他请求。
function waitFor<T>(pending: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return pending;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException('已取消', 'AbortError'));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export async function vertexAccessToken(ref: string, exchange: Exchange, signal?: AbortSignal | null, rejectedToken?: string): Promise<string> {
  if (signal?.aborted) throw signal.reason ?? new DOMException('已取消', 'AbortError');
  if (!LOCAL_REF.test(ref)) throw Error(MISSING);
  const session: Session = sessions.get(ref) ?? {};
  // 迟到的 401 只能使它实际使用的旧令牌失效。
  if (session.cached && session.cached.token !== rejectedToken && Date.now() < session.cached.refreshAt) {
    return session.cached.token;
  }
  if (!session.pending) {
    sessions.set(ref, session);
    session.cached = undefined;
    const controller = new AbortController();
    session.controller = controller;
    const timer = setTimeout(() => controller.abort(Error('Vertex 授权超时，请检查网络后重试。')), 30_000);
    session.pending = waitFor(renew(ref, exchange, controller.signal), controller.signal)
      .then(result => {
        if (sessions.get(ref) !== session) throw Error(MISSING);
        session.cached = result;
        return result.token;
      })
      .finally(() => {
        clearTimeout(timer);
        session.pending = undefined;
        session.controller = undefined;
        if (!session.cached && sessions.get(ref) === session) sessions.delete(ref);
      });
  }
  return waitFor(session.pending, signal);
}

export async function deleteVertexAccount(ref: string): Promise<void> {
  if (!LOCAL_REF.test(ref)) return;
  const invalidate = () => {
    sessions.get(ref)?.controller?.abort(Error(MISSING));
    sessions.delete(ref);
  };
  invalidate();
  try { await accountStore('readwrite', store => store.delete(ref)); }
  finally { invalidate(); }
}
