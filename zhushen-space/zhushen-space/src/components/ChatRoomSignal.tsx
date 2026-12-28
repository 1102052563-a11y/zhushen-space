import { FiClock, FiGlobe, FiUsers } from 'react-icons/fi';
import type { PresenceStats } from '../systems/presence';

/** 累计在线时长的紧凑格式（天/时/分）。 */
function fmtShort(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}天${h}时`;
  if (h > 0) return `${h}时${m}分`;
  return `${m}分`;
}
const CN_NAME: Record<string, string> = {
  CN: '中国', JP: '日本', US: '美国', HK: '香港', TW: '台湾', KR: '韩国', SG: '新加坡', MO: '澳门',
  GB: '英国', DE: '德国', FR: '法国', CA: '加拿大', AU: '澳大利亚', RU: '俄罗斯', NL: '荷兰',
  MY: '马来西亚', TH: '泰国', VN: '越南', ID: '印尼', PH: '菲律宾', IN: '印度', BR: '巴西',
  IT: '意大利', ES: '西班牙', PT: '葡萄牙', PL: '波兰', SE: '瑞典', NO: '挪威', FI: '芬兰', DK: '丹麦',
  CH: '瑞士', AT: '奥地利', BE: '比利时', IE: '爱尔兰', NZ: '新西兰', MX: '墨西哥', AR: '阿根廷',
  TR: '土耳其', SA: '沙特', AE: '阿联酋', IL: '以色列', UA: '乌克兰', KZ: '哈萨克', MN: '蒙古',
  PK: '巴基斯坦', BD: '孟加拉', LK: '斯里兰卡', MM: '缅甸', KH: '柬埔寨', LA: '老挝', NP: '尼泊尔',
  ZA: '南非', CZ: '捷克', HU: '匈牙利', RO: '罗马尼亚', GR: '希腊',
};
/** 2 位国家码 → 中文名（缺省回退码本身；空/XX → 未知）。 */
function countryName(code: string): string {
  const cc = (code || '').toUpperCase();
  return CN_NAME[cc] || (cc && cc !== 'XX' ? cc : '未知');
}

/* 登录页的通讯星图仅作装饰，统计数字与地区始终来自现有在线接口。 */
export function SignalMap() {
  return (
    <svg className="cr-map" viewBox="0 0 360 208" aria-hidden="true" fill="none" stroke="currentColor">
      <defs>
        <radialGradient id="cr-sphere" cx=".63" cy=".25" r=".77">
          <stop stopColor="currentColor" stopOpacity=".24" />
          <stop offset=".79" stopColor="currentColor" stopOpacity=".025" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".13" />
        </radialGradient>
      </defs>
      <g transform="translate(180 104)">
        <g opacity=".36">
          <circle r="98" strokeDasharray="1 5.16" strokeWidth="3" />
          <circle r="89" strokeDasharray="74 7 1 5 2 51" />
          <path d="M-164 0h83M81 0h83M-145-4v8m290 0v-8M-120-4v8m240 0v-8" />
        </g>
        <g transform="rotate(-18)">
          <circle r="71" opacity=".8" fill="url(#cr-sphere)" />
          <g opacity=".36" strokeWidth=".9">
            <ellipse rx="32" ry="71" />
            <ellipse rx="58" ry="71" />
            <path d="M0-71V71M-71 0C-44 26 44 26 71 0M-71 0C-44-26 44-26 71 0M-62-34Q0-3 62-34M-62 34Q0 65 62 34M-45-55Q0-38 45-55M-45 55Q0 74 45 55"/>
          </g>
          <ellipse rx="137" ry="28" strokeDasharray="302 142 66 75" opacity=".7" />
          <ellipse rx="113" ry="38" transform="rotate(54)" strokeDasharray="194 70 38 14" opacity=".46" />
        </g>
        <path d="M-68 16Q-31-71 21-33T66 25M-45-38Q-26 8 36 37L21-33M-68 16Q-10 51 21-33" strokeWidth="1.3" opacity=".8" />
        {[[21,-33],[-68,16],[-45,-38],[36,37],[66,25],[-111,19],[110,-55],[93,44]].map(([x,y]) =>
          <g key={x} transform={`translate(${x} ${y})`}><circle r="6" opacity=".4" /><circle r="2.7" fill="currentColor" /></g>
        )}
        <path d="m21-47 2 12 12 2-12 2-2 12-2-12-12-2 12-2z" fill="currentColor" />
      </g>
    </svg>
  );
}

export function ServerPresence({ stats }: { stats: PresenceStats | null }) {
  if (!stats) return null;
  return (
    <section className="cr-presence" aria-label="全服统计">
      <div className="cr-counts">
        <span title="按 IP 去重，含未登录的玩家"><FiUsers aria-hidden="true" />全服在玩 <b>{stats.online}</b></span>
        <span title="所有已登录玩家的游玩总时长"><FiClock aria-hidden="true" />累计在线 <b>{fmtShort(stats.total)}</b></span>
      </div>
      {!!stats.byCountry?.length && (
        <div className="cr-regions" tabIndex={0} aria-label="在玩地区分布">
          <FiGlobe aria-hidden="true" />
          {stats.byCountry.map(c => <span key={c.country}>{countryName(c.country)} <b>{c.n}</b></span>)}
        </div>
      )}
    </section>
  );
}
