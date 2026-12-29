import type { SettlementReceipt } from './settlementAccounting';

export type PostedSettlement = SettlementReceipt & {
  plan: NonNullable<SettlementReceipt['plan']>;
};

/** 只依赖该楼结算时保留的快照。旧档和不完整的导入档继续走原来的文字面板。 */
function hasPlan(receipt?: SettlementReceipt): receipt is PostedSettlement {
  const p = receipt?.plan;
  return !!receipt && Array.isArray(receipt.actual) && Array.isArray(receipt.notes) && !!p &&
    typeof p.grade === 'string' && /^(?:S{1,3}|[A-E])$/.test(p.grade) && !!p.scores &&
    (p.currency === '乐园币' || p.currency === '灵魂钱币') &&
    [p.scores.source, p.scores.main, p.scores.side, p.scores.special].every(n => n === null || Number.isFinite(n)) &&
    [p.score, p.base, p.multiplier, p.amount, p.worldSource, p.mainDone, p.sideDone, p.hiddenDone, p.failed].every(Number.isFinite);
}

export function settlementPresentation(text: string, receipt?: SettlementReceipt) {
  if (!hasPlan(receipt)) return { text: settlementView(text, receipt), record: '', receipt: undefined };
  const panels: string[] = [];
  const prose = text.replace(/<世界结算>([\s\S]*?)<\/世界结算>/g, (_, inner: string) => {
    panels.push(inner.trim());
    return '\n';
  });
  return { text: prose.replace(/\n{3,}/g, '\n\n').trim(), record: panels.join('\n\n'), receipt };
}

// 金额直接取自前后档案的实收行，不用模型清单或计划金额推测到账。
export function actualLines(actual: string[]) {
  const balances: { name: string; change: string; balance?: string }[] = [];
  const other: string[] = [];
  for (const raw of actual) {
    const line = String(raw).trim();
    const m = /^(乐园币|灵魂钱币|普通属性点|真实属性点|黄金技能点|技能点|潜能点|等级|烙印等级)\s+([+＋−-]?[\d,]+)(?:[（(]现有\s*([\d,]+)[）)])?$/.exec(line);
    if (m) balances.push({ name: m[1], change: m[2], balance: m[3] });
    else if (line) other.push(line);
  }
  return { balances, other };
}

// 只处理显示副本。存档、查看原文、回放和后续校验仍使用未改动的原始回复。
export function settlementView(text: string, receipt?: SettlementReceipt): string {
  if (!text.includes('<世界结算>')) return text;
  return text.replace(/<世界结算>([\s\S]*?)<\/世界结算>/g, (_, inner: string) => {
    const lines = inner.replace(/\*/g, '').split(/\r?\n/).map(line => {
      const clean = line.trim().replace(/^#{1,6}\s+/, '');
      if (/^(?:[=＝─━—_-]+|[·•])$/.test(clean)) return '';
      if (receipt?.recoveryUnconfirmed && /恢复完成|治疗完毕|伤势已恢复|已完成恢复|已治愈|治疗完成|恢复至满|伤势恢复已启动|扣除.{0,8}治疗费/.test(clean))
        return '【恢复待核对】清算未另扣治疗费，实际伤势和生命值请见清算实收。';
      if (receipt?.companionUnconfirmed && /(?:队友|同伴|随从).{0,8}结算/.test(clean))
        return clean.replace(/[^。！？]*?(?:入账|记入档案|已发放|已到账|同步成长)[^。！？]*[。！？]?/g, '')+' 同伴成长请看下方逐人实收。';
      if (receipt && Number.isFinite(receipt.source) && /(?:回归前累计世界之源|世界之源清算|累计世界之源)/.test(clean)) {
        const given = /([\d.]+)\s*[%％]/.exec(clean);
        if (given && Number(given[1]) !== receipt.source)
          return '【以离场档案为准】世界之源 ' + receipt.source + '%，清单原报 ' + given[1] + '%。';
      }
      return clean;
    });
    return '<世界结算>\n' + lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n</世界结算>';
  });
}
