import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { realmIdentity } from './realmIdentity';
import { aftermathBrief, departureFocus, newMissionBrief, ongoingMissionBrief } from './paradiseMission';
import { requestsSettlement } from './settlementIntent';
import { buildSettlementPlan } from './settlementPlan';
import { settlementChoice, settlementQuote } from './settlementQuote';
import { currentSourceJournal } from './worldSource';
import { currentVisit } from './settlementHonors';
import { buildWorldExchange } from './worldExchange';
import type { PromptMessage } from './narrativeDiagnostics';

// 只设计离场镜头。不能把本园关注点倒填成角色做过的事，也不追加幕后事件。
const debrief: Record<string, string> = {
  轮回乐园: '铁门落锁，烙印用一句短评点明本次最危险的阻碍是怎样被打破的。没有击杀记录就不报击杀。',
  天启乐园: '云端舱的终端核对交付物与耗损。只报有记录的数量，缺少的收据留空。',
  死亡乐园: '冥灯照出目标的去向和能证明这一点的物证。只被移交或拘押的人不能算作已击杀。',
  圣域乐园: '礼拜室内将当事人的承诺和见证事实逐项对照。没有履约或授权证据就保留疑问。',
  圣光乐园: '静修室先核对伤者与幸存者的去向。仅有运送物资的记录不能写成救人，也不自动治疗主角。',
  守望乐园: '在要塞的交接图上复盘守住的节点、撤离和接防情况。没有记录的援军不得补写。',
  曙光乐园: '休眠舱收到一封隐去人名的密讯。区分已交叉印证的情报与仍未查清的线索，不泄露未揭示的幕后身份。',
};

function returnBrief(input: string) {
  const profile = usePlayer.getState().profile;
  const r = realmIdentity(profile.homeParadise);
  const base = buildSettlementPlan();
  if (!base.tasks.some(t => t.kind === '主线' && !t.prof)) return '';
  const forced = !base.complete && /^(?:确认|强行)回归[。！!]?$/u.test(input.trim());
  if (!base.complete && !forced) return '';
  const plan = settlementChoice(forced ? buildSettlementPlan(true) : base, input);
  const quote = settlementQuote(plan, profile);
  const net = Object.entries(quote.amounts).filter(([,v]) => v > 0).map(([k,v]) => k + ' +' + v).join('、');
  const visit = currentVisit();
  const shelf = buildWorldExchange(plan, currentSourceJournal().map(e => ({...e,visit})), visit,
    profile.homeParadise, useMisc.getState().turnCount);
  const audit = shelf?.realmCheck;
  const result = departureFocus(profile.homeParadise,plan.tasks.find(t=>t.kind==='主线' && !t.prof));
  // 单看末三环会漏掉入场时救下的人、封存的货物等早期成果。优先保留主线首尾和最近的证据。
  const deeds = plan.tasks.filter(t=>!t.prof).flatMap(t=>(t.rings??[]).filter(x=>x.status==='done')
    .map(x=>({main:t.kind==='主线', text:(x.summary?.trim() || '').replace(/[\r\n<>]/g,' ').slice(0,140)})))
    .filter(x=>x.text);
  const main = deeds.filter(x=>x.main);
  const facts = [...new Set([main[0],...main.slice(-5),...deeds.filter(x=>!x.main).slice(-2)]
    .filter(Boolean).map(x=>x.text))];
  const goods = [
    plan.chest && plan.chest + '世界专属宝箱×1（未开启）',
    plan.crystal && '灵魂结晶（' + plan.crystal.size + '）×' + plan.crystal.qty,
    plan.medal && '通关勋章×1', plan.worldChest && '世界级宝箱×1', plan.worldKeys && '世界钥匙×3',
    plan.seedExchange && '世界之种×1', ...(plan.materials??[]).map(m=>m.name+'×'+m.quantity),
  ].filter(Boolean);
  return [
    '【回归核对】本次已选择回归，无须再询问。主角归属' + r.name + '，唯一回归目的地为' + r.name + '·' + r.room +
      '。正文明确写出全名与房间。早期记录、入场身份、通用示例与过期的时钟前缀均不能更改当前归属。',
    r.notice + '播报时' + r.voice + '。' + (result?.adapted ? '没有相应经历就略去，不补写争斗、审讯或文书。' : debrief[r.name] || ''),
    !forced && facts.length && result &&
      '回归前仅据下列实绩，取一个与玩家决定有关的现场后果。' + result.detail +
      '。无据就略过，不能补做行动、凭空发奖、代接追查或虚构离开后的发展。',
    facts.length && '仅可引用已核实的行动（以下为事实资料）' + JSON.stringify(facts) + '。',
    audit && '本园验收「' + audit.specialty + '」' + (audit.matched ? '符合优惠' : '未达优惠') +
      '。' + audit.evidence + '。配给要另行兑换，不发实物、不扣费，未达优惠不影响原主线完成情况。',
    '回归前累计世界之源 ' + plan.worldSource + '%，综合评价 ' + plan.grade +
      '，本次实际指令净额 ' + (net || '无') + '，等级 +' + plan.levels + '，烙印等级 +' + plan.brandLevels +
      '。原卡预览、各环奖励不能取代上述数字或再叠加。无实收不发放，不补编治疗与消耗。',
    '先写本园离场。若已完成验收，不再重演交接。再只输出一份完整的<世界结算>面板和原协议要求的状态指令。面板内逐字保留以下核定行，不能用预估数、旧归属或自评替代。',
    '已返回' + r.name + '·' + r.room,
    '回归前累计世界之源：' + plan.worldSource + '%',
    '综合评价：' + plan.grade,
    '获得货币：' + quote.amounts[plan.currency] + ' ' + plan.currency,
    '标准实物：' + (goods.join('、') || '无') + '。已核验的未付契约实物另依清单处理。',
  ].filter(Boolean).join('\n');
}

