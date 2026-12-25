import { isPetLike } from '../petEvolution';
import { tradeEvidence } from './tradeEvidence';
import { isLockedKey, lkNpcField, lkPlayerField } from '../../store/lockStore';
import { looksDead } from '../../store/npcStore';
import type { captureTurnValues } from '../turnChanges';
import { castName, castNames, castSceneEvidence } from './castScene';
import { isBrokenDurability } from './itemLifecycle';
import { dimensions, profileFields } from './hero';
import { deficits, isGearPiece, loadoutCounts } from './loadoutMinimum';
import { heroReviewGaps } from './profileReview';

type Snapshot = ReturnType<typeof captureTurnValues>;
type Data = Record<string, unknown>;
export interface MvuReceipt {
  changes: string[];
  checks: string[];
  repairs?: string[];
  gaps: string[];
}

const sign = (n: number) => (n > 0 ? '+' : '') + n;
const short = (s: string) => s.replace(/[\p{Cc}<>]/gu, '').trim().slice(0, 84);
const evidence = /(?:喝下|服下|服用|吞下|消耗|用掉|耗尽|销毁|分解|丢弃|交付)(?:了|掉)?(?:[\d一二三四五六七八九十两]+[瓶份枚件个颗张支块把条])?[【「]?$/;
const uncertain = /没有|未曾|尚未|拒绝|准备|假如|打算|需要|如果|即将|想要|不能|不打算|尝试|失败|是否|差点|险些|别|不会|并未|可能|计划|将要/;

// 只产生待核对提示。提及、回忆、否定、意向均不触发扣货、人物建档或场景变更。
function missingConsumption(name: string, narrative: string) {
  if (name.length < 2 || !narrative.includes(name)) return false;
  return narrative.split(/[，,。；;！？\n]/).some(clause => {
    if (uncertain.test(clause)) return false;
    const index = clause.indexOf(name);
    return index >= 0 && evidence.test(clause.slice(0, index));
  });
}

function limit(lines: string[], max: number) {
  const head = lines.slice(0, max).map(short);
  if (lines.length > max) head.push('另有 ' + (lines.length - max) + ' 项');
  return head;
}

// 保证六维和档案标签在长行截断前完整显示。仅展示已落库的数字和固定字段名。
function labelled(lines: string[], prefix: string, labels: string[]) {
  let line = '';
  for (const label of labels) {
    if (line && line.length + label.length + 1 > 84) {
      lines.push(line);
      line = '';
    }
    line = (line ? line + '、' : prefix) + label;
  }
  if (line) lines.push(line);
}

type Profile = Snapshot['profile'];
const actorFields = { 外观: 'appearance', 状态: 'status' } as const;
function heroChanges(old: Profile, profile: Profile, changes: string[]) {
  for (const [key, title] of [['attrs', '基础属性'], ['realAttrs', '真实属性直加']] as const) {
    const changed: string[] = [];
    for (const [label, field] of Object.entries(dimensions)) {
      const a = old[key]?.[field] ?? 0, b = profile[key]?.[field] ?? 0;
      if (a !== b && Number.isFinite(a) && Number.isFinite(b))
        changed.push(label + ' ' + sign(b - a) + '（' + a + '→' + b + '）');
    }
    labelled(changes, '主角' + title + ' · ', changed);
  }
  const fields = { ...profileFields, ...actorFields, 姓名: 'name', 等级: 'level', 阶位: 'tier', 位置: 'location',
    世界之源: 'worldSource', 属性点: 'attrPoints', 真实属性点: 'realAttrPoints' } as const;
  const updated = Object.entries(fields).filter(([, key]) => (profile[key] ?? '') !== (old[key] ?? '')).map(([label]) => label);
  labelled(changes, '主角档案更新 ' + updated.length + ' 项 · ', updated);
}

