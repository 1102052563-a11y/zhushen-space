import type { MiscTask } from '../store/miscStore';
import { useItems } from '../store/itemStore';
import { isLockedKey, lkPlayerField } from '../store/lockStore';
import { parseAllItemCommands, normalizeWalletItem } from './stateParser';
import { buildSettlementPlan, settlementComplete } from './settlementPlan';
import { payoutKinds, type Payment } from './settlementDues';
import type { captureTurnValues } from './turnChanges';
import { currentSourceJournal } from './worldSource';
import { currentVisit, planHonors } from './settlementHonors';
import { buildWorldExchange, postWorldExchange } from './worldExchange';
import { settlementChoice, settlementQuote } from './settlementQuote';

type Snapshot = ReturnType<typeof captureTurnValues>;
type Grant = { name:string; quantity:number; category:string; gradeDesc?:string; effect?:string; desc?:string; tags?:string[] };
const clean = (s: unknown) => typeof s === 'string' ? s.trim().normalize('NFKC') : '';
const offerKey = (s:string) => clean(s).replace(/[\s·•・「」『』【】\[\]_:—-]/g, '');
const safe = (s:string) => !!s && s.length <= 128 && !/[<>{}"\\\p{Cc}\p{Cf}=]|\w+\s*\(/u.test(s);
const qtyOf = (snapshot:Snapshot, name:string) => snapshot.items.reduce((sum,x) =>
  sum + (clean(x.name) === clean(name) ? x.quantity : 0), 0);

// 结算卡有时省略 upstore。只核对已验收任务中逐字约定的单件实物，不从普通正文、数量区间或备选清单推算。
function confirmSingleGoods(text: string, promises: ReturnType<typeof buildSettlementPlan>['promises']) {
  const panel = /<世界结算>[\s\S]*?【最终清算】([\s\S]*?)<\/世界结算>/.exec(text)?.[1];
  const lines = panel?.replaceAll('**','').split('\n').map(l => /^\s*[-•]?\s*(?:获得)?实物奖励\s*[:：]\s*(.*)$/.exec(l)?.[1]).filter(Boolean);
  const confirmed = new Map<string,string>();
  if (lines?.length !== 1 || !lines[0]) return confirmed;
  for (const raw of lines[0].split(/[、,，]/)) {
    const name = /^([\p{L}·]{2,30})\s*[×xX*]\s*1[。.]?$/u.exec(raw.trim())?.[1];
    if (!name || /币|技能|属性点|潜能点|世界之|世界钥匙|灵魂|通关|勋章|宝箱|宝匣|秘匣|强化石|起源石|力量源质|权限|称号|天赋|经验|声望|不朽石|完美攻略者|扩容|成就/.test(name)) continue;
    const matches = promises.filter(p => {
      const reward = clean(p.reward).replaceAll('**','');
      if (/概率|可能|待定|任选|择一|随机|视情况|条件|如果|惩罚|失败|或|已领|已发|已交|已收|消耗|仅限|最多|至少|不给|取消/.test(reward)) return false;
      return reward.split(/[;,。+\n、]/).some(piece => piece.split(/[与及和]/).some(v => v.trim() === name));
    });
    if (matches.length === 1) confirmed.set(name,matches[0].taskId);
  }
  return confirmed;
}

function activePenalty(t: MiscTask) {
  return (t.rings?.find(r => r.status === 'active')?.penalty || t.penalty || '').trim();
}

// 只把核对过的结构交给原结算器。评级、货币和点数不从模型的总结文字中再解析一次。
export function preparePayout(text:string, input:string, before:Snapshot, legacy: Map<string, Payment>, notes:string[]) {
  const base = buildSettlementPlan();
  const main = base.tasks.filter(t => t.kind === '主线' && !t.prof);
  if (!main.length) { settlementChoice(base,input); return; }
  const forced = !base.complete && /^(?:确认|强行)回归[。！!]?$/.test(input.trim());
  if (!base.complete && !forced) {
    throw Error('当前主线尚未验收，请先完成必选环，或明确确认强行回归。未发奖。');
  }
  const plan = settlementChoice(forced ? buildSettlementPlan(true) : base,input);
  const honors = planHonors(plan,before.profile,plan.seedExchange);
  const journal = currentSourceJournal().map(row => ({ ...row }));
  const profile = before.profile;
  const visit = currentVisit();
  // 普通模式可能先记探索再生成本次世界志。沿用 currentSourceJournal 核准的入场边界，
  // 仅为生成货架关联到同一行程，不改结算回执里的原始凭据。
  const exchange = buildWorldExchange(plan, journal.map(row => row.visit === visit ? row : {...row, visit}),
    visit, profile.homeParadise, before.world.turnCount);
  const { amounts, goodsDue, tracked, paidLines, dueLines, unknown, attrPaid, attrFromLevel, attrDue } = settlementQuote(plan,profile,legacy);
  for (const line of unknown) notes.push('未定量的任务约定，按剧情核对：' + line);
  if (Object.values(amounts).some(n => !Number.isSafeInteger(n) || n < 0)) throw Error('结算数量超出有效范围。');
  const brand = /^(?:Lv\.?\s*)?(\d+)(?:级)?$/i.exec(String(profile.brandLevel || '1').trim());
  const brandLevel = brand && plan.brandLevels ? Number(brand[1]) + plan.brandLevels : undefined;
  if (!brand && plan.brandLevels) notes.push('原烙印等级含自定义说明，未覆盖，请核对 +' + plan.brandLevels + ' 级。');
  const level = profile.level + plan.levels;
  const other = plan.currency === '乐园币' ? '灵魂钱币' : '乐园币';
  const lines = [
    plan.levels && 'character.B1.level = ' + level,
    brandLevel && 'character.B1.identity.brandLevel = "' + brandLevel + '"',
    amounts[plan.currency] && plan.currency + ' += ' + amounts[plan.currency],
    amounts.普通属性点 && 'character.B1.attrPoints += ' + amounts.普通属性点,
    amounts.真实属性点 && 'character.B1.realAttrPoints += ' + amounts.真实属性点,
    amounts.技能点 && '技能点 += ' + amounts.技能点,
    amounts.黄金技能点 && '黄金技能点 += ' + amounts.黄金技能点,
    amounts.潜能点 && 'pp.B1 += ' + Math.min(50, amounts.潜能点),
  ].filter(Boolean);
  const grants = new Map<string,Grant>();
  const settlementGrants = new Map<string, string>();
  const grant = (item:Grant) => {
    if (!safe(item.name) || !Number.isSafeInteger(item.quantity) || item.quantity <= 0)
      throw Error('实物奖励的名称或数量无法核对，已保留结算前进度。');
    const existing = grants.get(item.name);
    if (existing) existing.quantity += item.quantity;
    else grants.set(item.name,item);
  };
  const reductions = new Map<keyof typeof profile.attrs, number>();
  // 仅通关计划本身能发行这些箱。不同旅程可以同名，同次结算重试则共用物品流水编号。
  const chest = (kind: 'world' | 'clear', name: string, effect: string) => {
    grant({ name, quantity: 1, category: '重要物品', tags: ['宝箱'], effect,
      desc:plan.worldName + ' · ' + plan.grade + ' 评价通关奖励' });
    settlementGrants.set(name, 'settlement:chest:' + kind + ':' + visit);
  };
  // 世界之种、钥匙和勋章在不同旅程可以多次获得。同一次确认只允许发放一笔。
  const stack = (name:'世界之种'|'世界钥匙'|'通关勋章', quantity:number, effect?:string) => {
    grant({ name, quantity, category:'重要物品', effect });
    settlementGrants.set(name, 'settlement:stack:' + name + ':' + visit);
  };
  if (forced) {
    const penalty = main.filter(t => !settlementComplete(t)).map(activePenalty).filter(Boolean);
    notes.push('确认强行回归，未发放通关奖励。' + (penalty.length ? '已公示的失败条款：' + penalty.join('；') : ''));
    // 只执行已明确约定、可精确计量的全属性条款。豁免、处决、服役等不得转换为自定扣点或删档。
    for (const term of penalty) {
      const reduction = /^全属性(?:永久)?(?:降低|下降|扣除|-)\s*(\d{1,2})(%|％|点)?[。！]?$/.exec(term);
      if (!reduction) continue;
      for (const key of ['str','agi','con','int','cha','luck'] as const) {
        const n = reductions.get(key) ?? profile.attrs[key], amount = Number(reduction[1]);
        const next = /[%％]/.test(reduction[2]) ? Math.floor(n * (100-amount)/100) : n - amount;
        reductions.set(key, Math.max(1,next));
      }
    }
    for (const [key,n] of reductions) lines.push('character.B1.attrs.' + key + ' = ' + n);
  } else {
    // 只信任独立实物指令。去掉代币替身、重复结晶、重复宝箱和已在任务账上出现的同名物。
    const named = new Map<string,Grant>();
    const reserved = new Set(exchange?.slots.flatMap(s => [
      s.name, exchange.home + s.name, '乐园配给' + s.name, '世界专属兑换' + s.name,
    ].map(offerKey)));
    const announcedChest = clean(/(?:世界专属宝箱|通关宝箱)\s*[:：]\s*([^\n]+)/.exec(text.replaceAll('**',''))?.[1]);
    for (const cmd of parseAllItemCommands(text).map(normalizeWalletItem)) {
      if (cmd.type !== 'createItem' || !cmd.data) continue;
      const obj = cmd.data.item ?? cmd.data;
      const name = clean(obj.name ?? obj['1']);
      const qty = Number(obj.quantity ?? obj['5'] ?? 1);
      if (plan.seedExchange || !safe(name) || !Number.isSafeInteger(qty) || qty < 1 || qty > 9999 ||
          /世界之种|世界钥匙|世界之钥|完美攻略者|储蓄空间扩容|高级结算权限|(?:精炼)?不朽石|圣灵级强化石|灵魂晶魄|起源石|力量源质/.test(name) ||
          /^(?:乐园币|灵魂钱币|魂币|技能点|黄金技能点|普通属性点|属性点|潜能点|真实属性点|灵魂结晶|通关勋章)/.test(name)) continue;
      const effect = clean(obj.effect || obj.desc || obj['3']).slice(0, 120);
      const category = clean(obj.category || obj['2']);
      const grade = clean(obj.gradeDesc);
      const entry: Grant = { name, quantity:qty, category: safe(category) ? category : '重要物品',
        ...(safe(effect) ? {effect} : {}), ...(safe(grade) ? {gradeDesc:grade} : {}) };
      if (tracked.has(name)) { named.set(name,entry); continue; }
      // 仅公示本次货架。模型写出的同名 createItem 不等于已兑换，契约应付数量仍由 goodsDue 单独核销。
      if (reserved.has(offerKey(name))) continue;
      if (/宝箱|奖励箱|宝匣/.test(name) || announcedChest.includes(name) || /秘匣/.test(name) && /开启|宝箱/.test(effect)) {
        continue;
      }
      if (!named.has(name)) { grant(entry); named.set(name, entry); }
    }
    for (const [name,quantity] of goodsDue) grant({ ...(named.get(name) ?? {name,category:'重要物品'}), quantity });
    if (!plan.seedExchange) {
      for (const [name,id] of confirmSingleGoods(text, plan.promises)) {
        if (named.has(name) || tracked.has(name) || grants.has(name) || qtyOf(before,name) ||
            plan.tasks.some(t => t.receivedGoods?.some(g => clean(g.name) === name && g.qty > 0))) continue;
        grant({name,quantity:1,category:'重要物品'});
        dueLines.push(id + ' · ' + name + ' ×1（任务约定与结算卡一致）');
      }
    }
    if (plan.seedExchange) {
      stack('世界之种',1,'由100%世界之源转化的交易资源，已放弃本次世界通关奖。');
      notes.push('已主动转化世界之种。已领取的报酬保留，未付任务契约另行结清。');
    }
    if (plan.worldChest) chest('world','世界级宝箱','未开启。世界之源达150%且综合评价为' + plan.grade + '。');
    if (plan.worldKeys) stack('世界钥匙',3,'用于开启世界级宝箱，替代本次世界级宝箱。');
    if (honors.badge) grant({name:'完美攻略者纪念徽章',quantity:1,category:'重要物品',effect:'首次达到S+或更高评价的纪念。本次综合评价为' + plan.grade + '。'});
    for (const material of plan.materials ?? []) grant({...material,category:'材料'});
    if (plan.crystal) grant({name:'灵魂结晶（' + plan.crystal.size + '）', category:'材料', quantity:plan.crystal.qty});
    if (plan.medal) stack('通关勋章',1);
    if (plan.chest) chest('clear', plan.chest + '·' + plan.worldName + '专属宝箱',
      '未开启。' + plan.worldName + '的' + plan.chest + '通关奖励。');
  }
  // 单一总额，原有货币解析器按该值校正。分币种的任务余额另按同一事务入账。
  const panel = '<世界结算>【最终清算】\n综合评价：' + plan.grade + '\n获得货币：' + amounts[plan.currency] + ' ' + plan.currency + '\n</世界结算>';
  const commands = [panel, '<state>', ...lines, '</state>', '<upstore>',
    ...[...grants.values()].map(x => 'createItem(' + JSON.stringify(x) + ')'), '</upstore>'].join('\n');
  if (!forced && (isLockedKey(lkPlayerField('level')) ||
    (amounts.普通属性点 && isLockedKey(lkPlayerField('attrPoints'))) ||
    (amounts.真实属性点 && isLockedKey(lkPlayerField('realAttrPoints'))) ||
    (brandLevel && isLockedKey(lkPlayerField('brandLevel'))))) throw Error('结算所需的成长字段已锁定，奖励和世界进度未变。');
  const actualPlan = { ...plan, paidLines, dueLines, milestones:honors.labels, attrPaid, attrFromLevel,
    attrDue };
  const verify = (after: Snapshot, turn = before.world.turnCount) => {
    const p = after.profile;
    const actual: Required<Payment> = {
      乐园币: after.currency.乐园币 - before.currency.乐园币,
      灵魂钱币: after.currency.灵魂钱币 - before.currency.灵魂钱币,
      普通属性点: (p.attrPoints ?? 0) - (profile.attrPoints ?? 0) - (level < 31 ? plan.levels*3 : 0),
      真实属性点: (p.realAttrPoints ?? 0) - (profile.realAttrPoints ?? 0) - (level >= 31 ? plan.levels*3 : 0),
      技能点: after.currency.技能点 - before.currency.技能点 - plan.levels,
      黄金技能点: after.currency.黄金技能点 - before.currency.黄金技能点,
      潜能点: after.bonusPP - before.bonusPP,
    };
    const issues:string[] = payoutKinds.filter(k => actual[k] !== amounts[k] || !Number.isSafeInteger(actual[k]));
    if (p.level !== level) issues.push('等级');
    for (const [key,n] of reductions) if (p.attrs[key] !== n) issues.push('公示全属性惩罚');
    if (brandLevel && Number(p.brandLevel) !== brandLevel) issues.push('烙印等级');
    for (const item of grants.values()) if (qtyOf(after,item.name) - qtyOf(before,item.name) !== item.quantity) issues.push(item.name);
    if (issues.length) throw Error('结算核账未通过（' + issues.join('、') + '），未离场，奖励已回滚。');
    honors.commit();
    if (exchange) postWorldExchange({...exchange, turn});
  };
  return { commands, plan: actualPlan, settlementChests:settlementGrants, journal, exchangeId: exchange?.id, verify, supplement() {
    if (amounts[other]) useItems.getState().adjustCurrency(other,amounts[other],'世界结算发放',true);
    return Math.max(0,amounts.潜能点 - 50);
  } };
}
