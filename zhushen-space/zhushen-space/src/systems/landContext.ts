import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { useResource } from '../store/resourceStore';
import { usePlayer } from '../store/playerStore';
import {
  buildingCap, buildTerritorySystemPrompt, DEFAULT_TERRITORY_ENTRIES, useTerritory,
  type Building, type TerritorySettings,
} from '../store/territoryStore';
import type { ChatMessage } from './chatMessage';
import { isHomeWorld } from './worldScope';

type Land = ReturnType<typeof useTerritory.getState>;
const short = (s: unknown, limit = 64) => String(s ?? '').replace(/[<>\r\n]/g, ' ').trim().slice(0, limit);
const used = (input: string, value: string) => !!value && value.length >= 2 && input.includes(value);
const construction = /开辟|开拓|开通|新建|建立|建成|建设|建造|落成|改造|设计|蓝图|扩建|扩展|升[级阶]|改建|重建|修缮|落户|搬入|入驻|驻守|常驻|安置|产出|停产|复工|完工|投产|转型|孵化|修复|解锁|授予|获得|领[取到]|获赠|购买|命名|入库|取出|拆除|建好|开放|绑定|归属|归你|归我|归属权|所有权/;
const homecoming = /(?:回归|重返|回到|返回|传送回|归来|回到了|传送至).{0,10}(?:轮回乐园|乐园|主神空间|专属房间|个人空间|私人空间|领地|基地)|(?:领地|私人基地|专属房间).{0,6}(?:迎来|发来|来信|报告|异变|事变|警告|邀请)/;
function namesLand(input: string, land: Land) {
  return used(input, land.name) || used(input, land.form) || land.buildings.some(b => used(input, b.name));
}

/** 本地初筛，只在主角据点与建设、回归有关时才向模型提交正文。 */
export function landEvent(input: string, land = useTerritory.getState()) {
  if (!input.trim()) return false;
  const personal = /领地(?:核心|权限|面板|契约|凭证|蓝图|系统|形态)|(?:专属|私人|私有|个人|我的|你的|自己的|主角的)(?:领地|基地|据点|空间|房间)|(?:契约者|乐园).{0,8}(?:领地|基地)/;
  const text = input.replace(/(?:敌(?:军|方|人)|怪物|领主|巨龙|狼群|对手|他们|其他人|原住民|公会|势力|魔王|临时|前线|废弃)(?:的)?(?:领地|领土|基地|据点)/g, '');
  if (land.unlocked && (homecoming.test(text) || namesLand(text, land) && /抵达|返回|回到|重返|进入|巡查/.test(text))) return true;
  if (!construction.test(text)) return false;
  if (personal.test(text) || land.unlocked && namesLand(text, land)) return true;
  if (/(?:开辟|建立|解锁|扩建|建设|建造|升级|获得|授予|购买|改造).{0,12}领地|领地.{0,12}(?:开辟|建立|解锁|扩建|建造|建设|升级|改造)/.test(text)) return true;
  return isHomeWorld(useMisc.getState().worldName) && /领地|基地|据点|专属房间/.test(text);
}

/** 跨轮只取未核对的正式楼，沿用回合号而非浮动消息 ID。上一轮 MVU 代码和附图均不交给领地。 */
export function landEvidence(rows: readonly ChatMessage[], latest: string, id: number | undefined,
  turn: number, interval: number, read: number) {
  const land = useTerritory.getState();
  const start = Math.max(1, land.lastLandTurn == null ? turn - Math.max(interval, read) + 1 : land.lastLandTurn + 1);
  const events: string[] = [];
  function consider(n: number, text: string) {
    if (n < start) return;
    const body = text.replace(/<(?:UpdateVariable|JSONPatch|think|state|upstore|edit)\b[^>]*>[\s\S]*?<\/(?:UpdateVariable|JSONPatch|think|state|upstore|edit)>/gi, '');
    if (landEvent(body, land)) events.push('【第' + n + '回合】\n' + body);
  }
  consider(turn, latest);
  let n = turn;
  let skipLatest = id == null;
  for (let i = rows.length - 1; i >= 0 && n > start; i--) {
    const row = rows[i];
    if (row.role !== 'assistant' || row.narrativeDraft || !row.content?.trim() || (id != null && row.id >= id)) continue;
    if (skipLatest) { skipLatest = false; continue; }
    --n;
    if (!row.mvu?.pending) consider(n, row.content);
  }
  return events.reverse().join('\n\n');
}

/** 只供正文表现已经存在的设施。候选、后台指令、编号和未领取收益不进入故事。 */
export function landStoryContext(input: string) {
  const land = useTerritory.getState();
  if (!land.unlocked) return '';
  if (!namesLand(input, land) && !homecoming.test(input) &&
      !/领地|私人基地|专属房间|私人空间|个人基地|回家|返回基地/.test(input)) return '';
  const npcs = useNpc.getState().npcs;
  const members = land.members.filter(m => npcs[m.id] && !npcs[m.id].isDead && !npcs[m.id].archived)
    .slice(0, 4).map(m => [short(npcs[m.id].name, 18), short(m.role, 16)].filter(Boolean).join('·'));
  const sites = relevant(land.buildings, input, 5).map(b => short(b.name, 28) + ' Lv.' + b.level + ' ' + short(b.effect, 36));
  return ['【已确认的个人领地 · 只读】' + [short(land.name) || '领地', short(land.form), 'Lv.' + land.level].filter(Boolean).join(' · '),
    short(land.appearance, 100), short(land.ecology, 80), sites.join('，'), members.length ? '常驻 ' + members.join('、') : '',
    '只描写相关场景与选择。建设、产出和收支在领地面板确认，勿在正文或变量里代办、重复扣费或发放。']
    .filter(Boolean).join('\n');
}

