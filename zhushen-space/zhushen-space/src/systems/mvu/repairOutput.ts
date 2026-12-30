import { readMvuEnvelope } from './envelope';
import { publicMvuOperation } from './publicPaths';
import type { MvuIssue } from './settlementGroups';

// 只生成展示和复制用的文本。原楼代码仍保留待核对项及原下标，供下次逐组修复。
export function repairOutput(code: string, issues: readonly MvuIssue[] = []) {
  try {
    const { patch } = readMvuEnvelope(code, 'separate');
    if (!Array.isArray(patch)) return;
    const pending = new Set(issues.flatMap(issue => issue.indices ?? []));
    const rows = patch.flatMap((op, i) => {
      if (pending.has(i)) return [];
      const visible = op && typeof op === 'object' && !Array.isArray(op) ? publicMvuOperation(op) : op;
      return ['  ' + JSON.stringify(visible)];
    });
    if (!rows.length) return;
    return '<UpdateVariable>\n<Analysis>已合并原有操作与本次修正</Analysis>\n<JSONPatch>\n[\n' +
      rows.join(',\n') + '\n]\n</JSONPatch>\n</UpdateVariable>';
  } catch { /* 旧档不能可靠解析时，保留原有查看方式。 */ }
}
