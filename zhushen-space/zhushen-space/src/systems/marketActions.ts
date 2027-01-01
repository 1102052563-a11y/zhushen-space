import { companionProfile, privateArchiveRule } from './privateArchive';
import { ITEM_FIXED_FORMAT_RULE, ITEM_GRADE_TABLE_RULE, EQUIP_CODEX, CHANNEL_PRICE_CODEX } from '../promptRules';
import { resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { ensureNpcLuck, ensureNpcVitalsCap, autoGenMissingAttrs } from './narrativeVitals';
import { realmFromLevel } from './derivedStats';
import { isHomeWorld } from './playerVitals';
import { priceFactor } from './economy';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { useChannel, channelRules } from '../store/channelStore';
import { quoteContext, isPlayerAuthor, readAuthorName, rejectionSummary } from './channelDialogue';
import { reportGenerationFailure } from './generationDiagnostics';
import { estimateFairValue, priceVerdict, formatFairRange, sumFairValues, VERDICT_LABEL } from './itemPricing';
import { pushSceneNotice } from './allocNotice';
import { getPrompt } from '../store/promptOverrideStore';
import { useShop } from '../store/shopStore';
import { parseEntryJson, parseEvolutionJson } from './evolutionRequest';
import { getChannelApi, beginChannel } from './socialChannel';
import { socialRequest } from './socialRequest';
import { realmIdentity } from './realmIdentity';

function amount(x: unknown, min = 0) {
  return (typeof x === 'number' || typeof x === 'string' && !!x.trim())
    && Number.isSafeInteger(Number(x)) && Number(x) >= min;
}
function validProduct(item: any) {
  return typeof item?.name === 'string' && item.name.trim() && amount(item.price) && amount(item.qty ?? 1, 1);
}

/* 玩家产业·AI 生成货品：据店铺定位 + 玩家倾向，生成【物品】(完整物品固定格式·不省略) 与【随从】(NPC 固定模板)，写入货架。 */
export async function genShopGoods(shopId: string, tendency: string) {
  const shop = useShop.getState().shops.find((x) => x.id === shopId);
  const request = socialRequest(() => useShop.getState().shops.find(x => x.id === shopId) === shop);
  if (!shop) return;
  const chain = resolveApiChain('channel', getChannelApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { pushSceneNotice('【产业】生成货品失败：请先配置频道 / 综合设置的 API'); return; }
  const prof = usePlayer.getState().profile;
  const M = useMisc.getState();
  const sys = `你是「玩家产业·${shop.name}」的进货生成器。据店铺定位与玩家倾向，生成一批**上架货品**，可含【物品】与【随从】两类，比例按店铺定位与倾向自行判断（纯卖货的店只出 items；佣兵/宠物/人口买卖类可出 companions）。
【店铺】名称:${shop.name}｜简介:${shop.intro || shop.tagline || '—'}｜掌柜:${shop.ownerPersona || '—'}｜所在世界:${shop.world || '轮回乐园'}｜结算货币:${shop.currency}
【强度锚】贴合主角阶位 ${prof.tier || '一阶'}·Lv.${prof.level} 与世界「${M.worldName || '轮回乐园'}」的强度区间；给合理价格(纯数字·以 ${shop.currency} 计)。
【玩家倾向】${tendency || '（未指定，按店铺定位自由发挥）'}

**只输出 JSON**（无多余文字/markdown）：{"items":[…],"companions":[…]}，两类合计约 6~12 件。
- items：每件严格按【物品固定格式】给**全部字段、一个都不能省略**：{name, category(武器/防具/饰品/消耗品/材料/工具/技能书/特殊物品等), subType, gradeDesc(下表15档色名恰好一个), combatStat(装备机器可读如"攻击力 80"/"防御力 8-12"·非装备留空), durability, requirement, affix, score, effect, intro, appearance(逐部件·必填), origin, killCount(仅武器), quantity(默认1), price(数字)}。
- companions：每人严格按【随从固定模板】给字段（**不要写六维数值**，前端按 阶位×生物强度 机械补）：{name, gender, realm("一阶|剑客"·阶位|职业), profession, age, personality, background(来历+可与主角的关系), appearance(逐部件), strength(生物强度档 T0~T9), selfNarration(一句第一人称自述), price(数字), bodyType, privateArchive(仅符合条件者)}。
${privateArchiveRule('companion', shop.world)}

${ITEM_FIXED_FORMAT_RULE}
${ITEM_GRADE_TABLE_RULE}
${getPrompt('EQUIP_CODEX', EQUIP_CODEX)}`;
  try {
    const { content } = await apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: '只输出 JSON {"items":[…],"companions":[…]}。' }], { promptTask: 'shopSupply', signal: request.signal, timeoutMs: 120000 });
    if (!request.current()) return;
    const j: any = parseEntryJson(content) || {};
    const goods: any[] = [];
    for (const it of (Array.isArray(j.items) ? j.items : []).slice(0, 20)) {
      if (!validProduct(it)) continue;
      goods.push({ id: '', kind: 'item', category: String(it.category || '商品').slice(0, 12), name: String(it.name).slice(0, 40), price: Math.max(0, Math.round(Number(it.price) || 0)), desc: String(it.effect || it.intro || '').slice(0, 200), aiGen: true, payload: it });
    }
    for (const c of (Array.isArray(j.companions) ? j.companions : []).slice(0, 12)) {
      if (!validProduct(c)) continue;
      goods.push({ id: '', kind: 'npc', category: '随从', name: String(c.name).slice(0, 40), price: Math.max(0, Math.round(Number(c.price) || 0)), desc: String(c.selfNarration || c.profession || c.realm || '').slice(0, 200), aiGen: true, payload: companionProfile(c, true) });
    }
    if (goods.length) useShop.getState().addGoods(shopId, goods);
    else pushSceneNotice('【产业】AI 未生成有效货品，换个倾向再试。');
  } catch (e: any) { if (request.current()) pushSceneNotice(`【产业】生成货品失败：${e?.message ?? '请求异常'}`); }
}

