import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { isLockedKey, lkNpcField } from '../../store/lockStore';
import { isCompanionTag } from '../petEvolution';
import { castNames } from './castScene';
import type { VerifiedPatch } from './protocol';
import { usePlayer } from '../../store/playerStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { sameWorld } from '../worldScope';
import { MvuValidationError } from './validation';
import { checkTime } from './game';
import { isMvuHub as hub } from './localCurrency';

type Data = Record<string, unknown>;
const field = (v: unknown, k: string) => {
  const text = v && typeof v === 'object' && Object.hasOwn(v, k) ? Reflect.get(v, k) : undefined;
  return typeof text === 'string' ? text.trim() : '';
};

// 只在玩家主动入场、正文确认抵达、世界时间和地点及任务公告相互吻合时补建世界记录。
// 在普通回合中 /世界/名称 仍完全只读，不能用任务名、地名或预告请求切换世界。
export function planArrival(next: Data, input: string, narrative: string, repairs: string[], patch?: VerifiedPatch) {
  const origin = useMisc.getState();
  if (!hub(origin.worldName) || !Array.isArray(next.新增任务) || !next.新增任务.length) return;
  const action = input.trim();
  if (!/^(?:我|本人)?(?:现在|立即|直接|选择|确认|决定|主动|立刻|开始|马上|提前|申请|要|想要){0,3}(?:进入|前往|传送至|传送到|开启|开始)(?:[^。！？?!\n]{0,48}世界)(?:[。！!]?)$/u.test(action) ||
      /取消|不要|别进|不去|预览|查看|如果|假如|是否|等待|[？?]/.test(action)) return;
  const worldTime = field(next.世界, '时间');
  const place = field(next.世界, '地点');
  const worldName = /^([\p{Script=Han}A-Za-z0-9]{2,24})[·・]/u.exec(worldTime)?.[1];
  if (!worldName || hub(worldName) || /^(?:未知|未命名|当前|试炼|衍生|任务)?世界$|^(?:未知|待定|主神空间)$/.test(worldName) ||
      !place.replace('・', '·').startsWith(worldName + '·') || !/\d{1,2}[:：]\d{2}/.test(worldTime)) return;
  const prose = narrative.replace(/<(state|upstore|think|analysis|edit|updatevariable)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g, '');
  const arrived = prose.split(/[。！？\n，,；;]/).find(part =>
    !/尚未|未能|没有|无法|取消|失败|即将|准备|预告|如果|假如|可能|听说|回忆|预览|并非|未完成/.test(part) &&
    (/(?:衍生|任务|试炼)世界(?:锚定|传送)(?:完毕|完成|成功)/.test(part) ||
      (part.includes(worldName) && /(?:你|主角|契约者)(?:已经|已|正式|成功)(?:进入|抵达|到达)|已进入(?:任务|衍生|试炼)?世界/.test(part))));
  const region = prose.split('\n').some(line => {
    const label = /^\s*>?\s*(?:任务区域|当前世界|世界名称|任务世界)\s*[：:]\s*([^·・\s，。｜|]+)/.exec(line);
    return label?.[1] === worldName;
  });
  if (!arrived || !region) return;
  const destination = prose.slice(prose.indexOf(arrived) + arrived.length);
  const prior = useNpc.getState().npcs;
  const visible = next.在场NPC;
  // 仅在 MVU 没写在场状态时才推断跨世界是否同行。显式 true 即使与旧值相同也有意义。
  const specified = new Set(patch?.operations.flatMap(op =>
    op.op === 'replace' && typeof op.value === 'boolean' ? [op.path] : []));
  const leaving = Object.values(prior).filter(n => !specified.has('/在场NPC/' + n.id + '/在场') && n.onScene && !n.isDead && !n.archived && !n.partyMember &&
    !n.isCanonLocked && !isCompanionTag(n) && !isLockedKey(lkNpcField(n.id, 'onScene')) &&
    !!visible && typeof visible === 'object' && Object.hasOwn(visible, n.id) &&
    Reflect.get(visible, n.id)?.在场 === true && !castNames(n).some(name => destination.includes(name)));
  const declared = field(next.世界, '名称');
  if (declared !== origin.worldName && declared !== worldName) return;
  const wr = useWorldRecord.getState();
  const active = wr.getActive();
  if (active && !hub(active.name) && !sameWorld(active.name, worldName))
    throw new MvuValidationError('MVU 入场失败：世界记录中仍有其他活动世界，请核对当前世界。');
  checkTime('', worldTime);
  if (declared === worldName) (next.世界 as Data).名称 = origin.worldName;
  repairs.push('已核对入场指令、抵达正文和任务区域，补登记任务世界「' + worldName + '」');
  if (field(next.杂项, '轮回历') === worldTime) {
    (next.杂项 as Data).轮回历 = origin.paradiseTime;
    repairs.push('任务世界时刻只写入世界时间，保留原轮回历');
  }
  if (leaving.length) repairs.push('原场景中未同行的 ' + leaving.length + ' 名人物离场，保留档案');
  const entry = { worldName, worldTime };
  return {
    entry,
    apply() {
      const live = useMisc.getState();
      const records = useWorldRecord.getState();
      if (live.worldName !== origin.worldName || live.lastWorldSettleAt !== origin.lastWorldSettleAt ||
          records.activeId !== wr.activeId || records.records !== wr.records || live.worldTime !== worldTime)
        throw new MvuValidationError('MVU 入场失败：原世界或记录已发生变化，请重新核对。');
      if (!active || !sameWorld(active.name, worldName)) {
        records.activateWorld({ name: worldName, tier: usePlayer.getState().profile.tier, turn: live.turnCount, worldTime });
      }
      for (const n of leaving) {
        const api = useNpc.getState();
        const now = api.npcs[n.id];
        if (now?.onScene && now.name === n.name && !now.partyMember && !isLockedKey(lkNpcField(n.id, 'onScene')))
          api.upsertNpc(n.id, { onScene: false, lastSeenTurn: live.turnCount });
      }
      live.setTime(entry, true);
    },
  };
}
