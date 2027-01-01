import { sourceClaim } from './sourceFooter';
import { isRealmOpening } from '../realmIdentity';
import { isLockedKey, lkPlayerField } from '../../store/lockStore';
import { useGame } from '../../store/gameStore';
import { usePlayer } from '../../store/playerStore';
import type { captureTurnValues } from '../turnChanges';
import { isHomeWorld, sameWorld } from '../worldScope';
import type { MvuSettlement } from './narrative';
import { settleWorldSource } from '../worldSource';

type Snapshot = ReturnType<typeof captureTurnValues>;

/** 主角已登记、明确有蓝耗的能力被实际使用才提示。不从修辞、未遂或建议动作直接扣蓝。 */
export function costCheck(before: Snapshot, after: Snapshot, story: string) {
  if (before.player.mp !== after.player.mp) return [];
  const actor = before.characters.B1;
  const hints = new Set<string>();
  for (const skill of [...(actor?.traits ?? []), ...(actor?.skills ?? [])]) {
    const name = skill.name?.trim();
    if (!name || name.length < 2 || !story.includes(name)) continue;
    const cost = /(?:消耗|花费|耗费|耗)\s*([1-9]\d{0,4})\s*点?\s*(?:能量|法力|EP|MP)/i.exec(skill.effect ?? '');
    if (!cost) continue;
    const used = story.split(/[。！？\n]/).some(line => {
      const pos = line.indexOf(name);
      if (pos < 0) return false;
      const prev = line.slice(Math.max(0, pos - 26), pos);
      const next = line.slice(pos + name.length, pos + name.length + 14);
      return !/(?:不再|不必|不要|停止|[未没不]|打算|准备|如果|能否|尚未|没有|还没|无法|要不要|免耗|无消耗)/.test(prev) &&
        !/^(?:受阻|失败|未发动|无法|免耗)/.test(next) &&
        (/(?:使用|施展|施放|开启|发动|专注|动用|这是|[以用])(?:一次|了)?[“「【『《]?$/.test(prev) ||
          /^(?:贴地|辨出|探出|听出|感应到)/.test(next));
    });
    if (used) hints.add('「' + name + '」注明每次消耗 ' + cost[1] + ' 点能量，本回合能量仍为 ' + after.player.mp + '。请核对是否实际发动或有回复。');
  }
  return [...hints];
}


