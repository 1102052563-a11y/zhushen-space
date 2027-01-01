import { isLockedKey, lkPlayerField } from '../store/lockStore';
import { usePlayer } from '../store/playerStore';
import { attrCapForTier } from './derivedStats';

const descriptions = { 外观: 'appearance', 状态: 'status', 位置: 'location', 地点: 'location' } as const;

/** 有些回复在奖励指令之后另附纯人物状态。只合并无重叠的描述字段，
 * 不能把第二份奖励、未知指令、残缺块或同名覆盖混进合法的结算。 */
export function mergeReturnDescription(text:string) {
  if (!text.includes('<世界结算>') || text.match(/<\/?state>/gi)?.length!==4) return text;
  const parts=[...text.matchAll(/<state>([\s\S]*?)<\/state>/gi)];
  if (parts.length!==2) return text;
  const [pay,extra]=parts;
  if (pay.index!<text.indexOf('</世界结算>') || /[<>]/.test(pay[1]+extra[1])) return text;
  const lines=extra[1].split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if (!lines.length || lines.length>3) return text;
  const seen=new Set<string>();
  for (const line of lines) {
    const m=/^character\.B1\.(location|status|appearance)\s*=\s*"[^"\\<>=]*"$/.exec(line);
    if (!m || seen.has(m[1]) || new RegExp('B1\\.'+m[1]+'\\b').test(pay[1]) ||
        /(?:位置|地点|状态|外观)\s*=/.test(pay[1])) return text;
    seen.add(m[1]);
  }
  return text.slice(0,pay.index)+'<state>'+pay[1].trimEnd()+'\n'+lines.join('\n')+'\n</state>'+
    text.slice(pay.index!+pay[0].length,extra.index)+text.slice(extra.index!+extra[0].length);
}

/** 仅供已校验的结算卡入账使用。原始回复、显示文本及普通回合不经过这份转换。 */
export function normalizeSettlementState(text: string): string {
  if (!/<世界结算>[\s\S]+?<\/世界结算>/.test(text) || /<system-warning\b/i.test(text) ||
      text.match(/<\/?state>/gi)?.length !== 2) return text;
  return text.replace(/(<state>)([\s\S]*?)(<\/state>)/i, (_, open: string, body: string, close: string) => {
    const p = usePlayer.getState().profile;
    const canonical = new Set<string>();
    for (const [, key] of text.matchAll(/\bcharacter\.B1\.(attrPoints|realAttrPoints|identity\.brandLevel|appearance|status|location|worldSource)\s*[-+]?=/g)) {
      canonical.add(key);
    }
    const converted = new Map<string, Set<string>>();
    for (const row of body.split(/\r?\n/)) {
      const key = /^\s*(?:currency\.)?(乐园币|灵魂钱币|技能点|黄金技能点)\s*\+=/.exec(row)?.[1];
      if (key) canonical.add(key);
    }
    const rows = body.split(/\r?\n/);
    function add(key: string, command: string) {
      if (!converted.has(key)) converted.set(key, new Set());
      converted.get(key)!.add(command);
      return key;
    }
    function alias(row: string) {
      const wallet = /^character\.B1\.(paradiseCoins|soulCoins|skillPoints|goldenSkillPoints)\s*(\+=|-=|=)\s*(.*)$/.exec(row);
      if (wallet) {
        const field = ({ paradiseCoins: '乐园币', soulCoins: '灵魂钱币', skillPoints: '技能点', goldenSkillPoints: '黄金技能点' } as Record<string, string>)[wallet[1]];
        const amount = Number(wallet[3].replace(/,/g, ''));
        if (wallet[2] !== '+=' || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(wallet[3]) || !Number.isSafeInteger(amount))
          throw Error('世界结算的「' + field + '」只允许 += 非负整数奖励。');
        return add(field, field + ' += ' + amount);
      }
      const points = /^(自由属性点|普通属性点|属性点|真实属性点)\s*\+=\s*(\d+)$/.exec(row);
      if (points) {
        const amount = Number(points[2]);
        const real = points[1] === '真实属性点' || (points[1] !== '普通属性点' && attrCapForTier(p.tier, p.level) >= 150);
        const field = real ? 'realAttrPoints' : 'attrPoints';
        if (amount > 0 && Number.isSafeInteger((p[field] ?? 0) + amount) && !isLockedKey(lkPlayerField(field)))
          return add(field, 'character.B1.' + field + ' += ' + amount);
      }
      // 档案只接受 identity.brandLevel 的字符串绝对值。旧值含头衔、范围或备注时不能猜测增量基数。
      const brand = /^(?:烙印等级|character\.B1\.brandLevel)\s*(\+=|=)\s*(?:"(\d+)"|(\d+))$/.exec(row);
      if (brand && !isLockedKey(lkPlayerField('brandLevel'))) {
        const current = /^(?:Lv\.?\s*)?(\d+)(?:级)?$/i.exec(String(p.brandLevel ?? '').trim());
        const old = current ? Number(current[1]) : NaN;
        const value = Number(brand[2] ?? brand[3]);
        const level = brand[1] === '+=' ? old + value : value;
        if (level >= old && Number.isSafeInteger(level))
          return add('identity.brandLevel', 'character.B1.identity.brandLevel = "' + level + '"');
      }
      if (/^世界之源\s*=\s*0(?:\.0+)?\s*[%％]?$/.test(row))
        return add('worldSource', 'character.B1.worldSource = 0');
      const desc = /^(外观|状态|位置|地点)\s*[:：]\s*(.+)$/.exec(row);
      if (!desc) return;
      const field = descriptions[desc[1] as keyof typeof descriptions];
      const value = desc[2].trim();
      if (!value || value.length > 2048 || /["\\<>=\p{Cc}\p{Cf}]|[A-Za-z_]\w*\s*\(/u.test(value) ||
          /^(?:未知|待定|未设定|待补充|不详|[?？-]+)$/.test(value) || isLockedKey(lkPlayerField(field))) return;
      return add(field, 'character.B1.' + field + ' = "' + value + '"');
    }
    const keys = rows.map(row => alias(row.trim()));
    if (!converted.size) return open + body + close;
    // 规范行优先。不同别名给出冲突值时不猜其一，相同奖励只转一次。
    return open + rows.map((row, i) => {
      const key = keys[i];
      if (!key) return row;
      const values = converted.get(key)!;
      if (canonical.has(key)) return '';
      if (values.size !== 1) {
        if (['乐园币','灵魂钱币','技能点','黄金技能点'].includes(key)) throw Error('世界结算的' + key + '出现多笔冲突，请核对。');
        return row;
      }
      canonical.add(key);
      return [...values][0];
    }).join(body.includes('\r\n') ? '\r\n' : '\n') + close;
  });
}
