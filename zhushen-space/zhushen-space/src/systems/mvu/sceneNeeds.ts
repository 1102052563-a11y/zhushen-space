import { loadoutCues as cue, loadoutNeeds, type LoadoutNeeds } from './loadoutGuide';
import { needsTradeGuide } from './tradeGuide';

const inactive = /回忆|回想|复盘|谈起|聊起|聊到|讨论|听说|上次|曾经|昨天|如果|假如|假设|打听|是否|要不要|能否|没|未(?:曾|能|将|把|给|接|换|学|获|借|还|收)|拒绝|取消|放弃|禁止|避免|不(?:打算|想|会|能|要|愿|再|准|曾|把|将|给|借|还|接|换|收|学|买|卖|送|拿|用)|吗$/;
const separate = /并(?:且)?|接着|然后|随后|同时|之后|又|再|后(?=学|习得|领悟|获得|换|穿|佩戴)/;
const list = /以及|[、与和及]/;
const handoff = /借给|借出|借来|还给|分给|分发给|匀给|塞给|递来|送了|给了|(?:递|交|放|塞)(?:到|进|入|在).{1,10}(?:手中|手上|手里|掌心|怀里|怀中)/;
const received = /递来|(?:递给|交给|借给|还给|分给|塞给|给了|送了)了?(?:我|主角|B1|你)|(?:递|交|放|塞)(?:到|进|入|在)了?(?:我|你|主角|B1)的?(?:手中|手上|手里|掌心|怀里|怀中)|(?:^|我|你|主角|B1|从.{1,15})(?:伸手|顺手|直接|缓缓)?(?:接过|借来)/;
const exchange = /换(?:取|得|回|来|到)|(?:用|拿(?!着|起)|以).{0,19}?[^更替]换(?!上|下|装|掉)/;
const accept = /^(?:好[的吧啊]?|行|可以|同意|接受|确认|成交|(?:我)?(?:都|全)要了?|(?:都|全)?包起来|就它了|就按这个来|照价|就(?:要|选|给我)?[这那](?:一)?[个把件瓶本份批种]吧?|再来一[个把件瓶本份])[。！!\s]*$/;
const quote = /(?:售价|标价|报价|要价|一口价|卖你|卖给你)|[\d一二三四五六七八九十百千万两]+(?:个|枚)?(?:乐园币|灵魂钱币|魂币|[金银铜]币|元|块钱|文钱)/;

function goods(text: string): boolean {
  return cue.items.test(text) || cue.equip.test(text) || /止血草|药瓶|铁矿|绷带|水壶|口粮|信物|信件|药丸|药粉|疗伤药/.test(text);
}

// 并列的名词可共用“获得”动作，另一个动词有自己的作用范围。
function mixed(action: string, add: (need: LoadoutNeeds) => void) {
  if (!list.test(action) || !(cue.acquire.test(action) || cue.craft.test(action) || cue.wear.test(action))) return;
  const [first, ...rest] = action.split(list);
  add(loadoutNeeds(first, '', ''));
  for (const part of rest) {
    if (cue.acquire.test(part) || cue.wear.test(part) || cue.grow.test(part) || cue.learn.test(part) || cue.craft.test(part)) {
      add(loadoutNeeds(part, '', ''));
    } else if (cue.acquire.test(first) && (goods(part) || cue.ability.test(part) || cue.honor.test(part)) &&
      !/使用|修复|出售|转交|交给|赠送|服用|施放|释放/.test(part)) {
      add(loadoutNeeds('获得' + part, '', ''));
    }
  }
}

/** 仅返回本轮需要额外展开的规则。意图不代表成交或入库，实际结算仍按原协议。 */
export function sceneNeeds(input: string, story: string, recent: string): LoadoutNeeds & { trade: boolean } {
  const extra: LoadoutNeeds & { trade: boolean } = { item: false, gear: false, skill: false, honors: false, trade: false };
  let original: LoadoutNeeds | undefined;
  function add(need: LoadoutNeeds) {
    original ??= loadoutNeeds(input, story, recent);
    for (const k of ['item', 'gear', 'skill', 'honors', 'wear'] as const) {
      if (need[k] && !original[k]) extra[k] = true;
    }
  }
  function receive(text: string) {
    if (!goods(text)) return;
    add(loadoutNeeds('获得' + text, '', ''));
    mixed('获得' + text, add);
  }

  for (const line of (input + '\n' + story).split(/[，,。！？!?；;\n]/u)) {
    if (!line || inactive.test(line)) continue;
    const actions = line.trim().split(separate);
    for (const text of actions) {
      if (!text) continue;
      if (actions.length > 1) add(loadoutNeeds(text, '', ''));
      mixed(text, add);
      if (!goods(text) || /自己(?:的)?(?:手|怀)|给了?.{0,12}(?:微笑|眼神|建议|机会|任务)/.test(text)) continue;
      if (handoff.test(text)) extra.trade = true;
      const swap = exchange.exec(text);
      if (swap) {
        // 只按换入物品选模板，不把交出的物品再建一次。
        const target = text.slice(swap.index + swap[0].length);
        if (goods(target)) {
          extra.trade = true;
          receive(target);
        }
      } else if (received.test(text) && !/接过(?:话头|话茬)|(?:我|你)(?:将|把).{1,24}(?:给|入|进|到)/.test(text)) {
        receive(text);
      }
    }
  }
  if (accept.test(input.trim())) {
    // 只承接最近一条报价，避免带出更早的货品或用普通闲聊恢复旧交易。
    const last = recent.slice(-180).split(/[。！？!?\n]/u).filter(s => /[\u4e00-\u9fff]/.test(s)).at(-1) ?? '';
    if (quote.test(last) && !inactive.test(last) && !/卖出|收入|付款|成交了|已成交|售罄|买了|买下/.test(last) && goods(last)) {
      extra.trade = true;
      receive(last);
    }
  }
  if (extra.trade && needsTradeGuide(input, story, recent)) extra.trade = false;
  return extra;
}
