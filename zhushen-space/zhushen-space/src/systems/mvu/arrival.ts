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
import { isRelaxedMvu } from './relaxed';

type Data = Record<string, unknown>;
const field = (v: unknown, k: string) => {
  const text = v && typeof v === 'object' && Object.hasOwn(v, k) ? Reflect.get(v, k) : undefined;
  return typeof text === 'string' ? text.trim() : '';
};

// 日期时钟不含地名时，仅认本轮同刻、点名进入该世界的经历。允许地点少写末级街道和分隔点。
function confirmsArrival(deeds: unknown, worldName: string, worldTime: string, place: string) {
  if (!Array.isArray(deeds) || deeds.length !== 1) return false;
  const [deed] = deeds;
  const arrival = /(?:传送(?:进入?|至|到)|进入|抵达)了?《([^》]+)》/;
  const travel = field(deed, '描述').split(/[。！？；，]/).find(line => arrival.test(line));
  if (field(deed, '时间') !== worldTime || !travel || arrival.exec(travel)?.[1] !== worldName ||
      /失败|中断|尚未|未能|未被|未进入|未抵达|未传送|即将|没有/.test(travel)) return false;
  const [district, ...site] = place.split(/[·・]/);
  const [area, ...address] = field(deed, '地点').split(/[·・]/);
  const local = address.join('');
  return district === area && local.length >= 2 && site.join('').startsWith(local);
}

// 仅由 MVU 中的世界名称或同时更新的时间、地点和任务识别入场。
// 正文不用固定公告，只核对与入场直接冲突的提示，避免把预告或失败的传送当作换世界。
export function planArrival(next: Data, input: string, narrative: string, repairs: string[], patch?: VerifiedPatch) {
  const origin = useMisc.getState();
  if (!hub(origin.worldName)) return;
  const worldTime = field(next.世界, '时间');
  const place = field(next.世界, '地点');
  const declared = field(next.世界, '名称');
  const explicit = declared !== origin.worldName && !hub(declared);
  const fromTime = /^([\p{Script=Han}A-Za-z0-9]{2,24})[·・]/u.exec(worldTime)?.[1];
  const worldName = explicit ? declared : fromTime;
  if (!worldName || hub(worldName) || !worldTime || worldTime === origin.worldTime) return;
  // 乐园时钟也可能带“轮回历·”前缀。普通跨世界任务不能凭这个前缀触发入场。
  if (!explicit && (/^轮回历/.test(worldName) || !place || hub(place.split(/[·・]/)[0]))) return;
  if (explicit) {
    if (!/^[\p{L}\p{N}·・—_ -]{1,64}$/u.test(worldName)) return;
  } else if (!Array.isArray(next.新增任务) || !next.新增任务.length || !/\d{1,2}[:：]\d{2}/.test(worldTime)) return;
  const relaxed = isRelaxedMvu();
  const destination = relaxed ? '' : narrative.replace(/<(state|upstore|think|analysis|edit|updatevariable)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const region = /任务区域\s*[：:]\s*([\p{L}\p{N}_ -]{1,64})[·・]/u.exec(destination)?.[1]?.trim();
  const replaced = (path: string) => patch?.operations.some(op => op.op === 'replace' && op.path === path);
  const checkPlace = !explicit || (relaxed && /[·・]/.test(place) && replaced('/世界/地点'));
  const qualified = place.replace('・', '·').startsWith(worldName + '·');
  // 时间写「世界·港城郊外车站 19:03」，地点可能从「港城郊外·西站」写起。
  // 主线起点必须与本轮时钟相同。仅有当地日期时，还须有同刻入场经历佐证地点。
  const district = place.split(/[·・]/, 1)[0].trim();
  const localTime = worldTime.slice(worldName.length + 1).trimStart();
  const localPlace = !qualified && fromTime === worldName && replaced('/世界/地点') && replaced('/世界/时间') &&
    district.length >= 2 && !hub(district) && !/^(?:第?\d|第[一二三四五六七八九十]+[天日])/.test(district) &&
    Array.isArray(next.新增任务) && next.新增任务.some(task => {
      if (field(task, '类型') !== '主线') return false;
      const start = field(task, '开始时间');
      return (start === worldTime && localTime.startsWith(district)) ||
        ((start === worldTime || start === localTime) && /^第[\d一二三四五六七八九十百零〇]+[日天]\s*\d{1,2}:\d{2}(?::\d{2})?$/.test(localTime) &&
          confirmsArrival(next.新增经历, worldName, worldTime, place));
    });
  if ((checkPlace && !qualified && !localPlace) ||
      (region && !sameWorld(region, worldName) && !(localPlace && region === district)) ||
      (explicit && fromTime && !sameWorld(fromTime, worldName)))
    throw new MvuValidationError('MVU 入场失败：时间、地点和任务区域的世界名不一致。');
  if (!relaxed) {
    const travel = destination.match(/[「“『"]?(?:衍生世界|任务世界|世界)?(?:即将|尚未|未能|正在)?(?:锚定|传送)(?:完毕|完成|成功|失败|中断)[」”』"]?|(?:已经|已)(?:抵达|进入)[^。！\n]{0,40}世界/g);
    const last = travel?.at(-1) ?? '';
    if (/失败|中断|即将|尚未|未能|正在/.test(last) ||
        /^[「“『"].*[」”』"]$/.test(last) ||
        /(?:能否|是否可以|可不可以|暂不|取消)(?:直接)?(?:传送|进入)/.test(input))
      throw new MvuValidationError('MVU 入场失败：本轮未确认进入任务世界，保留原世界。');
  }
  const prior = useNpc.getState().npcs;
  const visible = next.在场NPC;
  // 仅在 MVU 没写在场状态时才推断跨世界是否同行。显式 true 即使与旧值相同也有意义。
  const specified = new Set(patch?.operations.flatMap(op =>
    op.op === 'replace' && typeof op.value === 'boolean' ? [op.path] : []));
  const leaving = Object.values(prior).filter(n => !specified.has('/在场NPC/' + n.id + '/在场') && n.onScene && !n.isDead && !n.archived && !n.partyMember &&
    !n.isCanonLocked && !isCompanionTag(n) && !isLockedKey(lkNpcField(n.id, 'onScene')) &&
    !!visible && typeof visible === 'object' && Object.hasOwn(visible, n.id) &&
    Reflect.get(visible, n.id)?.在场 === true && (relaxed || !castNames(n).some(name => destination.includes(name))));
  const wr = useWorldRecord.getState();
  const active = wr.getActive();
  if (active && !hub(active.name) && !sameWorld(active.name, worldName))
    throw new MvuValidationError('MVU 入场失败：世界记录中仍有其他活动世界，请核对当前世界。');
  checkTime('', worldTime);
  if (localPlace) {
    (next.世界 as Data).地点 = worldName + '·' + place;
    repairs.push('已按主线开始时间补全入场地点的世界名「' + worldName + '」');
  }
  if (declared === worldName) (next.世界 as Data).名称 = origin.worldName;
  repairs.push('已按 MVU 入场信息登记任务世界「' + worldName + '」');
  const calendar = field(next.杂项, '轮回历');
  // 入场有时把“世界名·当地历法·日期时刻”去掉世界名前缀后又填进轮回历。只比对完整历法和日期，不能仅凭钟点相同覆盖轮回历。
  const localCalendar = fromTime === worldName && /[·・]/.test(calendar) && worldTime.slice(worldName.length + 1) === calendar;
  if (calendar === worldTime || localCalendar) {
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
