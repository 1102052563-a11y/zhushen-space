/** 只读取正文中明确标注的敌方资料，缺少的字段不覆盖旧档。 */
export interface EnemyInfo {
  name: string;
  tier?: string;
  strength?: string;
  hp?: number;
  maxHp?: number;
  ep?: number;
  maxEp?: number;
  attack?: number;
  defense?: number;
  traits?: string;
  count?: number;
  weakness?: string;
  status?: string;
}

const header = /^(?:【\s*敌方信息\s*】|\[\s*敌方信息\s*\])\s*[：:]?\s*/u;
const field = /^(名称|姓名|阶位|位阶|生物强度|HP|EP|生命值?|能量值?|法力值?|攻击力?|防御力?|特征|外观|数量|弱点|状态)\s*[：:]\s*(.*)$/iu;
const unnamed = /^(?:未知|不明|无|无名|未命名|佚名|待定|暂无|某人|路人|主角|玩家|自己|宠物|召唤物)$/;
const safeName = /^(?=.*[\u4e00-\u9fff])[\p{Script=Han}a-zA-Z0-9·•・ -]+(?:（[\p{Script=Han}a-zA-Z0-9· -]{1,12}）)?$/u;
const multiple = /\s*[×xX＊*]\s*(\d+)\s*(?:只|头|名|个)?$/;
const listPrefix = /^(?:[-*•]\s+|\d+\\?[.、)）]\s*)/;

// 括号标明不同个体（如领头），只有尾部的数量不参与身份匹配。
function identity(value: string): EnemyInfo | undefined {
  const suffix = multiple.exec(value);
  const name = value.slice(0, suffix?.index).trim().replace(/\(([^()]+)\)$/, '（$1）');
  if (name.length > 24 || !safeName.test(name) || unnamed.test(name)) return;
  if (!suffix) return { name };
  const count = Number(suffix[1]);
  if (Number.isSafeInteger(count) && count > 0) return { name, count };
}

function fill(info: EnemyInfo, key: string, value: string) {
  if (!value || unnamed.test(value)) return;
  if (key === '特征' || key === '外观' || key === '弱点' || key === '状态') {
    if (value.length <= (key === '状态' ? 512 : 2048) && !/[\p{Cc}\p{Cf}\u2028\u2029<>"\\={}]|[A-Za-z_]\w*\s*\(/u.test(value))
      info[key === '状态' ? 'status' : key === '弱点' ? 'weakness' : 'traits'] = value;
  } else if (key === '数量') {
    if (/^\d+$/.test(value) && Number.isSafeInteger(+value) && +value > 0) info.count = +value;
  } else if (key === '阶位' || key === '位阶') {
    if (/^(?:[一二三四五六七八九]阶|(?:巅峰)?(?:绝强|至强)|无上之境)(?:[·・ ]?Lv\.?\s*\d{1,4})?$/i.test(value))
      info.tier = value.replace('・', '·');
  } else if (key === '生物强度') {
    if (/^T\d{1,2}(?:[·・ ]\p{Script=Han}{1,12})?$/iu.test(value)) info.strength = value.replace('・', '·');
  } else if (/^(攻击|防御)/.test(key)) {
    if (/^\d+$/.test(value) && Number.isSafeInteger(+value))
      info[key.startsWith('攻击') ? 'attack' : 'defense'] = +value;
  } else {
    const match = /^(\d+)(?:\s*\/\s*(\d+))?$/.exec(value);
    if (!match) return;
    const current = Number(match[1]), max = match[2] === undefined ? undefined : Number(match[2]);
    if (!Number.isSafeInteger(current) || (max !== undefined && (!Number.isSafeInteger(max) || current > max))) return;
    const hp = /^(HP|生命)/i.test(key);
    info[hp ? 'hp' : 'ep'] = current;
    if (max !== undefined) info[hp ? 'maxHp' : 'maxEp'] = max;
  }
}

/** 同一段可列多只。保留出场次序，由结算层按实际档案和本轮操作去重。 */
export function parseEnemyInfo(story: string): EnemyInfo[] {
  if (!story.includes('敌方信息')) return [];
  const visible = story.replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '\n')
    .replace(/<(think|thinking|analysis|reasoning|state|upstore|UpdateVariable|JSONPatch|script|pre|code)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '\n')
    .replace(/^[ \t>]*(~{3,}|`{3,})[^\n]*\n[\s\S]*?(?:\n[ \t>]*\1[^\n]*|(?![\s\S]))/gm, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/([。！？：:])\s*(?=(?:\*\*)?【敌方信息】)/g, '$1\n')
    .replace(/([^\n])(?=【敌方信息】(?:\*\*)?[ \t]*[：:]?[ \t]*(?:名称|姓名)\s*[：:])/g, '$1\n');
  const records: EnemyInfo[] = [];
  let active = false, betweenRows = false, current: EnemyInfo | undefined;
  for (const raw of visible.split('\n')) {
    const line = raw.replace(/\*\*|__/g, '').trim()
      .replace(/^(?:>\s*)+/, '').replace(/^#{1,6}\s*/, '')
      .replace(/[Ａ-Ｚａ-ｚ０-９／．［］]/g, c => c.normalize('NFKC'));
    const heading = header.exec(line.replace(listPrefix, ''));
    if (heading) { active = true; betweenRows = false; current = undefined; }
    if (!active) continue;
    const data = heading ? line.replace(listPrefix, '').slice(heading[0].length) : line;
    const body = data.replace(listPrefix, '').replace(/^[|｜]\s*/, '');
    if (!body) { if (current) betweenRows = true; current = undefined; continue; }
    if (betweenRows && !listPrefix.test(data)) { active = false; continue; }
    betweenRows = false;
    const parts = body.split(/[|｜]|(?:[，,；;]\s*|\s)(?=[\p{Script=Han}a-zA-Z]{1,8}\s*[：:])/u);
    // 下一段正文、其他标题或非资料行结束此表，避免把后文的物品名称当成敌方。
    if (!field.test(body)) {
      const first = parts.shift()!.trim();
      if (!multiple.test(first) && !(listPrefix.test(data) && parts.some(p => field.test(p.trim())))) {
        active = false;
        continue;
      }
      current = identity(first);
      if (current) records.push(current);
    }
    for (const part of parts) {
      const pair = field.exec(part.trim());
      if (!pair) continue;
      const [, key, text] = pair, value = text.trim();
      if (key === '名称' || key === '姓名') {
        current = identity(value);
        if (current) records.push(current);
      } else if (current) fill(current, key, value);
    }
  }
  return records;
}