/* 玩家产业·购买随从：把货架的随从货品(NPC 固定模板)建档为在场随从，并机械补六维/幸运/血蓝上限。 */
export function buyShopCompanion(info: any): void {
  if (!info?.name) return;
  try {
    useNpc.getState().createCompanion({
      bodyType: info.bodyType, privateArchive: info.privateArchive,
      name: String(info.name), tag: info.tag || '随从', realm: info.realm, profession: info.profession,
      gender: info.gender, age: info.age != null ? String(info.age) : undefined, personality: info.personality,
      background: info.background, appearance: info.appearance, strength: info.strength || info.bioStrength, selfNarration: info.selfNarration,
    });
    autoGenMissingAttrs(); ensureNpcLuck(); ensureNpcVitalsCap();
  } catch (e) { console.warn('[Shop] 随从建档失败', e); }
}

export async function genShopItems() {
  const request = socialRequest();
  const chain = resolveApiChain('channel', getChannelApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { console.warn('[Shop] 频道 API 未配置'); return []; }
  const prof = usePlayer.getState().profile;
  const M = useMisc.getState();
  // P3 经济缝合：任务世界且已设当地货币名 → 商店部分商品用当地货币计价（当地货币此前只有 AI 记账、无任何玩法接口）
  const localName = (M.localCurrencyName || '').trim();
  const localLine = localName && !isHomeWorld(M.worldName || '')
    ? `\n- **当地货币**：本世界流通「${localName}」（主角现持 ${M.localCurrency}）。**约一半商品**（本地土产/凡俗物资/低阶消耗品）用它计价——"currency":"${localName}"；乐园制式装备/高阶物仍用乐园币/魂币。`
    : '';
  const realm = realmIdentity(prof.homeParadise);
  const sys = `你是「${realm.name}·${realm.shop}」补货员。一次性生成 **10 件** 待售商品，类别要丰富搭配：消耗品、制式装备(武器/防具/饰品)、技能书/技能卷轴、材料、工具、特殊物品等。
- 其中至少三种针对所属乐园特长「${realm.specialty}」及目标「${realm.mission}」，以本园设施或当地为来源。
- price 是每份商品的正整数单价，qty 是可买的库存。至少两种消耗品或材料可拆买，库存 3 至 12 份，独件装备库存 1。不得按整叠总价填 price。
- 贴合当前世界(${!M.worldName || isHomeWorld(M.worldName) ? realm.name : M.worldName})与主角阶位(${prof.tier || '一阶'}·Lv.${prof.level})的强度区间；**价格一般偏高**（系统商店溢价，约市场价 1.2~1.8 倍）。${localLine}
- 每件按物品固定格式给全字段。**只输出 JSON**：{"items":[{"name","category"(武器/防具/饰品/消耗品/材料/工具/特殊物品/重要物品等),"subType","gradeDesc"(品质色由低到高:白/绿/蓝/紫/暗紫/淡金/金/暗金/传说级/史诗级/圣灵级/不朽级/起源级/永恒级/创世,按强度选合适档),"price"(数字),"currency"("乐园币"或"魂币"${localName ? `或"${localName}"` : ''}),"effect","combatStat"(装备攻防机器可读如"法术攻击力 60-135"/"防御力 8-12"),"durability","requirement","affix","origin","intro","appearance","qty"(默认1)}]}，共 10 件，不要任何多余文字或 markdown。

${getPrompt('EQUIP_CODEX', EQUIP_CODEX)}`;
  try {
    const { content } = await apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: '只输出 JSON {"items":[…10件…]}。' }], { promptTask: 'shopRestock', signal: request.signal, timeoutMs: 90000 });
    if (!request.current()) return [];
    // 少量模型会在最后一件商品后多输出逗号。只修复完整的 JSON，仍逐件校验库存与单价。
    const j = parseEntryJson(content) ?? parseEvolutionJson(content);
    const items = (Array.isArray(j?.items) ? j.items : []).map((it: any) =>
      typeof it?.currency === 'string' ? { ...it, currency: it.currency.trim() } : it
    ).filter((it: any) =>
      validProduct(it) && amount(it.price, 1) && (it.currency == null ||
        ['乐园币', '魂币', '灵魂钱币', ...(localLine ? [localName, '当地货币', '本地货币'] : [])].includes(it.currency))).slice(0, 10);
    // 💰 经济气候系数：**乘**在 AI 报出的价上（既有「品级×评分×分类×数量」公允价阶梯仍是唯一基准，这里只叠一层行情）。
    //    萧条时东西便宜、粮荒时粮价飞涨——让经济状态对玩法真正可感。无经济数据时系数=1，行为与升级前一致。
    try {
      const ec = useMisc.getState().economy;
      if (ec) {
        for (const it of items) {
          const f = priceFactor(ec, `${it?.category ?? ''} ${it?.name ?? ''}`);
          if (f !== 1 && Number.isFinite(Number(it?.price))) it.price = Math.max(1, Math.round(Number(it.price) * f));
        }
      }
    } catch { /* 系数失败则用原价 */ }
    return items;
  } catch (e: any) { console.warn('[Shop] 生成失败:', e?.message ?? e); return []; }
}

