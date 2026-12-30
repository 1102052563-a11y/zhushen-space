import { reportGenerationReview, validateGeneration } from './generationDiagnostics';

// 用本次生成的新对象定位回复。相同配方、同名物品和重新生成都不会复用上次请求号。
const origins = new WeakMap<object, number>();

export function trackProduct(product: object, source: number | object | undefined) {
  const traceId = typeof source === 'object' ? origins.get(source) : source;
  if (traceId) origins.set(product, traceId);
}

// 区分生成、预览与最终写入。只接收业务层拼出的简短事实，记录失败不能影响扣费或结算。
export function reviewProduct(ref: number | object | undefined, ...facts: string[]) {
  const id = typeof ref === 'object' ? origins.get(ref) : ref;
  if (!id) return;
  try { reportGenerationReview(id, facts); } catch { /* 诊断与游戏事务独立 */ }
}

export function validateProduct<T>(response: Parameters<typeof validateGeneration>[0], failed: string, parse: (content: string) => T): T {
  try { return validateGeneration(response, parse); }
  catch (error) {
    reviewProduct(response.traceId, failed);
    throw error;
  }
}
