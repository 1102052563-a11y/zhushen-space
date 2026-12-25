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

// 仅依据 MVU 中的世界名称或同时更新的时间与地点识别入场。
// 乐园中的独立任务不触发切换，也不从正文措辞推断任务归属。
export function planArrival(next: Data, _input: string, narrative: string, repairs: string[], patch?: VerifiedPatch) {
  const origin = useMisc.getState();
  if (!hub(origin.worldName)) return;
  const worldTime = field(next.世界, '时间');
  const place = field(next.世界, '地点');
  const declared = field(next.世界, '名称');
  const explicit = declared !== origin.worldName && !hub(declared);
  const fromTime = /^([\p{Script=Han}A-Za-z0-9]{2,24})[·・]/u.exec(worldTime)?.[1];
  const worldName = explicit ? declared : fromTime;
  if (!worldName || hub(worldName) || !worldTime || worldTime === origin.worldTime) return;
  if (explicit) {
    if (!/^[\p{L}\p{N}·・—_ -]{1,64}$/u.test(worldName)) return;
  } else if (!Array.isArray(next.新增任务) || !next.新增任务.length ||
      !place.replace('・', '·').startsWith(worldName + '·') || !/\d{1,2}[:：]\d{2}/.test(worldTime)) return;
  const destination = narrative.replace(/<(state|upstore|think|analysis|edit|updatevariable)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const prior = useNpc.getState().npcs;
  const visible = next.在场NPC;
  // 仅在 MVU 没写在场状态时才推断跨世界是否同行。显式 true 即使与旧值相同也有意义。
  const specified = new Set(patch?.operations.flatMap(op =>
    op.op === 'replace' && typeof op.value === 'boolean' ? [op.path] : []));
  const leaving = Object.values(prior).filter(n => !specified.has('/在场NPC/' + n.id + '/在场') && n.onScene && !n.isDead && !n.archived && !n.partyMember &&
    !n.isCanonLocked && !isCompanionTag(n) && !isLockedKey(lkNpcField(n.id, 'onScene')) &&
    !!visible && typeof visible === 'object' && Object.hasOwn(visible, n.id) &&
    Reflect.get(visible, n.id)?.在场 === true && !castNames(n).some(name => destination.includes(name)));
  const wr = useWorldRecord.getState();
  const active = wr.getActive();
  if (active && !hub(active.name) && !sameWorld(active.name, worldName))
    throw new MvuValidationError('MVU 入场失败：世界记录中仍有其他活动世界，请核对当前世界。');
  checkTime('', worldTime);
  if (declared === worldName) (next.世界 as Data).名称 = origin.worldName;
  repairs.push('已按 MVU 入场信息登记任务世界「' + worldName + '」');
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
