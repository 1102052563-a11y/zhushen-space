/* 只读取本地状态与最近回合的诊断，不发请求。 */
import { resolveApiChain, useSettings, type ApiConfig } from '../store/settingsStore';
import { isMvuMode } from '../store/variableMode';
import { useTurnReport } from '../store/turnReportStore';
import { runWatchdogs } from './ledger/watchdog';
import { resolveMvuApiChain } from './mvu/api';

export interface HealthRow { level: 'ok' | 'warn' | 'bad'; icon: string; title: string; text: string; canRepair?: boolean }

/** 最近 N 条回合报告（诊断窗口）。 */
const RECENT_N = 10;

/** 收集最近的状态与物品指令失败明细。 */
export function collectRecentFailures(): string[] {
  const out: string[] = [];
  try {
    for (const r of useTurnReport.getState().records.slice(-RECENT_N)) {
      out.push(...r.stateFailed, ...r.itemRejected);
    }
  } catch { /* */ }
  return out;
}

export interface FailureBucket { bucket: 'api' | 'format' | 'apply' | 'other'; label: string; count: number; hint: string; example: string }

/** 按特征词把失败明细分桶，各给一句行动指引。 */
export function classifyFailures(errs: string[]): FailureBucket[] {
  const defs: { bucket: FailureBucket['bucket']; label: string; re: RegExp; hint: string }[] = [
    { bucket: 'api',    label: 'API 连接',  re: /超时|timeout|abort|401|403|429|5\d\d|网络|连接|fetch|接口.*(失败|错误)|ECONN/i,
      hint: '指向接口连接/配额问题——检查对应功能的接口路由、密钥与模型名（设置→API / 接口路由）。' },
    { bucket: 'format', label: '输出格式', re: /解析|JSON|格式|数据无效|参数无效|引号|逗号/i,
      hint: '请检查返回指令的字段名、编号和参数格式。' },
    { bucket: 'apply',  label: '指令被拦', re: /未命中|被拒|锁定|不可变|白名单|阈值/i,
      hint: '请核对角色编号、物品数量及字段锁定状态。' },
  ];
  const hit: Record<string, { count: number; example: string }> = {};
  for (const e of errs) {
    const s = String(e ?? '');
    const d = defs.find((x) => x.re.test(s));
    const key = d?.bucket ?? 'other';
    if (!hit[key]) hit[key] = { count: 0, example: s };
    hit[key].count++;
  }
  const out: FailureBucket[] = [];
  for (const d of defs) {
    const h = hit[d.bucket];
    if (h) out.push({ bucket: d.bucket, label: d.label, count: h.count, hint: d.hint, example: h.example.slice(0, 90) });
  }
  if (hit.other) out.push({ bucket: 'other', label: '其他', count: hit.other.count, hint: '可在下方展开最近记录，核对本轮变更。', example: hit.other.example.slice(0, 90) });
  return out.sort((a, b) => b.count - a.count);
}

function apiHealth(title: string, api: ApiConfig | undefined, location: string): HealthRow {
  if (!api?.baseUrl || !api.apiKey) {
    return { level: 'bad', icon: '🔌', title, text: `缺少接口地址或密钥，请在设置中打开「${location}」配置接口。` };
  }
  return { level: 'ok', icon: '🔌', title, text: `已配置${api.modelId ? `（${api.modelId}）` : '（未填模型名·部分服务会拒绝）'}。` };
}

/** 聚合健康行（绿/琥珀/红 + 行动指引）。读当前各 store 现算，无缓存。 */
export function buildHealthRows(): HealthRow[] {
  const rows: HealthRow[] = [];

  // ① 按普通单机回合的实际路由检查。合并生成时只需要一条接口。
  try {
    const ss = useSettings.getState();
    const mvu = isMvuMode();
    if (!mvu || ss.mvuSeparate) {
      rows.push(apiHealth('正文接口', resolveApiChain('text', ss.textUseSharedApi ? ss.api : ss.textApi)[0], '正文生成'));
    }
    if (mvu) {
      rows.push(apiHealth(ss.mvuSeparate ? 'MVU 接口' : '正文与 MVU 接口', resolveMvuApiChain()[0],
        ss.mvuUseSharedApi ? '正文生成' : '综合设置 → 演化调度 → MVU API 接口'));
    }
  } catch { /* */ }

  // ② <state> 状态指令
  try {
    const recent = useTurnReport.getState().records.slice(-RECENT_N);
    const failed = recent.flatMap((r) => r.stateFailed);
    const applied = recent.reduce((n, r) => n + r.stateApplied, 0);
    if (failed.length) {
      rows.push({ level: 'warn', icon: '📥', title: '状态指令', text: `最近 ${failed.length} 条 <state> 未生效（常见：键名写错 / 编号不在在场白名单）。首条：${failed[0].slice(0, 80)}` });
    } else {
      rows.push({ level: 'ok', icon: '📥', title: '状态指令', text: recent.length ? `正常（最近应用 ${applied} 条）。` : '本次会话暂无状态更新。' });
    }
  } catch { /* */ }

  // ③ 数据一致性（看门狗：漂移/幽灵/双计/槽冲突）
  try {
    const bad = runWatchdogs().filter((r) => r.violations.length > 0);
    if (bad.length) {
      rows.push({ level: 'warn', icon: '🛡', title: '一致性', canRepair: true, text: bad.map((r) => `【${r.domain}】${r.violations[0]}`).join('。').slice(0, 140) });
    } else {
      rows.push({ level: 'ok', icon: '🛡', title: '一致性', text: '货币 / 物品 / NPC 看门狗一致（无漂移 · 无幽灵 · 无双计 · 无槽冲突）。' });
    }
  } catch { /* */ }

  return rows;
}
