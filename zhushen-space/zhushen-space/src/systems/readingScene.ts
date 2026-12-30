import { withoutWorldPrefix } from './displayClock';

const usable = (s: unknown) => typeof s === 'string' && !/^(?:未知|暂无|无|未设定|未设置|未分配|未填写|不详|—|-|待定)$/.test(s.trim()) ? s.trim() : '';

// 只在文本已有的地点分隔符处拆行，不改写、补全或推断地名。
export function readingScene(world: string, location: string, time: string) {
  const name = usable(world);
  const place = usable(location);
  const when = usable(time);
  const clock = when && withoutWorldPrefix(name, when);
  const parts = place.split(/\s*[·・｜|＞>]\s*/u).filter(Boolean);
  if (name && parts[0] === name) parts.shift();
  const leaf = usable(parts.pop());
  const title = leaf && leaf.length <= 36 ? leaf : '';
  const area = title ? parts.join(' · ') : '';
  const context = [area || (title && !clock ? name : ''), clock].filter(Boolean).join(' · ');
  return { title, context };
}
