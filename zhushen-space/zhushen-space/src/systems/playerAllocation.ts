import { useMisc } from '../store/miscStore';
import { usePlayer, type PlayerAttrs } from '../store/playerStore';
import { ATTR_KEYS, ATTR_LABEL } from './attrBonus';
import { milestonesCrossed } from './attrTalent';
import { recordPanelAllocation, recordPanelFact } from './panelHistory';
import { runStateTransaction } from './stateTransaction';

type Pending = Partial<Record<keyof PlayerAttrs, { ap: number; rap: number }>>;

// 确认时重新读取余额。数值、点数和下一轮的只读凭据共用同一个回滚点。
export function confirmPlayerAllocation(pending: Pending) {
  const player = usePlayer.getState();
  const cur = player.profile;
  const attrs = { ...cur.attrs }, realAttrs = { ...cur.realAttrs };
  const queue: { key: keyof PlayerAttrs; label: string; milestone: number }[] = [];
  const turn = (useMisc.getState().turnCount ?? 0) + 1;
  let ap = cur.attrPoints ?? 0, rap = cur.realAttrPoints ?? 0;
  for (const key of ATTR_KEYS) {
    const change = pending[key];
    if (!change || (!change.ap && !change.rap)) continue;
    if (key === 'luck' || ![change.ap, change.rap].every(v => Number.isSafeInteger(v) && v >= 0)) return;
    const base = cur.attrs[key] ?? 0, real = cur.realAttrs?.[key] ?? 0;
    ap -= change.ap;
    rap -= change.rap;
    attrs[key] = base + change.ap;
    realAttrs[key] = real + change.rap;
    for (const milestone of milestonesCrossed(base + real, base + real + change.ap + change.rap))
      queue.push({ key, label: ATTR_LABEL[key], milestone });
  }
  if (ap < 0 || rap < 0 || (ap === (cur.attrPoints ?? 0) && rap === (cur.realAttrPoints ?? 0))) return;
  runStateTransaction('主角属性分配', () => {
    player.setProfile({ attrs, realAttrs, attrPoints: ap, realAttrPoints: rap });
    for (const key of ATTR_KEYS) {
      const label = ATTR_LABEL[key], base = attrs[key];
      if (pending[key]?.ap) recordPanelAllocation({ turn, label, base, real: false, from: cur.attrs[key], to: base });
      if (pending[key]?.rap) recordPanelAllocation({ turn, label, base, real: true, from: cur.realAttrs?.[key] ?? 0, to: realAttrs[key]! });
    }
    recordPanelFact('主角属性分配', '余额 属性点 ' + (cur.attrPoints ?? 0) + '→' + ap + '，真实属性点 ' + (cur.realAttrPoints ?? 0) + '→' + rap);
  });
  return queue;
}