// 行动前快照只限定可见字段和锁。按结算后档案重新查缺，不能把刚补齐的资料列为缺项。
function heroGaps(before: Snapshot, profile: Profile, data: Data, narrative: string, gaps: string[]) {
  const view = data.主角档案 as Data | undefined;
  const turn = (data.杂项 as Data | undefined)?._累计回合 ?? before.world.turnCount;
  const opening = turn === 0 || turn === 1;
  const prose = narrative.split(/<UpdateVariable\b/i, 1)[0];
  const related = opening ? '' : prose.split(/[。！？\n]/).filter(line =>
    /主角|你/.test(line) || (profile.name && line.includes(profile.name))).join(' ');
  if (!opening && !related) return;
  const available = (row: unknown, fields: Record<string, keyof Profile>) =>
    Object.fromEntries(Object.entries(fields).filter(([key, field]) =>
      (row == null || Object.hasOwn(row, key)) && !isLockedKey(lkPlayerField(field)))
      .map(([key, field]) => [key, profile[field] || (field === 'status' ? '一切正常' : '')]));
  const { missing, actor, summary } = heroReviewGaps({
    主角档案: { ...available(view, profileFields), _锁定: view?._锁定, _主角锁定: view?._主角锁定 },
    主角: available(data.主角 ?? (view ? {} : undefined), actorFields),
  });
  const mentions: Record<string, RegExp> = {
    原职业: /原职业|入园前|进入乐园前|曾从事/, 身份: /身份|自我介绍/,
    背景: /背景|出身|身世|来历/, 外观: /外观|外貌|容貌/, 外貌基底: /外貌|容貌/,
    契约者编号: /契约者编号|烙印编号/, 烙印等级: /烙印等级/, 所属乐园: /所属乐园|归属乐园/,
  };
  const wanted = (key: string) => {
    if (opening) return true;
    if (key === '职业') return /职业|转职/.test(related.replace(/(?:原|(?:入园前|进入乐园前)的?)职业/g, ''));
    return mentions[key]?.test(related) ?? related.includes(key);
  };
  const labels = [...missing, ...actor].filter(wanted);
  if (summary && wanted('背景')) labels.push('背景（仅创角摘要）');
  labelled(gaps, '主角 · ', labels);
}