/* 系统回收·估价：AI 给选中的背包物品逐件报价（回收价约市场 50~80%）*/
export async function genSellQuotes(list: { id: string; name: string; gradeDesc: string; category: string; effect?: string; qty: number }[]) {
  const request = socialRequest();
  const chain = resolveApiChain('channel', getChannelApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return {};
  const lines = list.map((it) => `${it.id} | ${it.name} | 品质:${it.gradeDesc} | 类型:${it.category} | x${it.qty}${it.effect ? ' | 效果:' + it.effect.slice(0, 40) : ''}`).join('\n');
  const M2 = useMisc.getState();
  const localName2 = (M2.localCurrencyName || '').trim();
  const localOpt = localName2 && !isHomeWorld(M2.worldName || '') ? `或"${localName2}"(本地凡俗物/土产给当地货币价)` : '';
  const sys = `你是「${realmIdentity(usePlayer.getState().profile.homeParadise).name}·系统回收」估价员，为主角要出售的物品逐件给出**回收报价**（系统回收价约市场价 50%~80%，按品质/效果/稀有度/数量估算；品质越高价越高）。
price 必须是该编号本次选中数量的整笔正整数总价。按 x 后的数量计一次，同名物品按编号分开。
**只输出 JSON**：{"quotes":[{"id":"原样照抄物品id","price":数字,"currency":"乐园币"或"魂币"${localOpt}}]}，每件一条，不要多余文字。

【待估物品】
${lines}`;
  try {
    const { content } = await apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: '只输出 JSON {"quotes":[...]}。' }], { promptTask: 'shopRecycle', signal: request.signal, timeoutMs: 60000 });
    if (!request.current()) return {};
    const j = parseEntryJson(content) ?? parseEvolutionJson(content);
    const out: Record<string, { price: number; currency: string }> = {};
    (Array.isArray(j?.quotes) ? j.quotes : []).forEach((q: any) => {
      if (!amount(q?.price, 1) || !list.some(item => item.id === String(q.id))) return;
      const currency = String(q.currency ?? '乐园币').trim();
      const local = localOpt && [localName2, '当地货币', '本地货币'].includes(currency);
      if (!local && !['魂币', '灵魂钱币', '乐园币'].includes(currency)) return;
      out[String(q.id)] = { price: Number(q.price), currency: local ? localName2 : currency === '魂币' ? '灵魂钱币' : currency };
    });
    return out;
  } catch (e: any) { console.warn('[Shop] 估价失败:', e?.message ?? e); return {}; }
}

