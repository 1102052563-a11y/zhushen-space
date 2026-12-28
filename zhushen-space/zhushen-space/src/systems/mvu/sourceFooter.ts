// 只读公示。原始回合、正文和变量原件仍留在记录里，不能从脚注创建一条变量操作。
const claim = /^\s*本回合获得\s*[:：]\s*([^|｜<>\r\n]{1,512})[|｜]\s*当前世界之源\s*[:：]\s*(\d{1,3}(?:\.\d)?)\s*[%％]\s*(?:[（(]\s*[=＝]?\s*上回合(?:累计)?\s*(\d{1,3}(?:\.\d)?)\s*[%％]\s*[+＋]\s*本回合\s*(\d{1,3}(?:\.\d)?)\s*[%％]\s*[）)])?\s*$/;
const tenth = (v: string) => Math.round(Number(v) * 10);
export function sourceClaim(body: string) {
  const m = claim.exec(body);
  if (!m) return;
  const total = Number(m[2]);
  const detail = m[1].trim();
  const gains = [...detail.matchAll(/[+＋]\s*(\d{1,3}(?:\.\d)?)\s*[%％]/g)].reduce((v, x) => v + tenth(x[1]), 0);
  if (m[3] && (tenth(m[3]) + tenth(m[4]) !== tenth(m[2]) || tenth(m[4]) !== gains)) return;
  return { total, detail, gains };
}

// 部分合并请求严格依照世界书，把公示留在完整更新块之后。只在边界、分项和累计值均清晰时分读。
export function splitSourceFooter(original: string) {
  const tail = /(<\/UpdateVariable>)\s*<世界之源>([^<>\r\n]{1,800})<\/世界之源>$/.exec(original);
  if (!tail || original.indexOf('<世界之源>') < tail.index) return;
  const info = sourceClaim(tail[2]);
  if (!info) return;
  const { detail, total, gains } = info;
  const zero = /^[+＋]?0(?:\.0)?[%％]\s*(?:[（(](?:无对应(?:结算)?事件|无击杀|无新增|无变化|无结算|本回合无击杀)[）)])?$/.test(detail);
  if (!zero) {
    const labeled = /^[\p{Script=Han}a-zA-Z\d·「」《》（）()、，,：: “”。\-]{1,128}[=＝]\s*[+＋]\s*\d{1,3}(?:\.\d)?[%％]$/u;
    if (gains <= 0 || gains > Math.round(total * 10) ||
        !detail.split(/[、；;](?=[^（）()、；;]*[=＝])/).every(item => labeled.test(item.trim()))) return;
  }
  return { code: original.slice(0, tail.index + tail[1].length), zero };
}
