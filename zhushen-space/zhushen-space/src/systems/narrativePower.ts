import { useResource } from '../store/resourceStore';
import { playerResourceMax } from './playerVitals';
import { powerContext, powerProtectedResource } from './powerSystem';

const text = (value: string, limit: number) => value.replace(/[<>\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, limit);

// 正文、细纲和行动选项共用同一份资源说明。MVU 的正式请求以行动前快照替换这段。
export function narrativePower(commands = false): string {
  const lines: string[] = [];
  const power = powerContext();
  if (power) lines.push(power);
  let writable = false;
  for (const r of useResource.getState().resources) {
    if (r.inject === false) continue;
    const max = playerResourceMax(r);
    const local = powerProtectedResource(r.id);
    const name = text(r.name, 36);
    const key = local ? '本地结算，只读' : commands ? 'res.B1.' + r.id : '剧情资源';
    const desc = !local && r.desc ? ' · ' + text(r.desc, 160) : '';
    if (!local) writable = true;
    lines.push(name + ' (' + key + '):' + Math.min(max, Math.max(0, r.cur ?? 0)) + '/' + max + desc);
  }
  if (writable && commands) lines.push('只对标注 res.B1. 的资源按剧情在 <state> 更新当前值。已结算的消耗与恢复不重复计算，定义和上限只读。');
  return lines.join('\n');
}
