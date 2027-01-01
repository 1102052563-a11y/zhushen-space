import type { TextGenPreset, WorldBook, WorldBookEntry } from '../store/settingsStore';
import { hubRealm, realmProfile, type RealmIdentity } from './realmIdentity';
import { textHash } from './turnFingerprint';

// 归属决定委托、私人通知及回归点。作客期间仅借用当地设施和场景，不能改掉回归目标。
export function narrativeRealm(home: string | undefined, world: string, location: string | undefined, settling: boolean) {
  const r = realmProfile(home, world, location);
  const local = r.hub && !settling ? hubRealm(r.worldName) ?? r : r;
  // 预设还要展开宏。自定义名称由本轮档案给出，不把玩家文本嵌回内置宏。
  const names = (p: Readonly<RealmIdentity>) => p.builtin ? p : { ...p, name: '所属乐园', notice: '本园公证' };
  return { home: names(r), at: names(local) };
}
type Scene = ReturnType<typeof narrativeRealm>;

// 只改本次请求中的出厂原文。世界书和预设更新时，未经检查的版本原样保留。
const novelText = new Map<number, string>([
  [2, '89e16239'], [9, 'ac25b600'], [57, '0cf53cd0'], [72, 'fe5691aa'], [149, '4199b79e'], [254, 'cbf94582'],
  // 旧世界选择口令的休闲世界、一至九阶世界。
  [8, 'cc29555e'], [109, 'd5c05cec'], [138, '975a2aee'], [139, '9398ee58'], [140, 'f603c730'],
  [141, '04c45b36'], [142, '3e39c7e4'], [143, '9d15a4c0'], [144, 'a804d8de'], [83, '8e280e90'],
]);

function adaptBook(entry: WorldBookEntry, { home, at }: Scene) {
  const { content } = entry;
  switch (entry.uid) {
    case 2:
      return content.replace(',主角默认所属母园', '').replace('系统冷漠公正', '各园依约公证');
    case 254:
      return content.replace('三天之内回归轮回乐园', '三天之内回归' + home.name)
        .replace('如惩罚、抹杀警告或强制回归', '以原任务条款为准');
    case 72:
      return content.replace('再从现实回乐园专属房间', '再从现实回' + home.name + '·' + home.room);
    case 9:
      return content.replaceAll('专属房间', at.room).replaceAll('交易市场', at.shop).replaceAll('试炼场', at.trial);
    case 57:
      if (at.name === '轮回乐园') return content;
      return content.replace('系统性冷感：轮回乐园呈现宏大、秩序、去人性、功能优先的审美，与鲜活副本形成反差。',
        at.name + '的枢纽描写以' + at.hall + '与' + at.shop + '为参照，侧重' + at.specialty + '。')
        .replace('轮回乐园特征：强调超维、无生命气息、信息洪流/绝对寂静等非人格化‘至高规则’质感。',
          at.name + '的公共播报由' + at.notice + '发布，' + at.voice + '。');
    case 149:
      return content.replace('必须在轮回乐园枢纽（交易市场/装备大厅/荣誉商店/结算清单界面/猎杀者专属界面）',
        '必须在' + at.name + '枢纽（' + at.shop + '/' + at.forge + '/荣誉商店/结算清单界面/已获授权的专属界面）');
    default:
      return content.replaceAll('专属房间', home.room)
        .replace('语气必须冷漠、机械、高效，符合‘轮回乐园’系统风格', home.notice + '按所属乐园口吻播报，' + home.voice);
  }
}

export function realmBookEntries(books: WorldBook[], selected: WorldBookEntry[], scene: Scene) {
  if (!selected.length || (scene.home.name === '轮回乐园' && scene.at.name === '轮回乐园')) return selected;
  const novel = books.find(book => book.builtinKey === 'twb-novel' && book.enabled);
  if (!novel) return selected;
  return selected.map(entry => {
    const expected = novelText.get(entry.uid);
    // 同 uid 自建条目、原文已改、预算短版及被关闭的内容都不碰。
    if (!expected || !entry.enabled || entry.userEdited || entry.baseSig != null || entry.userAdded ||
        !novel.entries.includes(entry) || textHash(entry.content) !== expected) return entry;
    const content = adaptBook(entry, scene);
    return content === entry.content ? entry : { ...entry, content };
  });
}

// 三本共享规则和 Alu 的同文块。即使玩家改过其他块，仍可核对未修改的原块。
const presetText = new Map([
  ['rp_frame', '7513624a'], ['724e4751-f056-4b73-9291-79e0bdc94c0c', '779725d2'],
  ['rp_pacing', '6200ffe0'], ['39179462-371d-458b-b8f2-4ede91a22fbd', 'ca45df78'],
]);

export function realmPreset(preset: TextGenPreset | undefined, { home }: Scene) {
  if (!preset || (!preset.builtin && !preset.id.startsWith('builtin:')) || home.name === '轮回乐园') return preset;
  const entries = preset.entries.map(e => {
    const hash = presetText.get(e.identifier);
    if (!hash || e.marker || !e.enabled || e.role !== 'system' || textHash(e.content) !== hash) return e;
    const content = e.content.replace('【世界框架·轮回乐园】', '【世界框架·七乐园】')
      .replace('被主神空间不断投入', '被' + home.name + '不断投入')
      .replaceAll('主神空间休整', home.name + '休整').replace('主神空间:相对安全', '各乐园:相对安全')
      .replace('系统(主神)以冷漠的提示音·规则形式存在', '对主角的通知由' + home.notice + '发布，' + home.voice);
    return { ...e, content };
  });
  return entries.some((e, i) => e !== preset.entries[i]) ? { ...preset, entries } : preset;
}
