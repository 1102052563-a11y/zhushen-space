import { ITEM_GRADES, type InventoryItem, useItems } from '../store/itemStore';
import { lkItemField, useLocks } from '../store/lockStore';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { TIERS, normalizeTier } from './derivedStats';
import { realmIdentity, isRealmHub } from './realmIdentity';
import { collectWorldDeeds, matchRealmDeed } from './worldDeeds';
import { creditedTask, isAtLeast } from './settlementGrade';
import { type SettlementPlan, settlementComplete } from './settlementPlan';
import type { WorldSourceEntry } from './worldSource';
import { validExchange, type WorldExchange, type WorldOffer } from './worldExchangeData';
import { runStateTransaction } from './stateTransaction';
import { isLoanItem } from './mpExchangeGuard';
import { captureBackground } from './backgroundTasks';
import { reportFacilityOutcome } from './facilityBridge';
import { recordPanelFact } from './panelHistory';

const brief = (s:string, n=40) => {
  const clean = String(s || '').replace(/[\p{Cc}\p{Cf}<>]/gu,' ').replace(/\s+/g,' ').trim();
  return clean.length > n ? clean.slice(0, n - 1) + '…' : clean;
};

// 商品名只留地名，原世界全名仍在记录和来源中。
function placeName(world:string) {
  return world.trim().replace(/^[【「\[]?(?:原生|衍生|休闲|试炼|特殊|战争|开放|惩罚)世界(?:[】」\]·•—–－_:：\s-]+)/u, '')
    .replace(/[（(【].*$/u, '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 12);
}

// 地名参与命名时排除战斗系统的关键词，避免世界名把单体药剂变成群攻道具。
function safeDoseName(name:string) {
  return /范围|全体|群|溅射|波及|周围|所有|爆|手雷|轰|雷弹|炸弹|燃烧弹|霰弹|火焰弹|毒瓶|毒弹|剧毒|腐蚀|酸液|净化|解除|解控|解毒|驱散|清醒|镇定|醒神|脱困|法力|蓝|EP|精力|能量|内力|真元|护|防|金钟|增益|强化|狂暴|战意|提升|附魔|力量药/.test(name)
    ? '' : name;
}

function regionalGoods(world:string, deeds:string) {
  const regions = [
    [/星球|星际|太空|空间站|火星|轨道|飞船|机甲|赛博/, '星轨', '低温修复针', '陨铁'],
    [/渡口|码头|河|江|渔|水乡/, '芦洲', '芦髓止血散', '系舟'],
    [/雾|峡湾|礁/, '雾海', '雾苔止血粉', '雾灯'],
    [/岛|群礁/, '岛风', '珊瑚药膏', '海螺'],
    [/港|海|湾|船|航/, '潮汐', '潮盐止血粉', '舵轮'],
    [/冰|雪|极地|冻土|寒霜/, '霜原', '暖脉药酒', '霜晶'],
    [/沙漠|大漠|荒漠|沙原|沙丘|鸣沙|沙暴|风沙|沙墙|绿洲|废土|荒原/, '流沙', '棘果药膏', '琥珀'],
    [/花圃|花园|苗圃|药圃|果园|花田|花床|温室|农场|林场/, '青芽', '花蜜凝膏', '新叶'],
    [/山门|宗门|灵脉|御剑|修仙|仙侠|宗派|炼气/, '云篆', '玉露生肌丹', '玄玉'],
    [/神殿|教堂|祭坛|神谕|圣堂|诅咒|古堡|魔法|教会/, '圣痕', '银叶药露', '月纹'],
    [/森林|林地|丛林|雨林|树海|精灵|山谷|部落/, '森语', '树脂药胶', '藤纹'],
    [/城|街|地铁|都市|警|学院|大厦/, '街巷', '急救凝胶', '铜章'],
    [/战|防线|烽火|营地|前线|军|堡垒/, '烽火', '军用止血针', '烽石'],
  ] as const;
  const region = regions.find(([re]) => re.test(world)) ?? regions.find(([re]) => re.test(deeds));
  return region ? { mark:region[1], dose:region[2], seal:region[3] }
    : { mark:'旅迹', dose:'归途药剂', seal:'留影' };
}

const combatRoute = [/击杀|击败|截击|讨伐|清剿|斩杀|猎杀|击破/, '破城火雷', '对单个敌人造成 $ 点爆炸伤害'] as const;
const routes = [
  [/复测.{0,18}(?:故障|隔离)|截断.{0,10}(?:蔓延|传导)|隔离.{0,8}(?:故障|复发源)|病株隔离/, '隔离药雾', '净化一名友方的可驱散负面状态'],
  [/(?:清点|核实|照护|安顿).{0,18}(?:伤员|伤者|无缺|全员)|(?:救出|安全返|接回|安置).{0,12}(?:归|回|廊|屋|人)|(?:保住|保留|留存).{0,10}(?:活种|种源|种苗)/, '应急屏障', '为一名友方提供 $ 点护盾'],
  [/联动复测|恢复运行|恢复鸣笛|重新鸣响|重启.{0,8}(?:设备|风轮|机组)|抢修完成|恢复供电|恢复灌溉/, '抢修蓄能剂', '恢复 $ EP'],
  [/签收交割|交割签押|签结交割|取得.{0,22}实收核销|分批.{0,8}签收|追回可用.{0,18}入账/, '转运屏障', '为一名友方提供 $ 点护盾'],
  [/收押凭证|当众.{0,16}(?:洗清|平反|还清白)|获.{0,12}清白公凭|撤除扣留盘查|清白结案告示/, '澄心滴露', '净化一名友方的可驱散负面状态'],
  [/修复|重建|护送|保护|掩护|守护|守住|坚守|稳固|营救|救出|疏散|解救|救援|撤离|保车达成|押离|验货单|交割单|交接验收单/, '应急屏障', '为一名友方提供 $ 点护盾'],
  [/调查|取证|查证|封存|搜证|证据|线索|查明|揭露|侦察|潜入|追查|嫁祸|比对坐实|供出|物证|交叉核实|抄录副本|揭毁伪封/, '探灯凝神露', '恢复 $ EP'],
  [/污染|解毒|驱散|净化|瘟疫/, '澄心滴露', '净化一名友方的可驱散负面状态'],
  combatRoute,
] as const;

type Plan = SettlementPlan & {seedExchange?:boolean};
export function buildWorldExchange(plan: Plan, journal: readonly WorldSourceEntry[], visit: string,
  home: string | undefined, turn: number): WorldExchange | undefined {
  if (!plan.complete || plan.forced || plan.seedExchange || !plan.mainDone) return;
  const realm = realmIdentity(home);
  const goals = plan.tasks.filter(t => creditedTask(t) && settlementComplete(t));
  const main = goals.find(t => t.kind === '主线' && !t.prof);
  if (!main) return;
  const deeds = collectWorldDeeds(goals, plan.worldName, journal, visit);
  const proof = matchRealmDeed(realm, deeds);
  // 结算依据需要包含实际命中的动作，长句的后半段不能被截掉。
  const evidence = (event:typeof deeds[number]) => {
    const hit = event === proof ? realm.affinity.exec(event.label) ?? realm.outcome?.exec(event.label) : null;
    const start = hit ? Math.max(0, hit.index - 12) : 0;
    return event.proof + ' · ' + (start ? '…' : '') + brief(event.label.slice(start), hit ? 84 : 40);
  };
  const local = regionalGoods(plan.worldName, deeds.map(e => e.label).join(' '));
  const site = placeName(plan.worldName);
  const place = safeDoseName(site) || local.mark;
  const tier = (name:string) => TIERS.findIndex(t => t === normalizeTier(name)) + 1;
  const player = tier(plan.playerTier) || 1;
  const cap = Math.min(player, tier(plan.worldTier) || player);
  const rank = isAtLeast(plan.grade,'S-') ? 2 : isAtLeast(plan.grade,'A-') ? 1 : 0;
  const grade = ITEM_GRADES[Math.min(cap + Number(rank > 0), ITEM_GRADES.length - 2)];
  const power = Math.round((40 + rank * 10) * cap ** 1.65);
  const slots: WorldOffer[] = [];
  const cost = (percent:number) => Math.max(1, Math.round(plan.base * percent / 100));
  function offer(id:WorldOffer['id'], name:string, effect:string, reason:string, percent:number, light = false) {
    const rare = id === 'medal';
    slots.push({
      id, name, reason, effect:effect.replace('$', String(light ? Math.round(power * .65) : power)), redeemed:false,
      category:rare ? '饰品' : '消耗品',
      gradeDesc:rare ? ITEM_GRADES[Math.min(cap + 3, ITEM_GRADES.length - 2)]
        : light ? ITEM_GRADES[Math.max(0, ITEM_GRADES.indexOf(grade) - 1)] : grade,
      currency:rare ? '通关勋章' : plan.currency, price:rare ? 1 : cost(percent),
    });
  }
  offer('local', place + '·' + local.dose, '恢复 $ HP', '主线达成 · ' + brief(main.name), 3);
  // 具体行动优先于泛称。同一趟若有多项成果，优先展示与乐园优惠不同的事迹。
  const actions = deeds.filter(e => e.proof !== '主线').map(event => ({
    event, route: event.proof === '战斗' ? combatRoute : event.discovery ? undefined : routes.find(([re]) => re.test(event.label)),
  }));
  // 全体护盾与单体护盾等会占用同一类补给。优先找另一项实际战果，不能只按整句效果去重。
  const overlaps = (effect:string) => effect === realm.supply[1] ||
    ['护盾','净化','爆炸伤害','恢复 $ EP'].some(k => effect.includes(k) && realm.supply[1].includes(k));
  // 入场时的记录常常最先匹配本园优惠。行动品优先取后续环已兑现的结果，略过仅预告的风险和线索。
  const stage = (proof:string) => Number(/^第(\d+)环/.exec(proof)?.[1] ?? 0);
  const useful = actions.filter(a => a.route && !overlaps(a.route[2]) &&
    !/^(?:代价|新线索|后续线索|潜在风险|风险|待查|提示)[：:与]/.test(a.event.label))
    .sort((a,b)=>stage(b.event.proof)-stage(a.event.proof));
  const discovery = !overlaps('恢复 $ EP') && actions.find(a => a.event.discovery);
  const deed = useful.find(a => a.event !== proof) ?? useful[0] ?? (discovery || actions.find(a => a.route)) ?? actions[0];
  if (deed) {
    const route = deed.route;
    const effect = route?.[2] ?? '恢复 $ EP';
    // 只有同类战果时，单体与全队已经有明确区别。两件完全同效的回能或攻击品，
    // 行动品给轻装版。基础值和品级一起调整，避免战斗保底令不同标价的效果相同。
    const light = effect === realm.supply[1] && effect.includes('$');
    offer('deed', place + '·' + (light ? '轻装' : '') + (route?.[1] ?? '夜行药剂'),
      effect, evidence(deed.event), overlaps(effect) ? 3 : 5, light);
  }
  const [special, effect, attribute] = realm.supply;
  offer('realm', special, effect, proof ? realm.specialty + '优惠 · ' + evidence(proof)
    : realm.name + '配给 · ' + plan.grade + ' 级通关', proof ? 4 : 8);
  if (plan.medal && isAtLeast(plan.grade,'S+')) {
    const bonus = Math.min(10, Math.ceil(cap / 2) + (plan.grade === 'SSS' ? 2 : plan.grade === 'SS' ? 1 : 0));
    offer('medal', local.seal + '·' + (site || brief(plan.worldName, 14)) + '纪念坠饰', attribute + ' +' + bonus,
      plan.grade + ' 级标准通关 · ' + realm.name + '限定', 0);
  }
  const world = brief(plan.worldName,100);
  const id = brief(visit, 220) || 'legacy:' + turn + ':' + world;
  const shelf: WorldExchange = { id, world, turn, grade:plan.grade, home:brief(realm.name,80), slots };
  if (realm.builtin) shelf.realmCheck = {
    specialty:realm.specialty, matched:!!proof,
    evidence:proof ? evidence(proof) : '本次未查到相符战果。委托示例：' + realm.mission,
    regularPrice:cost(8), price:cost(proof ? 4 : 8), currency:plan.currency,
  };
  return shelf;
}

/** 由原有核账事务调用，任何实物（含通关勋章）未收到都不会开放兑换。 */
export function postWorldExchange(shelf: WorldExchange | undefined) {
  if (!validExchange(shelf)) return;
  const {exchanges} = useWorldRecord.getState();
  if (exchanges.some(e => e.id === shelf.id)) throw Error('本次世界兑换清单已生成，不能重复结算。');
  useWorldRecord.setState({exchanges:[shelf, ...exchanges]});
}

export function freeMedals(items: InventoryItem[]) {
  return items.filter(i => i.name === '通关勋章' && i.category === '重要物品' &&
    !i.equipped && !i.archived && !i.locked && !isLoanItem(i) && Number.isSafeInteger(i.quantity) &&
    i.quantity > 0 && !useLocks.getState().locksWithPrefix(lkItemField(i.id,'')).length);
}

export function exchangeAtHome(world:string, activeId: string | null, home?:string) {
  return !activeId && isRealmHub(world, home);
}

/** 只接收当前存档中的原始货架引用和货位编号，不能从 UI 或结算历史取得价格、库存或物品。 */
export function redeemWorldOffer(shelf:WorldExchange, slotId:string) {
  return runStateTransaction('世界专属兑换', () => {
    const {exchanges, activeId} = useWorldRecord.getState();
    if (!captureBackground()() || !exchanges.includes(shelf) || !validExchange(shelf))
      throw Error('清单已变更，请重新选择。');
    if (!exchangeAtHome(useMisc.getState().worldName, activeId, usePlayer.getState().profile.homeParadise))
      throw Error('请回到乐园再兑换。');
    const slot = shelf.slots.find(s => s.id === slotId);
    if (!slot || slot.redeemed) throw Error('这件特产已经售罄。');
    const bag = useItems.getState(), {price,currency} = slot;
    if (currency === '通关勋章') {
      const medal = freeMedals(bag.items)[0];
      if (!medal) throw Error('缺少可用的通关勋章。');
      bag.consumeItem(medal.id, 1);
      if ((useItems.getState().items.find(i => i.id === medal.id)?.quantity ?? 0) !== medal.quantity - 1)
        throw Error('勋章扣减未完成。');
    } else {
      const balance = bag.currency[currency];
      if (!Number.isSafeInteger(balance) || balance < price) throw Error(currency + '不足。');
      bag.adjustCurrency(currency, -price, '世界专属兑换 · ' + slot.name, true);
      if (useItems.getState().currency[currency] !== balance - price) throw Error('兑换扣款未完成。');
    }
    const afterPay = useItems.getState().items;
    const eventId = 'world-exchange:' + shelf.id + ':' + slot.id;
    bag.addItem({
      name:slot.name, category:slot.category, gradeDesc:slot.gradeDesc, effect:slot.effect, quantity:1,
      equipped:false, tags:['世界特产'], origin:shelf.world, acquisition:'世界专属兑换',
      exchangeCost:{ purchaseId:eventId, currency, price },
      intro:shelf.world + ' · ' + slot.reason, ...(slot.category === '饰品' && {subType:'吊坠'}),
    }, 'exchange', eventId);
    const beforeIds = new Set(afterPay.map(i => i.id));
    const added = useItems.getState().items.filter(i => !beforeIds.has(i.id));
    if (added.length !== 1 || added[0].name !== slot.name || added[0].effect !== slot.effect || added[0].quantity !== 1 ||
        added[0].exchangeCost?.purchaseId !== eventId || added[0].exchangeCost.currency !== currency ||
        added[0].exchangeCost.price !== price)
      throw Error('特产未正确入库。');
    if (useWorldRecord.getState().exchanges !== exchanges) throw Error('库存已变化。');
    const updated = { ...shelf, slots:shelf.slots.map(s => s === slot ? {...s, redeemed:true} : s) };
    useWorldRecord.setState({ exchanges:exchanges.map(e => e === shelf ? updated : e) });
    const summary = shelf.world + ' · 消耗' + price + currency + '，兑换「' + slot.name + '」×1，已入包';
    recordPanelFact('世界专属兑换', summary);
    reportFacilityOutcome({source:'世界专属兑换',summary,granted:[slot.name]});
    return added[0];
  });
}
