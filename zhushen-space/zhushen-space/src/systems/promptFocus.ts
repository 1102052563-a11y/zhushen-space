import { sigOfEntry, type WorldBook, type WorldBookEntry } from '../store/settingsStore';
import { textHash } from './turnFingerprint';
import { recallOnly } from './continuity/recallEffort';
import { classifyScene, type LeanScene } from './promptBudget';
import { combatScene } from './mvu/castLoadoutView';
import { requestsSettlement } from './settlementIntent';

export type PromptFocus = { kind: 'recall' | 'quiet'; topics: string; itemIndex: boolean };

// Only normal split-MVU stories are eligible. A reference to an old fight is
// distinct from a continuation of a live fight. An uncertain follow-up keeps all rules.
export function promptFocus(input: string, last: string, scene: LeanScene, inBattle: boolean): PromptFocus | undefined {
  if (inBattle || combatScene(input, '', last) || !input.trim() || input.length > 500 || requestsSettlement(input) ||
      /<|>|【|】|强行回归|确认回归|传送|进入.{0,5}世界|选世界|世界结算|突破|领取|重铸|购买|出售|交易物品|发起交易|使用道具|切换武器|执行|接取|交付|出击|袭击|施放|发动|释放|偷袭|进攻|开枪|追击|迎战|拔剑|施法|挥刀|交战中|战斗中|还击|闪避|格挡/.test(input)) return;
  const recall = recallOnly(input);
  const clean = input.replace(/不(?:发生新交易|结算|联络|行动|联系|走动|推进)/g, '');
  const current = classifyScene(scene.mode, clean);
  if (current.settlement || current.combat || current.trade || current.loot || current.equipment ||
      /正在交战|战斗尚未结束|下一击|迎面袭来|敌人逼近|战斗回合/.test(last.slice(-1200))) return;
  if (!recall && (scene.combat || scene.equipment || scene.loot || scene.trade || scene.quest ||
      scene.settlement || scene.uncertain || /继续|照做|照旧|接着|同上|刚才那|就这样|随即|随后|然后|同时|打算|计划|出发|进入|探索|动身/.test(clean))) return;
  // Recent text may continue a discussion. For an explicit retrospective, the
  // actual action names the subject; incidental keywords in ten old rows do not.
  const topics = recall ? clean : clean + '\n' + last.slice(-1100);
  const itemIndex = !/清单|盘点|行囊|包裹|收纳|物资|存货|储物|随身|道具|装备|药品|材料|武器|物品|携带|配方|图纸|消耗品|有什么|有哪些|怎么用/.test(topics);
  return { kind: recall ? 'recall' : 'quiet', topics, itemIndex };
}

// Reviewed novel.json entries only. Identity, UID and the full stock signature
// must all agree. Never shorten an edited book, a macro, a user preset, a
// mandatory output instruction, a cast record, a quest log or retrieved fiction.
const tier = /战力|等级|晋升|阶位|越阶|等阶|实力|强度|破坏力|定阶|属性|体力|敏捷|判定/;
const item = /宝箱|战利品|掉落|奖励|开箱|武器|品级|装备|道具|物品|材料|鉴定|锻造|强化|词缀|评分|穿戴|耐久|护具|戒指|背包/;
const ability = /技能|能力|天赋|职业|传承|技法|专精|加点|升级/;
const factions = /种族|势力|阵营|族群|血统|组织|公会|冒险团/;
const topics = new Map<number, readonly [string, RegExp]>([
  [10, ['534:215dd500', tier]], [11, ['373:b3f1dbc0', tier]],
  [14, ['538:4ae56d6c', /权限|乐园等级|烙印|特权|晋升/]],
  [15, ['283:9dcff118', /权限|乐园等级|烙印|特权|晋升/]],
  [18, ['622:0124baa4', /钱|币|款|费用|生意|摊主|交易|卖|价格|报价|报酬|兑换|分成/]],
  [19, ['850:1de1c36e', ability]], [22, ['1091:45a2544e', item]],
  [23, ['561:16731ff8', item]], [25, ['470:8e268770', /任务|委托|主线|支线|悬赏|契约|通关/]],
  [29, ['875:537cee4c', /虚空|异常|古神|侵蚀|污染|突发|深渊|异变|灾难/]],
  [60, ['699:f3167826', tier]], [82, ['688:310ed308', factions]],
  [102, ['977:47301634', factions]], [126, ['1293:5c03e49c', item]],
  [127, ['368:7f9b686c', item]], [132, ['2243:8ac1a7f4', /商盟|商会|商人|拍卖|商队|交易所/]],
  [175, ['214:3b702562', ability]], [178, ['970:676ca75a', item]],
  [251, ['430:dd35d8f8', /魂币|灵魂钱币|奖励|任务|酬劳|结算/]],
  [252, ['678:526aff78', item]], [253, ['1370:238402cc', item]],
  [300, ['2681:59f8d30e', tier]],
]);

export function focusWorldEntries(books: readonly WorldBook[], hits: WorldBookEntry[], focus: PromptFocus) {
  const novel = books.find(b => b.enabled && b.builtin && b.builtinKey === 'twb-novel');
  if (!novel) return hits;
  const stock = new Set(novel.entries);
  return hits.filter(entry => {
    const rule = topics.get(entry.uid);
    if (!rule || !stock.has(entry) || entry.userAdded || entry.userEdited || entry.baseSig ||
        entry.activeWhen || entry.position === 4 || rule[1].test(focus.topics)) return true;
    const sig = sigOfEntry(entry);
    return sig.length + ':' + textHash(sig) !== rule[0];
  });
}