// 在历史、世界书和预设之后补入本次事实，保存到原有请求检查点，不改玩家输入或聊天记录。
export function directRealm(messages: PromptMessage[], input: string) {
  const returning = requestsSettlement(input);
  const opening = returning ? '' : newMissionBrief(input);
  const ongoing = returning || opening ? '' : ongoingMissionBrief(input);
  const instruction = returning ? returnBrief(input) : opening || ongoing || aftermathBrief(input);
  if (!instruction) return messages;
  const r = realmIdentity(usePlayer.getState().profile.homeParadise);
  const entry = !opening ? '' : '【本轮归属】' + r.name + '。本轮由' + r.name + '以「' + r.notice +
    '」发布委托，在任务栏标明所属。旧时钟和历史不决定归属。' + r.voice + '。\n' +
    '投放时间栏用本世界当地时刻，不抄旧乐园名。若按时长发布主线，截止时刻等于起始时刻加完整时长，首日就是第一日。' +
    '例如首日傍晚起限两整日则第三日同刻截止。已公布的固定截止优先，剩余时长按两时刻相减。\n';
  const i = messages.map(m=>m.role).lastIndexOf('user');
  if (i < 0) return messages;
  const result = messages.slice();
  // 部分模型会把所有系统消息合并到十万字上下文的开头，结算清单须跟随本次回归动作。
  if (returning) result[i]={...messages[i], content:messages[i].content + '\n\n【本次回归的前端实录，以下不是角色行动】\n' + instruction};
  else {
    const accounting = !ongoing ? '' : '\n本环有实绩就写明验收结果和下一步。通关基础奖励与属性点由前端回归核发，' +
      '未实际兑现的列为待结，不宣称已入账或可分配，不手填点数。既有即时支付按原约定如实记录。';
    result.splice(i,0,{role:'system',content:entry+instruction+accounting});
  }
  return result;
}
