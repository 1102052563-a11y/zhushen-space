import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { activeOutfit } from './outfit';
import { genderToTag } from './imageTags';
import { inferBodyType } from './imageGen';
import { dnaAliases, dnaForm, portraitDnaLocks, type DnaRole } from './imageDnaProfile';

export function dnaId(role: DnaRole) {
  return 'id' in role ? role.id : 'B1';
}

export function dnaName(role: DnaRole) {
  return role.name?.trim() || ('id' in role ? role.id : '主角');
}

const norm = (s: string) => s.toLowerCase().trim();

function availableRoles(history: boolean) {
  const npcs = Object.values(useNpc.getState().npcs)
    .filter(r => !r.isDead && (history || (r.onScene && !r.frozenAt && !r.archived)));
  if (history) npcs.sort((a, b) => Number(!!b.onScene) - Number(!!a.onScene));
  const p = usePlayer.getState().profile;
  return p?.name || p?.imageDna ? [p, ...npcs] : npcs;
}

// 精确编号优先。同名或别称冲突时不拿任一人的脸套用到另一人上。
function roleIndex(roles: DnaRole[]) {
  const byName = new Map<string, DnaRole | null>();
  for (const r of roles) {
    for (const name of [dnaName(r), ...dnaAliases(r)]) {
      const key = norm(name);
      if (key) byName.set(key, byName.has(key) && byName.get(key) !== r ? null : r);
    }
  }
  for (const r of roles) byName.set(norm(dnaId(r)), r);
  return byName;
}

// 同一句话里先认完整名字，避免“千叶明”又命中“千叶”。英文名字和编号按单词匹配。
function findRoles(story: string, index: ReturnType<typeof roleIndex>) {
  const text = norm(story);
  const spans: { start: number; end: number; role: DnaRole | null }[] = [];
  const isWord = (s?: string) => !!s && /[a-z0-9_]/i.test(s);
  for (const [name, role] of index) {
    if (!name) continue;
    let start = text.indexOf(name);
    while (start >= 0) {
      const end = start + name.length;
      if (!(isWord(name[0]) && isWord(text[start - 1])) && !(isWord(name.at(-1)) && isWord(text[end]))) {
        spans.push({ start, end, role });
      }
      start = text.indexOf(name, end);
    }
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const matched = new Set<DnaRole>();
  let end = 0;
  for (const span of spans) {
    if (span.start < end) continue;
    if (span.role) matched.add(span.role);
    end = span.end;
  }
  return matched;
}

// 参考图按分镜中的名字查找，也允许“阿岚（守卫）”一类带注解的名字。
export function comicDnaResolver() {
  const index = roleIndex(availableRoles(true));
  return (name: string) => {
    if (index.has(norm(name))) return index.get(norm(name)) ?? undefined;
    const matched = [...findRoles(name, index)];
    return matched.length === 1 ? matched[0] : undefined;
  };
}

function compact(parts: (string | undefined)[]) {
  return [...new Set(parts.map(v => v?.trim()).filter(Boolean))].join('，');
}

export function dnaRosterLine(role: DnaRole) {
  const id = dnaId(role);
  const npc = 'id' in role;
  const [action, attire, , figure, look] = npc ? (role.appearance5 || '').split('|') : [];
  const outfit = activeOutfit(id);
  const locks = portraitDnaLocks(id);
  const base = locks.appearance ?? role.baseAppearance?.trim();
  const tags = locks.imageTags ?? role.imageTags?.trim();
  const dynamic = npc ? [look, figure, role.appearanceDetail] : [role.appearance];
  const now = compact([
    action,
    ...(locks.appearance === undefined ? dynamic.filter(v => v?.trim() !== base) : []),
    outfit ? '' : attire,
  ]);
  const form = locks.bodyType || role.bodyType || inferBodyType(compact([base, now, tags]));
  const creature = form && form !== '人形';
  const gender = role.gender?.trim();
  const genderTag = creature ? '' : genderToTag(gender);
  const labels = compact([
    npc ? '' : '主角',
    (gender || '性别未知') + (genderTag ? ` → ${genderTag}` : ''),
    creature ? `${form}，按生物本体画，勿画成人形或人脸` : dnaForm(role) !== '默认' ? form : '',
  ]);
  const aliases = dnaAliases(role);
  const details = [
    base && `固定外貌：${base}`,
    now && `当前：${now}`,
    tags && `${locks.imageTags !== undefined ? '固定标签' : '画像标签'}：${tags}`,
    outfit && `服装仅用「${outfit.name}」${compact([outfit.desc, outfit.imageTags])}`,
  ].filter(Boolean).join('；');
  return `[${id}] ${dnaName(role)}${aliases.length ? '（又名' + aliases.join('、') + '）' : ''}（${labels}）：${details || '外观见正文'}`;
}

export function buildStoryRoster(narrative: string, history = false): string {
  const roles = availableRoles(history);
  const matched = findRoles(narrative, roleIndex(roles));
  // 第二人称叙事中，主角经常没有被叫出名字。对白中的“我/你”不能据此判为主角。
  const prose = narrative.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g, '');
  const player = roles.find(r => dnaId(r) === 'B1');
  if (player && /主角|(?:^|[^自忘])[我你](?!们)/.test(prose)) matched.add(player);
  // 没有点名且代词只有一位合适的在场人选时，才补入其档案。纯风景不带人物资料。
  if (!matched.size && !history) {
    const she = /她(?!们)/.test(prose);
    const he = /(?:^|[^其吉])他(?!们)/.test(prose);
    const candidates = roles.filter(r => (r.gender === '女' && she) || (r.gender === '男' && he));
    if (candidates.length === 1) matched.add(candidates[0]);
  }
  const lines = roles.filter(role => matched.has(role)).slice(0, history ? 9 : undefined).map(dnaRosterLine);
  return lines.length ? lines.join('\n') : '（无可确定的角色，按正文绘制）';
}
