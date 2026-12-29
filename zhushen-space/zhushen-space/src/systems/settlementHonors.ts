import { usePlayer, type PlayerProfile } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { sourceVisit } from './worldSource';
import { isAtLeast } from './settlementGrade';
import type { SettlementPlan } from './settlementPlan';
import type { captureTurnValues } from './turnChanges';

export type WorldHonors = {
  sCount: number;
  perfectCount: number;
  earned: string[];
  lastVisit: string;
  storageM3: number;
  privileges: string[];
};
type Snapshot = ReturnType<typeof captureTurnValues>;

export function currentVisit() {
  const m = useMisc.getState();
  return sourceVisit(m.worldName, m.lastWorldSettleAt, useWorldRecord.getState().getActive());
}

// 即使点数已分配，已领数仍保留。只记录行程内的实增，不把进场时的旧余额或结算本身当作途中所得。
export function recordVisitAttributes(before: Snapshot, after: Snapshot) {
  const normal = Math.max(0, (after.profile.attrPoints ?? 0) - (before.profile.attrPoints ?? 0));
  const real = Math.max(0, (after.profile.realAttrPoints ?? 0) - (before.profile.realAttrPoints ?? 0));
  if (!normal && !real) return;
  const visit = currentVisit();
  if (!visit) return;
  const saved = after.profile.visitAttributes;
  const prior = saved?.visit === visit ? saved : undefined;
  usePlayer.getState().setProfile({ visitAttributes: {
    visit, normal:(prior?.normal ?? 0)+normal, real:(prior?.real ?? 0)+real,
  } });
}

const milestones = [
  ['rank-s', '初登巅峰', '首次获得 S 档评价', '蓝'],
  ['triple-s', '三次卓越', '累计三次 S 档评价，取得储蓄空间扩容权限 15 m³', '紫'],
  ['perfect', '完美攻略者', '首次获得 S+ 或更高评价，解锁完美攻略者纪念徽章', '金'],
  ['five-perfect', '乐园的认可', '累计五次 S+ 或更高评价，解锁高级结算权限', '传说级'],
  ['source-150', '超越世界', '单次收取至少 150% 世界之源', '史诗级'],
] as const;

export function planHonors(plan:SettlementPlan, profile:PlayerProfile, exchange:boolean) {
  const prior = profile.worldHonors;
  const visit = currentVisit();
  if (visit && prior?.lastVisit === visit) throw Error('本次旅程已完成清算，不能再次发放奖励。');
  const valid = plan.complete && !plan.forced && !exchange;
  const s = valid && isAtLeast(plan.grade,'S-');
  const plus = valid && isAtLeast(plan.grade,'S+');
  const sCount = (prior?.sCount ?? 0) + Number(s);
  const perfectCount = (prior?.perfectCount ?? 0) + Number(plus);
  const earned = new Set(prior?.earned ?? []);
  const flags = [s, s && sCount >= 3, plus, plus && perfectCount >= 5, valid && plan.worldSource >= 150];
  const fresh = milestones.filter(([key],i) => flags[i] && !earned.has(key));
  for (const [key] of fresh) earned.add(key);
  const privileges = new Set(prior?.privileges ?? []);
  if (earned.has('triple-s')) privileges.add('储蓄空间扩容 15 m³');
  if (earned.has('five-perfect')) privileges.add('高级结算权限');
  const next: WorldHonors = {
    sCount, perfectCount, lastVisit:visit, earned:[...earned], privileges:[...privileges],
    storageM3:(prior?.storageM3 ?? 0) + (fresh.some(([key]) => key==='triple-s') ? 15 : 0),
  };
  return {
    labels: fresh.map(([,name,desc]) => name + ' · ' + desc),
    badge: fresh.some(([key])=>key==='perfect'),
    commit() {
      const store=usePlayer.getState();
      if (store.profile.worldHonors !== prior) throw Error('本次结算成就已变更，已阻止重复发奖。');
      store.setProfile({worldHonors:next,visitAttributes:undefined});
      for (const [key,name,desc,rarity] of fresh) {
        store.addAchievement({id:'world-settlement-'+key, name, desc, rarity, category:'世界结算', type:'累计',
          hidden:false, condition:desc, unlockTime:useMisc.getState().paradiseTime});
      }
      const actual=usePlayer.getState();
      if (actual.profile.worldHonors?.lastVisit !== visit ||
          fresh.some(([key]) => !actual.achievements.some(a=>a.id==='world-settlement-'+key)))
        throw Error('结算里程碑未入档，已撤销本次发放。');
    },
  };
}