function relevant<T extends { name: string }>(rows: T[], input: string, limit: number) {
  return [...rows].sort((a, b) => Number(used(input, b.name)) - Number(used(input, a.name))).slice(0, limit);
}
function describeBuilding(b: Building) {
  return { id: b.id, 名称: short(b.name), 等级: b.level, 功能: short(b.effect, 100),
    外观: short(b.appearance, 64), 分支: b.plan?.branches?.slice(0, 4).map(s => short(s, 80)) };
}

export function legacyLandPreset(s: TerritorySettings) {
  return s.presetName === '内置·领地演化' && (s.presetVersion ?? 0) <= 2;
}
export function landPrompt(input: string, target?: Building, naming = false) {
  const land = useTerritory.getState();
  const owner = usePlayer.getState().profile;
  const actors = useCharacters.getState().characters;
  const main = actors.B1;
  const inventory = useItems.getState();
  const people = Object.values(useNpc.getState().npcs)
    .filter(n => !n.isDead && !n.archived && !n.frozenAt && (n.onScene || land.members.some(m => m.id === n.id)));
  const npcs = relevant(people, input, 16).map(n => ({
    编号: n.id, 姓名: short(n.name), 职业: short(n.profession), 阶位: short(n.realm),
    身份: land.members.find(m => m.id === n.id)?.role || (land.members.some(m => m.id === n.id) ? '常驻' : '仅在场'),
    专长: actors[n.id]?.skills?.slice(0, 3).map(s => short(s.name)),
  }));
  const { resources, power } = useResource.getState();
  const available = resources.filter(r => r.inject !== false && !r.localOnly);
  const player = {
    种族: short(owner.race), 种族详情: short(owner.raceDetail, 120),
    天赋与血统: relevant(main?.traits ?? [], input, 12).map(t => [short(t.name), short(t.category), short(t.source), short(t.effect, 80)]),
    力量体系: power?.enabled ? { 名称: short(power.name), 形态: power.forms
      .filter(f => f.fuel.startsWith('@') || available.some(r => r.id === f.fuel)).slice(0, 8).map(f => short(f.name)) } : undefined,
    能量: available.slice(0, 8).map(r => [short(r.name), short(r.desc, 60)]),
    阶位: short(owner.tier), 职业: short(owner.profession), 乐园币: inventory.currency.乐园币,
    已学技能: relevant(main?.skills ?? [], input, 14).map(s => [short(s.name), short(s.level), short(s.effect, 60)]),
    副职业: relevant(main?.subProfessions ?? [], input, 8).map(p => [short(p.name), short(p.tier),
      relevant(p.recipes ?? [], input, 6).map(r => short(r.name))]),
    经历: (owner.deedLog ?? []).slice(-3).map(d => short(d.description, 100)),
    背包节选: relevant(inventory.items, input, 30).map(i => [short(i.name), i.quantity, short(i.gradeDesc)]),
  };
  const record = {
    已开辟: land.unlocked, 名称: short(land.name) || '领地', 自定形态: short(land.form, 180), 等级: land.level,
    外观: short(land.appearance, 400), 生态: short(land.ecology, 200), 建筑上限: buildingCap(land.level),
    建筑: relevant(land.buildings, input, 20).map(describeBuilding),
    指定升级对象: target && describeBuilding(target),
    仓库节选: relevant(land.storageItems, input, 30).map(i => [short(i.name), i.quantity, short(i.gradeDesc)]),
    近期记录: land.logs.slice(0, 4).map(s => short(s.text, 100)),
    已提议未采纳: naming ? undefined : land.proposals.slice(0, 3).map(p => short(p.summary, 60)),
  };
  const tokens = new Map([
    ['story_text', input], ['territory_snapshot', JSON.stringify(record)], ['player_snapshot', JSON.stringify(player)],
    ['player_name', short(owner.name) || '主角'], ['onscreen_npcs', JSON.stringify(npcs)],
  ]);
  const { settings } = land;
  const template = buildTerritorySystemPrompt(legacyLandPreset(settings) ? DEFAULT_TERRITORY_ENTRIES : settings.entries);
  if (!template.trim()) throw Error('请至少启用一条领地规划预设');
  const prompt = template.replace(/\$\{(\w+)\}/g, (source, key: string) => tokens.get(key) ?? source);
  // 自定义预设可以删去可选档案块，但仍需把本次要求交给模型。
  return prompt + (template.includes('${story_text}') ? '' : '\n【本次需求】\n' + input);
}