/* 为玩家未成交的求购/出售帖生成契约者报价/出价（每条带留言）。成交结算仍由代码确定性处理。*/
export async function solicitQuotes() {
  const C = useChannel.getState();
  if (!C.settings.enabled || C.refreshing) return;
  const open = C.messages.filter((m) => m.byPlayer && !m.fulfilled && (m.kind === 'buy' || m.kind === 'sell') && (m.quotes?.length ?? 0) < 4);
  if (open.length === 0) return;
  const chain = resolveApiChain('channel', getChannelApi());
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return;
  const prof = usePlayer.getState().profile;
  const M = useMisc.getState();
  const sys = channelRules(C.settings.entries, ['trade'])
    .replaceAll('${home_paradise}', prof.homeParadise || '轮回乐园')
    .replaceAll('${player_name}', prof.name || '主角')
    .replaceAll('${player_tier}', `${prof.tier || realmFromLevel(prof.level)}·Lv.${prof.level}`)
    .replaceAll('${world_name}', M.worldName || '轮回乐园')
    .replaceAll('${world_time}', M.worldTime || M.paradiseTime || '')
    .replaceAll('${enabled_channels}', '交易').replaceAll('${recent_events}', '').replaceAll('${existing_messages}', '').replaceAll('${message_count}', '0')
    + '\n\n【玩家挂单的新增报价】本次只生成 quotes。先看本帖现有报价，再决定谁来争这单。卖家主动用商品真实效果解决买家的具体麻烦，敢把同价竞品的短处挑明；买家可以点出修理成本、使用门槛、整包里用不上的件，给自己压价找理由。有旧报价就让同行接着争取客户，或者原商家根据竞争重新开价、说明让步理由。不要重发相同报价，不撤销旧报价。有人愿意多说两句，也要有人只点一处就报数。用 note 留一句人话，避免统一话术或让所有人都喊老板。报价以 price 和 currency 为准，别承诺字段里没有的赠品，不能代替玩家拍板、收款、发货或成交。\n【报价生成铁则】针对玩家在交易频道挂的求购/出售帖，扮演多位**不同**契约者给出报价/出价，每条务必：① 价格贴合该物品的颜色品质定价与玩家预算（有人急出、有人坚持原价、有人报符合要求的替代品）；② **求购帖里你是卖家**（报价把东西卖给玩家），**出售帖里你是买家**（出价收购玩家的东西）；③ 必带一句符合该契约者身份口吻的【留言】（可砍价/吹嘘/吐槽/玩梗/讲价由头）。货币用 乐园币 或 灵魂钱币。\n④ **求购帖的卖家报价：必须按固定格式给出所提供物品的完整属性**——名称/产地(origin)/品质色(gradeDesc)/类型(category+subType)/攻防(combatStat)/耐久(durability)/装备需求(requirement)/词缀(affix)/评分(score)/效果(effect)/简介(intro)/外观(appearance)，武器另加杀敌数(killCount)；**若是技能书/技能卷轴/知识卷轴/图纸/天赋碎片**，subType 写明类型、effect 明确写学会/获得什么（技能名+层阶 / 知识领域 / 可制造产品 / 天赋名+评级）；**一个都不能省略、不准偷懒**（与物品生成同标准）。\n⑤ **出售帖里你是买家**，有两种回应方式，让多位买家**混合采用**更真实：(a) **纯现金收购**——`barter` 设 false、`itemName` 留空，只给 price/currency/note；(b) **以物换物（barter）**——拿出你自己的一件物品跟玩家换：`barter` 设 true，并按固定格式给出**你这件换购物品**的完整属性（itemName/gradeDesc/category/subType/origin/combatStat/durability/requirement/affix/score/effect/intro/appearance，武器加 killCount；技能书/卷轴/图纸/天赋碎片同求购帖标准写明 subType+effect），`price` 填你**额外找补给玩家的现金**（平换则填 0）。换购物品必须是**与玩家那件不同、且贴合玩家诉求**的真实物品，属性一个都不能空。'
    + '\n\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX)   // 求购帖卖家报价/以物换路换购物品都会生成装备 → 全量注入装备世界书
    + '\n\n' + CHANNEL_PRICE_CODEX;   // 物品价格世界书 → 报价/砍价以公允价为准，离谱定价要被戳破
  const priceNum = (p?: string) => { const n = parseInt(String(p ?? '').replace(/[^\d]/g, ''), 10); return Number.isFinite(n) ? n : 0; };
  const postsDesc = open.map((m) => {
    const o = m.offer ?? {};
    const bundle = o.bundle;
    const bundleTxt = bundle && bundle.length
      ? `（套装${bundle.length}件：${bundle.map((b) => `${b.itemName}${b.gradeDesc ? `(${b.gradeDesc})` : ''}`).join('、')}·整套打包）`
      : '';
    const base = `「${o.itemName}」${o.gradeDesc ? `(${o.gradeDesc})` : ''}${o.qty && o.qty > 1 ? ` ×${o.qty}` : ''}${bundleTxt}`;
    const side: 'buy' | 'sell' = m.kind === 'buy' ? 'buy' : 'sell';
    // 前端机械估价：出售帖以玩家物品评分/品级为准（套装=各件公允价求和）；求购帖只有品级（玩家未持有该物）
    const fair = bundle && bundle.length
      ? sumFairValues(bundle.map((b) => estimateFairValue({ score: b.score, gradeDesc: b.gradeDesc, category: b.category, qty: b.qty })))
      : estimateFairValue({ score: side === 'sell' ? o.score : undefined, gradeDesc: o.gradeDesc, category: o.category, qty: o.qty });
    const pv = priceVerdict(side, priceNum(o.price), o.currency, fair);
    const ratioTxt = pv.ratio ? `（约公允价${pv.ratio >= 1 ? pv.ratio.toFixed(1) + '倍' : Math.round(pv.ratio * 100) + '%'}）` : '';
    const anchor = `〔系统估价：公允价≈${formatFairRange(fair)}；玩家定价判级：${VERDICT_LABEL[pv.verdict]}${ratioTxt}${fair.strategic ? '；战略级·宜以物换物' : ''}〕`;
    const pitch = quoteContext(m);
    return side === 'buy'
      ? `${m.id} 求购：玩家想买 ${base}，预算 ${o.price || '面议'} ${o.currency || '乐园币'}；玩家留言：${o.note || '无'} ${pitch} ${anchor}`
      : `${m.id} 出售：玩家想卖 ${base}，期望 ${o.price || '面议'} ${o.currency || '乐园币'}；玩家留言：${o.note || '无'} ${pitch} ${anchor}`;
  }).join('\n');
  const user = `玩家挂出的帖子如下，请为每个帖子生成 2~4 条新增报价/出价（余位只有 1 时只补 1 条）：\n${postsDesc}\n\n【按估价锚点反应·务必执行】每帖末〔系统估价〕已给出该物公允价与玩家定价判级，据此回应：\n- 判级「离谱虚高」(出售要价远超公允价)→ 至少 1~2 条买家**戳破并拒绝/嘲笑/劝阻**，note 直说品级评分配不上这价，price 给贴近公允价的诚实出价，绝不照单全收。\n- 判级「严重偏离」(求购预算远低于公允价)→ 至少 1~2 条卖家**拒绝/调侃这点钱买不到、劝其加价**，price 给该档真实售价当还价，note 写明「加到 X 才有人卖」。\n- 判级「接近公允/偏高/偏低」→ 正常砍价还价，报价落在公允价区间附近。\n- 面议(玩家没填价)→ 按公允价主动给出合理报价。\n离谱定价必须有人说实话，切忌全场假装能成交；语气贴合各契约者人设(毒舌奸商/老好心前辈/看热闹/就事论事的行家)。\n\n只输出 JSON：{"quotes":[{"postId":"<帖子号如 M_5>","fromName":"昵称","fromTier":"三阶·Lv.25","fromTag":"契约者","barter":false,"itemName":"(求购帖=你提供的物品名；出售帖纯现金收购留空，以物换物则填你拿出交换的物品名)","gradeDesc":"品质色","category":"分类","subType":"类型细分","origin":"产地","combatStat":"攻防数值","durability":"耐久","requirement":"装备需求","affix":"词缀","score":"评分","effect":"效果","intro":"简介","appearance":"逐部件外观","killCount":"杀敌数(武器)","qty":1,"price":数字,"currency":"乐园币","note":"留言"}]}（求购帖的卖家报价务必填全 origin/subType/combatStat/durability/requirement/affix/score/effect/intro/appearance 等固定格式字段；出售帖：纯现金收购 barter:false 只给 price/currency/note，以物换物则 barter:true 并把换购物品按上述固定格式字段写全、price=额外找补现金/平换填0）`;
  const request = beginChannel(C.setRefreshing, () => useChannel.getState().refreshing);
  try {
    const { content, traceId } = await apiChatFallback(chain, [{ role: 'system', content: sys }, { role: 'user', content: user }], { promptTask: 'marketQuotes', signal: request.signal, timeoutMs: 60000 });
    if (!request.current() || !useChannel.getState().settings.enabled) return;
    const j = parseEntryJson(content);
    const arr = Array.isArray(j?.quotes) ? j.quotes : [];
    const byPost: Record<string, any[]> = Object.create(null);
    const qPlayerName = (prof.name || '主角').split('|')[0].trim();
    const rejected = rejectionSummary();
    const posts = new Map(open.map(m => [m.id,m]));
    const quoteKey = (q: { fromName: string; price: number; currency: string; itemName?: string; qty?: number; barter?: boolean }) =>
      JSON.stringify([readAuthorName(q.fromName), Number(q.price), q.currency || '乐园币', q.itemName ?? '', Number(q.qty) || 1, !!q.barter]);
    const seen = new Map(open.map(m => [m.id, new Set((m.quotes ?? []).map(quoteKey))]));
    for (const q of arr) {
      const pid = String(q?.postId ?? '');
      const post = posts.get(pid);
      if (!post) { rejected.skip('postId 不在待报价清单'); continue; }
      if (!amount(q?.price) || !amount(q.qty ?? 1, 1)) { rejected.skip('price 或 qty 不是有效整数'); continue; }
      if (isPlayerAuthor(q.fromName, qPlayerName)) { rejected.skip('出价人冒用玩家'); continue; }
      const itemName = typeof q.itemName === 'string' ? q.itemName.trim() : '';
      const barter = post.kind === 'sell' && itemName && (q.barter === true || itemName !== post.offer?.itemName);
      if (!barter && Number(q.price) === 0) { rejected.skip('非换物报价不能为零'); continue; }
      const key = quoteKey(q);
      if (seen.get(pid)?.has(key)) { rejected.skip('与已有报价重复'); continue; }
      seen.get(pid)?.add(key);
      (byPost[pid] ??= []).push(q);
    }
    let total = 0;
    for (const [pid, received] of Object.entries(byPost)) {
      const post = open.find(m => m.id === pid);
      if (!post || useChannel.getState().messages.find(m => m.id === pid) !== post) continue;
      const qs = received.slice(0, 4 - (post.quotes?.length ?? 0));
      useChannel.getState().addQuotes(pid, qs.map((q) => ({
        fromName: String(q.fromName ?? '某契约者').split('|')[0].trim(),
        fromTier: q.fromTier, fromTag: q.fromTag, barter: q.barter === true,
        itemName: q.itemName, category: q.category, gradeDesc: q.gradeDesc, qty: Number(q.qty) || 1,
        price: Number(q.price) || 0, currency: q.currency || '乐园币', note: q.note,
        // 固定格式完整字段（卖家报价的物品属性，供详情展示 + 购买带入）
        origin: q.origin, subType: q.subType, combatStat: q.combatStat, durability: q.durability,
        requirement: q.requirement, affix: q.affix, score: q.score != null ? String(q.score) : undefined,
        effect: q.effect, intro: q.intro, appearance: q.appearance,
        killCount: q.killCount != null ? String(q.killCount) : undefined,
      })));
      total += qs.length;
    }
    if (!total && open.some(m => useChannel.getState().messages.find(item => item.id === m.id) === m)) {
      const error = !j ? '报价无法解析为 JSON 对象' : !Array.isArray(j.quotes) ? '缺少 quotes 数组'
        : !arr.length ? 'quotes 为空' : rejected.explain();
      reportGenerationFailure({ label: '交易频道报价', error, reply: content, traceId, stage: '校验' });
    }
    console.log(`[Channel] 为 ${Object.keys(byPost).length} 个玩家帖生成 ${total} 条报价`);
  } catch (e: any) { console.warn('[Channel] 报价生成失败:', e?.message ?? e); }
  finally { request.release(); }
}