// 比较正文事务内的实际写入前后状态。只存简短标签和数量，不保存原始变量表或模型上下文。
export function mvuReceipt(before: Snapshot, after: Snapshot, data: Data,
  narrative: string, trades: readonly string[] = []): MvuReceipt | undefined {
  const checks: string[] = [], gaps: string[] = [], changes: string[] = [...trades];
  const delta = (key: string, old: number, value: number) => {
    if (Number.isFinite(value - old) && value !== old) changes.push(key + ' ' + sign(value - old));
  };
  for (const key of ['乐园币', '灵魂钱币'] as const) delta(key, before.currency[key], after.currency[key]);
  if (after.localCurrencyName && (before.worldName !== after.worldName || !before.localCurrencyName))
    changes.push('当地货币 · ' + after.localCurrencyName);
  delta(after.localCurrencyName || '当地货币', before.worldName === after.worldName ? before.localCurrency : 0, after.localCurrency);
  for (const [key, label] of [['hp', '生命'], ['mp', '法力'], ['san', '理智'], ['points', '主神奖励点']] as const)
    delta(label, before.player[key], after.player[key]);
  const resources = new Map(before.resources.map(r => [r.id, r.cur]));
  for (const row of after.resources) {
    const old = resources.get(row.id);
    if (old !== undefined) delta('能量 · ' + row.name, old, row.cur);
  }
  const profile = after.profile;
  heroChanges(before.profile, profile, changes);
  heroGaps(before, profile, data, narrative, gaps);

  const inScope = (group: string, id: string) => Object.hasOwn(data[group] ?? {}, id);
  const people = Object.values(after.npcs);
  for (const n of people) {
    const old = before.npcs[n.id];
    if (old && !inScope('在场NPC', n.id) && !inScope('_离场NPC', n.id) && !inScope('宠物', n.id)) continue;
    const name = castName(n);
    if (!name) continue;
    const dead = n.isDead || looksDead(n.status);
    if (!old && !isPetLike(n)) {
      const ch = after.characters[n.id], items = n.items ?? [];
      const counts = loadoutCounts(items, ch?.skills, ch?.traits);
      const { skills, traits: talents } = counts;
      const gear = items.filter(isGearPiece);
      const worn = gear.filter(it => it.equipped).length;
      changes.push('新建档案 · ' + name + ' · 技能 ' + skills + ' · 天赋 ' + talents +
        ' · 装备 ' + gear.length + '（穿戴 ' + worn + '） · 其他物品 ' + (items.length - gear.length) + (n.onScene ? '' : ' · 本轮已离场'));
      const need = deficits(counts);
      const missing: string[] = [], short: string[] = [];
      function gap(field: string, label: string, have: number, lack: number) {
        if (!lack || isLockedKey(lkNpcField(n.id, field))) return;
        if (!have) missing.push(label);
        else short.push(label + '缺' + lack);
      }
      gap('skills', '技能', skills, need.新增技能);
      gap('traits', '天赋', talents, need.新增天赋);
      gap('items', '装备', counts.gear, need.新增物品);
      if (missing.length) short.unshift('未记录' + missing.join('、'));
      if (short.length) gaps.push(name + ' · ' + short.join('、') + (n.onScene && !dead ? '，可点「补全档案」' : ''));
    } else if (!old) changes.push('新建档案 · ' + name);
    else if (dead && !old.isDead && !looksDead(old.status)) changes.push('确认死亡 · ' + name);
    else if (old.onScene !== n.onScene) changes.push((n.onScene ? '返场 · ' : '离场 · ') + name);
    else if (old.favor !== n.favor) changes.push(name + ' · 好感 ' + sign(n.favor - old.favor));
    if (dead || !castNames(n).some(alias => narrative.includes(alias))) continue;
    const fact = castSceneEvidence(n, narrative);
    if (fact === 'arrival' && !n.onScene) checks.push(name + ' 可能已返场，仍标为离场');
    if (fact === 'departure' && n.onScene) checks.push(name + ' 可能已离开，仍标为在场');
    if (fact === 'death') checks.push('请核对' + name + '的生死状态');
    if (n.onScene && !inScope('宠物', n.id)) {
      const fields = [['appearance5', '外观'], ['personality', '性格'], ['motiveNow', '当前动机']] as const;
      const missing = fields.filter(([key]) => !n[key] && !isLockedKey(lkNpcField(n.id, key)));
      if (missing.length) gaps.push(name + ' · ' + missing.map(([, title]) => title).join('、'));
    }
  }

  // 只识别格式明确的自报姓名，避免从普通名词猜人名。已有姓名、化名和玩家本人不再次提示。
  for (const m of narrative.matchAll(/(?:自报姓名(?:为|是)?|自称名叫|我的名字是|我叫|名叫)[「“【]?([\p{Script=Han}·]{2,6})(?=[」”】，。！？、\s])/gu)) {
    const name = m[1];
    if (name === profile.name || people.some(n => castNames(n).includes(name))) continue;
    const tip = name + ' 可能是新人物，暂未建档';
    if (!checks.includes(tip)) checks.push(tip);
    if (checks.length >= 12) break;
  }

  if (!trades.length) {
    const facts = tradeEvidence(narrative, after.localCurrencyName || '');
    for (const line of facts) {
      if (line.blocked || !line.explicit || (line.kind !== '出售' && line.kind !== '购买')) continue;
      const item = before.items.find(it => it.name && line.text.includes(it.name));
      if (!item && !/你|主角|我/.test(line.text)) continue;
      const label = item ? '「' + item.name + '」' : '';
      checks.push('正文提到' + line.kind + label + '，未发现对应的交易记录');
      if (checks.length >= 8) break;
    }
  }
  const inventory = new Map(after.items.map(item => [item.id, item]));
  for (const it of before.items) {
    const next = inventory.get(it.id);
    inventory.delete(it.id);
    delta(it.name, it.quantity, next?.quantity ?? 0);
    if (!next) continue;
    if (it.durability !== next.durability) {
      const broken = isBrokenDurability(next.durability);
      const fixed = !broken && isBrokenDurability(it.durability);
      changes.push(it.name + (broken ? ' · 已破损 ' : fixed ? ' · 已修复 ' : ' · 耐久 ') + (next.durability ?? ''));
    }
    if (it.equipped !== next.equipped) changes.push(it.name + (next.equipped ? ' · 已穿戴' : ' · 已卸下'));
    if (it.quantity === next.quantity && it.durability === next.durability && missingConsumption(it.name, narrative))
      checks.push('正文提到使用「' + it.name + '」，库存数量未变');
  }
  for (const it of inventory.values()) {
    delta(it.name, 0, it.quantity);
    const fields = [['品级', it.gradeDesc], ['效果', it.effect || it.combatStat], ['获得途径', it.acquisition]];
    if (/武器|防具|饰品|法宝/.test(it.category)) fields.push(['外观', it.appearance], ['简介', it.intro]);
    const missing = fields.filter(([, v]) => !v).map(([label]) => label);
    if (missing.length) gaps.push(it.name + ' · ' + missing.join('、'));
  }
  for (const [id, f] of Object.entries(after.factions)) {
    if (before.factions[id] === f) continue;
    changes.push((before.factions[id] ? '更新势力 · ' : '新建势力 · ') + f.name);
  }
  for (const t of after.tasks) {
    if (!before.tasks.some(prev => prev.id === t.id)) changes.push('新建任务 · ' + t.name);
  }
  if (!changes.length && !gaps.length && !checks.length) return;
  return { changes: limit(changes, 20), checks: limit(checks, 8), gaps: limit(gaps, 8) };
}
