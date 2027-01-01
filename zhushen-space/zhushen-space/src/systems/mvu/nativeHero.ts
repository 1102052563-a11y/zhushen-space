import { usePlayer } from '../../store/playerStore';
import { useMisc } from '../../store/miscStore';
import { useGame } from '../../store/gameStore';
import { useItems } from '../../store/itemStore';
import { useResource, type CustomResource } from '../../store/resourceStore';
import { useCharacters, type CharacterData, type Recipe, type SubProfession } from '../../store/characterStore';
import { useVariables, type GameVariable } from '../../store/variableStore';
import { dimensions, profileFields } from './hero';
import { importantDeeds } from './heroDeeds';
import { nativeHonors } from './nativeCast';
import { type Data, different, row, list } from './nativePatch';
import { isMvuHub } from './localCurrency';
import { sameSourceWorld } from '../worldSource';

const str = (v: unknown) => typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '');
const num = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0;
const changed = (a: Data, b: Data, k: string) => different(a[k], b[k]);

// 只映射到具体数据字段。字符串不经过 <state>、脚本或宏解析器。
function assign<T extends object>(dest: T, a: Data, b: Data, fields: Record<string, keyof T>, convert: (v: unknown) => unknown = str) {
  for (const [label, key] of Object.entries(fields))
    if (changed(a, b, label)) Reflect.set(dest, key, convert(b[label]));
}

