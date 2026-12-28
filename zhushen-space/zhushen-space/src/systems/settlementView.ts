import type { SettlementReceipt } from './settlementAccounting';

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
