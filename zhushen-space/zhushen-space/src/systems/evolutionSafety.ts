import { StateTransactionError } from './stateTransactionCore';

/** 空标签表示模型明确判定无变化，空回复、普通散文和半截指令不能算成功。 */
export function hasEvolutionOutput(text: string): boolean {
  return /<(state|upstore|edit|自述|原则底线|范例台词|小传)(?:\s[^>]*)?>[\s\S]*?<\/\1>/i.test(text)
    || /<(state|upstore|edit)\s*\/>/i.test(text);
}

function transient(error: unknown): boolean {
  if (!(error instanceof Error) || error.name === 'AbortError') return false;
  const code = /(?:HTTP\s*|上游错误\s*|上游限流\s*)(\d{3})\b/i.exec(error.message);
  if (code) return /^(408|425|429|5\d\d)$/.test(code[1]);
  return error.name === 'TimeoutError' || /网络|超时|连接中断|连接失败|failed to fetch|network|timeout|offline|ECONNRESET/i.test(error.message);
}

/** 每次 await 后再次核对回合。取消和永久错误不得重启整条模型路由。 */
export async function retryNpcEvolution(
  run: () => Promise<string>, retries: number, isCurrent: () => boolean,
): Promise<string> {
  const limit = Number.isSafeInteger(retries) ? Math.max(0, retries) : 0;
  for (let i = 0; isCurrent(); i++) {
    try {
      const reply = await run();
      if (!isCurrent()) break;
      if (!hasEvolutionOutput(reply)) throw new Error('未收到完整的 NPC 更新指令');
      return reply;
    } catch (e) {
      if (!isCurrent()) break;
      if (i >= limit || !transient(e)) throw e;
    }
  }
  throw new DOMException('本轮 NPC 更新已停止或过期', 'AbortError');
}

/** 普通请求失败只影响一个目标。写入失败则停止派发，等待在途请求退出后再交给回合屏障。 */
export async function runNpcQueue(
  ids: string[], size: number, isCurrent: () => boolean, run: (id: string, mayWrite: () => boolean) => Promise<void>,
) {
  const failed: string[] = [];
  let failure: StateTransactionError | undefined;
  const mayWrite = () => !failure && isCurrent();
  let next = 0;
  let success = 0;
  async function worker() {
    while (mayWrite() && next < ids.length) {
      const id = ids[next++];
      try {
        await run(id, mayWrite);
        if (mayWrite()) success++;
      } catch (error) {
        if (error instanceof StateTransactionError) failure ??= error;
        else if (mayWrite()) failed.push(id);
      }
    }
  }
  const count = Math.min(ids.length, Number.isSafeInteger(size) && size > 0 ? size : 1);
  await Promise.all(Array.from({ length: count }, worker));
  if (failure) throw failure;
  return { success, failed };
}