/** 玩家与正文均明确使用同一项能力，且只有唯一固定消耗时才按登记值扣一次。 */
export function fixedActionCost(before: Snapshot, after: Snapshot, action: string, story: string) {
  if (before.player.mp !== after.player.mp || before.player.maxMp !== after.player.maxMp ||
      before.worldName !== after.worldName || !action || !story || isRealmOpening(action)) return;
  const actor = before.characters.B1;
  const known = [...(actor?.traits ?? []), ...(actor?.skills ?? [])];
  const input = action.split(/\n(?:【(?:检定|本轮判定|骰点|D20|行动检定|场外)|<dice\b)/i)[0].trim();
  const storyText=story.replace(/<(?:UpdateVariable|state|dnd-check|choices)\b[^>]*>[\s\S]*$/i,'');
  if (/回复(?:了)?\s*\d+|恢复.{0,10}(?:法力|能量|MP|EP)|(?:法力|能量|MP|EP).{0,8}(?:恢复|回复|回满|不变|不减|已扣|剩余|还剩)|免[除耗]|减免|折扣|免费|零消耗|无消耗|不耗|耗尽|发动失败|未生效|回蓝|补充能量|休息|冥想|睡眠|透支|冲突|返还|反噬|重掷|连续|两次|二次|[2-9]次|多次/i.test(storyText+input)) return;
  const found=known.filter(x => x.name?.trim().length>=2 && input.includes(x.name.trim()) && storyText.includes(x.name.trim()));
  if (found.length !== 1) return;
  const skill=found[0], name=skill.name.trim(), effect=skill.effect??'';
  const matches=[...effect.matchAll(/(?:消耗|花费|耗费|耗)\s*([1-9]\d{0,4})\s*点?\s*(?:能量|法力|EP|MP)(?!上限)/gi)];
  if (matches.length!==1 || /每(?:秒|分钟|回合|层|级)|持续消耗|被动|维持|可选|减免|无消耗|最多|至少|根据|按比例|有概率|额外|每隔|[％%~～]|(?:能量|法力)\s*(?:至|到|或|[-–—])/i.test(effect)) return;
  const cost=Number(matches[0][1]);
  if (before.player.mp<cost) return;
  const escape=(s:string)=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
  const hero=before.profile.name?.trim();
  const who = hero ? escape(hero)+'|你|我|主角' : '你|我|主角';
  const verb = '(?:发动|施展|施放|释放|启用|开启|使用|动用)(?:了|一次|了一次)?[“「【『《"]?'+escape(name)+'[”」】』》"]?';
  const userPattern = new RegExp('^(?:(?:'+who+')[：:]?)?(?:先|再|立刻|直接|现在|当场|主动|随即|选择|接着|随后|立即|小心地|尝试)*'+verb);
  const prose = new RegExp('(?:^|[，,。！!\\n；;])(?:'+who+')(?:主动|成功|再次|随即|选择|接着|随后|立即|先|再|直接|果断|已经|当场|立刻|便|又|轻轻|终于|同时|：|:)*'+verb,'g');
  const trimmed=input.replace(/\s+/g,'');
  if (/[？?]|如果|除非|打算|能否|是否|考虑|准备|不(?:要|再|去)?(?:使用|发动|开启)|让.{0,18}(?:使用|发动|开启)/.test(trimmed) ||
      trimmed.split(name).length!==2 || !userPattern.test(trimmed)) return;
  const lines=storyText.replace(/[ \t*_]/g,'').split(/[。！？\n!?]/)
    .filter(s=>s.includes(name)&& !/若|能否|是否|打算|准备|未能|失败|不成|取消|中止|放弃|之前|上次|曾经|并未|没有|只是|尚未|还没|的话|不能|未遂|[“「『"].{0,40}(?:你|我)/.test(s));
  if (lines.flatMap(s=>[...s.matchAll(prose)]).length!==1) return;
  return {name,cost};
}

export function applyActionCost(before: Snapshot, after: Snapshot, input: string, text: string, mvu:MvuSettlement) {
  if (mvu.plan.pending || mvu.energyWritten || mvu.issues?.length || mvu.receipt?.checks?.length ||
      mvu.powerSkips?.length || isLockedKey(lkPlayerField('mp'))) return;
  const claim=fixedActionCost(before,after,input,text);
  if (!claim || useGame.getState().player.mp!==before.player.mp) return;
  useGame.getState().setPlayerField('mp',before.player.mp-claim.cost);
  (mvu.repairs??=[]).push('本轮明确发动「'+claim.name+'」，变量遗漏消耗，已按能力记录扣除 '+claim.cost+' 点能量。');
  mvu.energyWritten=true;
}

/** 正式回合按入档实绩记账。无回合号的旧版公示核对只兼容唯一且可核实的归档。 */
export function checkSource(before: Snapshot, after: Snapshot, text: string, mvu: MvuSettlement, turn?: number) {
  if (turn !== undefined) {
    const { entries, warning } = settleWorldSource(before, turn, text, 'mvu');
    if (entries.length) {
      const detail = entries.map(e => e.label + ' +' + e.amount + '%').join('、');
      (mvu.repairs ??= []).push('世界之源 · ' + detail + '，累计 ' + entries.at(-1)!.total + '%。');
    }
    return warning;
  }
  if (!sameWorld(before.worldName, after.worldName) || isHomeWorld(after.worldName)) return;
  const blocks = [...text.matchAll(/<世界之源>([^<>]{1,800})<\/世界之源>/g)];
  if (blocks.length !== 1) return;
  const block = blocks[0][1].replace(/\*/g, '');
  const claim = sourceClaim(block);
  if (!claim) return;
  const { total, detail, gains: earned } = claim;
  const current = after.profile.worldSource ?? 0;
  if (current === total) return;
  const completed = after.archivedTasks.filter(t => t.name.length >= 2 && detail.includes(t.name) && sameWorld(t.worldName, after.worldName) &&
    /^(?:已)?(?:达成|完成|成功)$/.test(t.status) && before.tasks.some(b => b.id === t.id) && !before.archivedTasks.some(b => b.id === t.id));
  const paid = Math.round(current * 10) + earned === Math.round(total * 10) && earned > 0 && total <= 100;
  if (paid && current === (before.profile.worldSource ?? 0) && completed.length === 1 &&
      !/预计|预告|待领|待结算|可能|尚未|未完成|获得上限|扣除|失败|[-−－]\s*\d+\s*[%％]/.test(detail) &&
      !mvu.sourceWritten && !mvu.issues?.length && !mvu.receipt?.checks?.length && !isLockedKey(lkPlayerField('worldSource'))) {
    usePlayer.getState().setProfile({ worldSource: total });
    (mvu.repairs ??= []).push('「' + completed[0].name + '」的完成记录、奖励分项与累计值一致，世界之源已按本轮公示从 ' + current + '% 补到 ' + total + '%。');
    return;
  }
  return '正文公示世界之源 ' + total + '%，存档为 ' + current + '%。两项不一致，未自动改写。';
}