function customVariables(before: Data, after: Data) {
  if (!changed(before, after, '自定义变量')) return;
  const old = row(before.自定义变量), next = row(after.自定义变量);
  const variables = useVariables.getState().variables.filter(v => !Object.hasOwn(old, v.key) || Object.hasOwn(next, v.key));
  for (const [key, value] of Object.entries(next)) {
    if (!changed(old, next, key) || (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean')) continue;
    const type = typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string';
    const i = variables.findIndex(v => v.key === key);
    const item: GameVariable = { ...(variables[i] ?? { label: key, showInStatusBar: false }), key, type, value };
    if (i >= 0) variables[i] = item;
    else variables.push(item);
  }
  useVariables.setState({ variables });
}

function resources(before: Data, after: Data) {
  if (!changed(before, after, '能量条')) return;
  const old = row(before.能量条), next = row(after.能量条);
  const resources = useResource.getState().resources.filter(r => !Object.hasOwn(old, r.id) || Object.hasOwn(next, r.id));
  for (const [id, value] of Object.entries(next)) {
    if (!changed(old, next, id)) continue;
    const a = row(old[id]), b = row(value);
    const idx = resources.findIndex(r => r.id === id);
    const r: CustomResource = { ...(resources[idx] ?? { id, name: id, cur: 0 }) };
    assign(r, a, b, { 名称: 'name', 说明: 'desc', _颜色: 'color' });
    assign(r, a, b, { 当前值: 'cur', 上限: 'max', _固定上限: 'max' }, num);
    if (changed(a, b, '上限')) delete r.maxFormula;
    if (changed(a, b, '_计算公式')) r.maxFormula = row(b._计算公式);
    if (idx >= 0) resources[idx] = r;
    else resources.push(r);
  }
  useResource.setState({ resources });
}

function professions(items: SubProfession[], prev: Data, next: Data) {
  const original = Object.keys(prev);
  const result = items.filter((_, i) => !original[i] || Object.hasOwn(next, original[i]));
  for (const [name, value] of Object.entries(next)) {
    if (!changed(prev, next, name)) continue;
    const a = row(prev[name]), b = row(value);
    const old = items[original.indexOf(name)];
    const job: SubProfession = { ...(old ?? { name, tier: '新手', addedAt: Date.now(), recipes: [] }) };
    assign(job, a, b, { _名称: 'name', 名称: 'name', _档位: 'tier', 档位: 'tier', _类别: 'category', 类别: 'category',
      _描述: 'desc', 描述: 'desc', _效果: 'effect', 效果: 'effect', _配方称呼: 'recipeLabel' });
    assign(job, a, b, { _总熟练度: 'progress', 总熟练度: 'progress' }, num);
    const prevRecipes = row(a.配方), recipes = row(b.配方);
    const names = Object.keys(prevRecipes);
    const current = job.recipes ?? [];
    job.recipes = current.filter((r, i) => r.alchemyId || !names[i] || Object.hasOwn(recipes, names[i]));
    function put(key: string, data: Data) {
      const prior = row(prevRecipes[key]);
      const prevRecipe = current[names.indexOf(key)];
      if (prevRecipe?.alchemyId || (!key && current.some(r => r.alchemyId && r.name === data.名称))) return;
      const recipe: Recipe = { ...(prevRecipe ?? { id: crypto.randomUUID(), name: key, addedAt: Date.now() }) };
      assign(recipe, prior, data, { _名称: 'name', 名称: 'name', 档位: 'tier', 材料: 'materials', 产物: 'output', 描述: 'desc' });
      assign(recipe, prior, data, { _熟练度: 'progress', 熟练度: 'progress' }, num);
      if (data.基础增量) recipe.progress = (recipe.progress ?? 0) + num(data.基础增量);
      if (prevRecipe) job.recipes[job.recipes.indexOf(prevRecipe)] = recipe;
      else job.recipes.push(recipe);
    }
    for (const [key, r] of Object.entries(recipes)) if (changed(prevRecipes, recipes, key)) put(key, row(r));
    for (const r of list(b.新增配方)) put('', r);
    if (old) result[result.indexOf(old)] = job;
    else result.push(job);
  }
  return result;
}

// 旧协议通过两个世界前缀加新任务表示入场。明确指定世界名时始终按指定值执行。
export function nativeEntry(before: Data, after: Data, paths: string[]) {
  const prev = row(before.世界), next = row(after.世界);
  if (!paths.includes('/世界/名称') && !paths.includes('/世界') && prev.名称 === next.名称 &&
      isMvuHub(str(prev.名称)) && list(after.新增任务).length && prev.时间 !== next.时间 && prev.地点 !== next.地点) {
    const prefix = str(next.时间).split(/[·・]/)[0];
    if (prefix && prefix === str(next.地点).split(/[·・]/)[0] && !isMvuHub(prefix)) next.名称 = prefix;
  }
  // 原生回复偶尔把当前地点附到世界名。只让地点变化，保留原旅程边界、流水和已领任务。
  if (next.名称 !== prev.名称 && !isMvuHub(str(prev.名称)) && !isMvuHub(str(next.名称)) &&
      /[·/、]/.test(str(prev.名称) + str(next.名称)) &&
      sameSourceWorld(str(prev.名称), str(next.名称))) next.名称 = prev.名称;
  return next.名称 !== prev.名称 ? str(next.名称) : undefined;
}

export function applyNativeHero(before: Data, after: Data, paths: string[], entry?: string) {
  const a = row(before.主角), b = row(after.主角);
  const old = row(before.主角档案), next = row(after.主角档案);
  const world = row(before.世界), dest = row(after.世界);
  const profile = { ...usePlayer.getState().profile };
  const stats = { ...useGame.getState().player };
  const wallet = { ...useItems.getState().currency };
  assign(profile, a, b, { 姓名: 'name', 阶位: 'tier', 外观: 'appearance', 状态: 'status' });
  assign(profile, a, b, { 等级: 'level', 世界之源: 'worldSource' }, num);
  assign(profile, old, next, { ...profileFields, 生物强度: 'bioStrength', _生命名称: 'hpLabel', _法力名称: 'epLabel',
    _立绘标签: 'avatarTags', _立绘提示词: 'avatarPrompt', _立绘外观: 'avatarAppearance' });
  assign(profile, old, next, { _属性点: 'attrPoints', _真实属性点: 'realAttrPoints' }, num);
  assign(profile, world, dest, { 地点: 'location' });
  assign(stats, a, b, { 生命值: 'hp', 法力值: 'mp', 理智值: 'san', 生命上限: 'maxHp', 法力上限: 'maxMp',
    理智上限: 'maxSan', 攻击: 'atk', 防御: 'def', 主神奖励点: 'points' }, num);
  if (changed(old, next, '_已通关') && Array.isArray(next._已通关)) stats.cleared = next._已通关.map(str);
  assign(wallet, a, b, { 乐园币: '乐园币', 灵魂钱币: '灵魂钱币' }, num);
  assign(wallet, old, next, { _技能点: '技能点', _黄金技能点: '黄金技能点' }, num);
  if (changed(before, after, '基础属性')) {
    profile.attrs = { ...profile.attrs };
    assign(profile.attrs, row(before.基础属性), row(after.基础属性), dimensions, num);
  }
  if (changed(old, next, '_真实属性')) {
    profile.realAttrs = { ...profile.realAttrs };
    assign(profile.realAttrs, row(old._真实属性), row(next._真实属性), dimensions, num);
  }
  if (entry !== undefined) useMisc.getState().setTime({ worldName: entry, worldTime: str(dest.时间) }, !isMvuHub(entry));
  const patch: Partial<ReturnType<typeof useMisc.getState>> = {};
  assign(patch, world, dest, { 时间: 'worldTime', 天气: 'weather' });
  if (changed(world, dest, '当地货币名') || paths.includes('/世界/当地货币名')) patch.localCurrencyName = str(dest.当地货币名);
  if (changed(world, dest, '当地货币') || paths.includes('/世界/当地货币')) patch.localCurrency = num(dest.当地货币);
  if (Object.keys(patch).length) useMisc.setState(patch);
  if (different(stats, useGame.getState().player)) useGame.setState({ player: stats });
  if (different(wallet, useItems.getState().currency)) {
    const closed = Object.entries(row(after.任务)).filter(([id, task]) =>
      row(row(before.任务)[id]).状态 !== row(task).状态 && /^(已)?(完成|达成|成功)$/.test(str(row(task).状态)));
    useItems.getState().setCurrency(wallet, closed.length === 1 ? '剧情收支 · 完成任务 ' + closed[0][0] : '剧情收支 · 原生变量');
  }

  if (changed(before, after, '主角经历') || list(after.新增经历).length) {
    const deeds = profile.deedLog ?? [], shown = importantDeeds(deeds);
    const convert = (r: Data) => ({ time: str(r.时间 ?? dest.时间), location: str(r.地点 ?? dest.地点),
      description: str(r.描述), addedAt: num(r._加入时间 ?? Date.now()) });
    const history = list(after.主角经历).map(convert);
    profile.deedLog = deeds.flatMap(d => shown.includes(d) ? history.splice(0, 1) : [d])
      .concat(history, list(after.新增经历).map(convert));
  }
  const chars = useCharacters.getState().characters;
  const ch: CharacterData = { ...(chars.B1 ?? { id: 'B1', skills: [], traits: [] }) };
  const honors = nativeHonors(before, after, { traits: ch.traits, titles: ch.titles ?? [], statusEffects: profile.statusEffects ?? [] });
  if (honors.statusEffects !== profile.statusEffects) profile.statusEffects = honors.statusEffects;
  if (different(ch.traits, honors.traits)) ch.traits = honors.traits;
  if (different(ch.titles ?? [], honors.titles)) ch.titles = honors.titles;
  if (changed(before, after, '副职业')) ch.subProfessions = professions(ch.subProfessions ?? [], row(before.副职业), row(after.副职业));
  if ((chars.B1 || ch.traits.length || ch.titles?.length || ch.subProfessions?.length) && different(ch, chars.B1))
    useCharacters.setState({ characters: { ...chars, B1: ch } });
  if (different(profile, usePlayer.getState().profile)) usePlayer.setState({ profile });
  customVariables(before, after);
  resources(before, after);
}
