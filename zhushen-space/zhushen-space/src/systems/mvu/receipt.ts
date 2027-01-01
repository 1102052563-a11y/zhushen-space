import { canUsePrivateArchive, missingArchiveFields, readPrivateArchive, PRIVATE_ARCHIVE_FIELDS } from '../privateArchive';
import { isPetLike } from '../petEvolution';
import type { PanelEntry } from '../panelHistory';
import { tradeEvidence } from './tradeEvidence';
import { isLockedKey, lkNpcField, lkPlayerField } from '../../store/lockStore';
import { looksDead } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import type { captureTurnValues } from '../turnChanges';
import { equal } from './castFields';
import { castName, castNames, castSceneEvidence } from './castScene';
import { isBrokenDurability } from './itemLifecycle';
import { dimensions, profileFields } from './hero';
import { talentFields } from './heroFields';
import { deficits, isGearPiece, loadoutCounts } from './loadoutMinimum';
import { fullNpcTier, tierForCast } from './npcTier';
import { heroReviewGaps } from './profileReview';
import { costCheck } from './actionAudit';
import { consistencyChecks } from './consistencyChecks';
import { storyFacts } from '../storyFacts';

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
const evidence = /(?:喝下|服下|服用|吞下|消耗|用掉|用尽|用完|用光|耗光|喝光|吃光|耗尽|销毁|分解|丢弃|交付)(?:了|掉)?(?:随身|身上)?(?:最后|仅剩的?)?(?:[\d一二三四五六七八九十两]+[瓶份枚件个颗张支块把条卷])?[【「]?$/;
const uncertain = /没有|未曾|尚未|拒绝|准备|假如|打算|需要|如果|即将|想要|不能|不打算|尝试|失败|是否|差点|险些|别|不会|并未|可能|计划|将要|昨天|昨日|上次|回忆|曾经|以往|要是|还没|并没|并非|用完后再/;

// 只产生待核对提示。提及、回忆、否定、意向均不触发扣货、人物建档或场景变更。
function missingConsumption(name: string, narrative: string, others: string[]) {
  if (name.length < 2 || !narrative.includes(name)) return false;
  return narrative.split(/[。；;！？\n]/).some(sentence => {
    if (!sentence.includes(name) || uncertain.test(sentence)) return false;
    const clauses = sentence.split(/[，,]/);
    return clauses.some((clause, i) => {
      const index = clause.indexOf(name);
      if (index < 0) return false;
      const prefix = clause.slice(0, index);
      if (/[他她它]/.test(prefix) || others.some(who => prefix.includes(who))) return false;
      if (evidence.test(prefix)) return true;
      const tail = clause.slice(index + name.length);
      if (/^[】」]?(?:已经?|现已)(?:全部|彻底)?(?:(?:消)?耗[尽光]|耗用完|用尽|用完|用光|喝光|吃光)/.test(tail)) return true;
      // 如“取出仅剩的一卷普通洁净棉布条包扎，该卷棉布已全部耗用”。指代须与原物名相符。
      const ref = clauses[i + 1]?.match(/^(?:该|这)[卷瓶份件支块条](.{2,10}?)已(?:全部|彻底)(?:耗用|用完|耗尽|用尽)/);
      return !!ref && /(?:仅剩的?|最后的?)(?:那)?[一1][卷瓶份件支块条]$/.test(prefix) && name.includes(ref[1]);
    });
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

// 只核对时间结算行明确给出的剩余期限。不从剧情、候选或倒计时推算状态并写入存档。
function checkOpeningTimer(profile: Profile, narrative: string, checks: string[]) {
  const timer = /^[\t >*]*(?:自由|新人|新手)?(适应期|保护期)截止(?:时间)?[：:][^\r\n｜|]{1,48}[｜|][ \t]*剩余[：: \t]*((?:\d{1,6}[ \t]*(?:分钟|小时|天)[ \t]*){1,3})\**$/gm;
  const seen = new Set<string>();
  for (const [, name, duration] of narrative.matchAll(timer)) {
    if (!/[1-9]/.test(duration) || seen.has(name) || profile.statusEffects?.some(s => s.name.includes(name))) continue;
    checks.push('正文标明' + name + '剩余 ' + duration.replace(/\s/g, '') + '，限时状态中未找到对应记录');
    seen.add(name);
  }
}

function statusChanges(before: Profile, after: Profile, changes: string[]) {
  if (before.statusEffects === after.statusEffects) return;
  const previous = new Map((before.statusEffects ?? []).map(s => [s.id, s]));
  for (const status of after.statusEffects ?? []) {
    const old = previous.get(status.id);
    previous.delete(status.id);
    if (!old || old.durationDesc !== status.durationDesc) {
      const duration = status.durationDesc ? ' · ' + status.durationDesc : '';
      changes.push((old ? '调整时长 · ' : '新增限时状态 · ') + status.name + duration);
    } else if (old !== status && (['type', 'emoji', 'tone', 'effect', 'desc', 'tags', 'source', 'attrs'] as const)
      .some(key => !equal(old[key], status[key]))) changes.push('更新限时状态 · ' + status.name);
  }
  for (const status of previous.values()) changes.push('限时状态结束 · ' + status.name);
}

function worldChanges(before: Snapshot, after: Snapshot, changes: string[]) {
  const clock = before.worldTime !== after.worldTime;
  const calendar = before.world.paradiseTime !== after.world.paradiseTime;
  if (clock && calendar && after.worldTime === after.world.paradiseTime) {
    changes.push('世界时间与轮回历 · ' + after.worldTime);
  } else {
    if (clock) changes.push('世界时间 · ' + after.worldTime);
    if (calendar) changes.push('轮回历 · ' + after.world.paradiseTime);
  }
  if (before.weather !== after.weather) changes.push('天气 · ' + after.weather);
}

// 任务移出进行中列表也可能是封存。只凭新增归档记录报告结算，不复述进度或分环总结。
function taskChanges(before: Snapshot, after: Snapshot, changes: string[]) {
  const previous = new Map(before.tasks.map(t => [t.id, t]));
  for (const task of after.tasks) {
    const old = previous.get(task.id);
    if (!old) {
      const restored = before.world.frozenTasks.some(t => t.id === task.id);
      changes.push((restored ? '恢复任务 · ' : '新建任务 · ') + task.name);
      continue;
    }
    if (old === task) continue;
    const fields: string[] = [];
    const active = task.rings?.find(r => r.status === 'active')?.idx ?? task.currentRing;
    const prior = old.rings?.find(r => r.status === 'active')?.idx ?? old.currentRing;
    if (active && active !== prior) fields.push('进入第' + active + '环');
    else if (!equal(old.rings, task.rings)) fields.push('分环更新');
    if ((old.progress ?? '') !== (task.progress ?? '')) fields.push('进度更新');
    if (old.status !== task.status) fields.push('状态更新');
    if ((old.rating ?? '') !== (task.rating ?? '')) fields.push('评级更新');
    if (fields.length) changes.push('任务 · ' + task.name + ' · ' + fields.join('、'));
  }
  const archived = new Set(before.archivedTasks.map(t => t.id));
  for (const task of after.archivedTasks) {
    if (!archived.has(task.id)) changes.push('任务归档 · ' + task.name + ' · ' + task.status);
  }
}

// 行动前快照只限定可见字段和锁。按结算后档案重新查缺，不能把刚补齐的资料列为缺项。
function heroGaps(before: Snapshot, profile: Profile, data: Data, narrative: string, gaps: string[]) {
  const view = data.主角档案 as Data | undefined;
  const turn = (data.杂项 as Data | undefined)?._累计回合 ?? before.world.turnCount;
  const opening = turn === 0 || turn === 1;
  const prose = narrative.split(/<UpdateVariable\b/i, 1)[0];
  // 保留句尾标点。导师询问出身和职业时还没有得到答案，不足以要求补档。
  const related = opening ? '' : prose.split(/(?<=[。！？?])|\n/).filter(line =>
    // “补录背景”选项是在征询设定，不是本轮已揭示的身世。保留同回合其他事实句。
    !/^\s*(?:[-*•]|\d+[.．、)）])\s*\**(?:直接)?补录背景(?:设定|事实)?\**\s*[:：]/u.test(line) &&
    !/[？?]$/.test(line) && (/主角|你/.test(line) || (profile.name && line.includes(profile.name)))).join(' ');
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
    背景: /背景(?!响动|声|音|噪|光|画|色|板|里|中|下)|出身|身世|来历/, 外观: /外观|外貌|容貌/, 外貌基底: /外貌|容貌/,
    契约者编号: /契约者编号|烙印编号/, 烙印等级: /烙印等级/, 所属乐园: /所属乐园|归属乐园/,
  };
  const wanted = (key: string) => {
    if (opening) return true;
    // 未转职的旧档允许留空。导师说明未来门槛、列举副职业时，不要求玩家补填主职业。
    if (key === '职业') return related.split(/[，,；;\s]/).some(clause => {
      const text = clause.replace(/(?:原|副|(?:入园前|进入乐园前)的?)职业/g, '');
      if (/如果|假如|就算|等到|尚未|并未|没有|未能|失败|需要|打算|准备|要转职|想转职|可以|才能|能否|是否|条件|门槛/.test(text)) return false;
      return /(?:已|正式|完成|成功|确认|刚刚|终于)(?:经|完成|成功|正式|了)?(?:就职|转职)|(?:就职|转职)(?:成功|完成|为|成了)/.test(text) ||
        /(?:获得|授予|解锁)了?.{0,18}职业|(?:当前|现任|你的|主)职业(?:已经?)?(?:是|为|变更为|[：:])/.test(text);
    });
    return mentions[key]?.test(related) ?? related.includes(key);
  };
  const labels = [...missing, ...actor].filter(wanted);
  if (summary && wanted('背景')) labels.push('背景（仅创角摘要）');
  labelled(gaps, '主角 · ', labels);
}

// 比较正文事务内的实际写入前后状态。只存简短标签和数量，不保存原始变量表或模型上下文。
export function mvuReceipt(before: Snapshot, after: Snapshot, data: Data,
  narrative: string, trades: readonly string[] = [], matched: readonly PanelEntry[] = []): MvuReceipt | undefined {
  narrative = storyFacts(narrative);
  const checks: string[] = [], gaps: string[] = [], changes: string[] = [...trades];
  const delta = (key: string, old: number, value: number) => {
    if (Number.isFinite(value - old) && value !== old) changes.push(key + ' ' + sign(value - old));
  };
  for (const key of ['乐园币', '灵魂钱币', '技能点', '黄金技能点'] as const) delta(key, before.currency[key], after.currency[key]);
  delta('普通属性点', before.profile.attrPoints ?? 0, after.profile.attrPoints ?? 0);
  delta('真实属性点', before.profile.realAttrPoints ?? 0, after.profile.realAttrPoints ?? 0);
  const a = before.profile.worldSource ?? 0, b = after.profile.worldSource ?? 0;
  if (a !== b) changes.push('世界之源 ' + a + '% → ' + b + '%');
  checks.push(...consistencyChecks(before, after, data, narrative), ...costCheck(before, after, narrative));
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
  for (const talent of after.characters.B1?.traits ?? []) {
    const old = before.characters.B1?.traits.find(row => row.name === talent.name);
    if (!old) changes.push('主角获得天赋 · ' + short(talent.name));
    else labelled(changes, '主角天赋「' + short(talent.name) + '」更新 · ',
      Object.entries(talentFields).filter(([, key]) => old[key] !== talent[key]).map(([label]) => label));
  }
  worldChanges(before, after, changes);
  taskChanges(before, after, changes);
  statusChanges(before.profile, profile, changes);
  checkOpeningTimer(profile, narrative, checks);
  heroGaps(before, profile, data, narrative, gaps);

  const inScope = (group: string, id: string) => Object.hasOwn(data[group] ?? {}, id);
  const people = Object.values(after.npcs);
  const tier = tierForCast(useSettings.getState().mvuContext.tieredNpcs, after.tasks, after.worldName);
  for (const n of people) {
    const old = before.npcs[n.id];
    if (old && !inScope('在场NPC', n.id) && !inScope('_离场NPC', n.id) && !inScope('宠物', n.id)) continue;
    const name = castName(n);
    if (!name) continue;
    const dead = n.isDead || looksDead(n.status);
    const full = isPetLike(n) || fullNpcTier(tier(n));
    if (!old && canUsePrivateArchive(n) && !isLockedKey(lkNpcField(n.id, 'privateArchive'))) {
      const missing = missingArchiveFields(readPrivateArchive(n)).length;
      if (!missing) changes.push(name + ' · 已建立完整私密档案（' + PRIVATE_ARCHIVE_FIELDS.length + ' 项）');
    }
    if (!old && !isPetLike(n)) {
      const ch = after.characters[n.id], items = n.items ?? [];
      const counts = loadoutCounts(items, ch?.skills, ch?.traits);
      const { skills, traits: talents } = counts;
      const gear = items.filter(isGearPiece);
      const worn = gear.filter(it => it.equipped).length;
      changes.push('新建档案 · ' + name + ' · 技能 ' + skills + ' · 天赋 ' + talents +
        ' · 装备 ' + gear.length + '（穿戴 ' + worn + '） · 其他物品 ' + (items.length - gear.length) + (n.onScene ? '' : ' · 本轮已离场'));
      const need = deficits(counts, n.mvuLoadoutReady);
      const missing: string[] = [], short: string[] = [];
      function gap(field: string, label: string, have: number, lack: number) {
        if (!full || !lack || isLockedKey(lkNpcField(n.id, field))) return;
        if (!have) missing.push(label);
        else short.push(label + '缺' + lack);
      }
      gap('skills', '技能', skills, need.新增技能);
      gap('traits', '天赋', talents, need.新增天赋);
      gap('items', '装备', counts.gear, need.新增物品);
      if (missing.length) short.unshift('未记录' + missing.join('、'));
      if (short.length) gaps.push(name + ' · ' + short.join('、'));
    } else if (!old) changes.push('新建档案 · ' + name);
    else {
      if (dead && !old.isDead && !looksDead(old.status)) changes.push('确认死亡 · ' + name);
      else if (old.onScene !== n.onScene) changes.push((n.onScene ? '返场 · ' : '离场 · ') + name);
      // 人物离场时也会同步结清关系与记忆。只列生效字段，不在回执中披露记忆正文。
      const fields: string[] = [];
      for (const [key, label, initial] of [['favor', '好感', 0], ['trust', '信任', 10], ['respect', '尊重', 10]] as const) {
        const change = (n[key] ?? initial) - (old[key] ?? initial);
        if (Number.isFinite(change) && change) fields.push(label + ' ' + sign(change));
      }
      if (!equal(old.privateArchive ?? {}, n.privateArchive ?? {})) fields.push('私密档案更新');
      if (old.motiveNow !== n.motiveNow) fields.push('当前动机更新');
      if (!equal(old.deedLog ?? [], n.deedLog ?? [])) fields.push('经历更新');
      if (!equal(before.characters[n.id]?.memory, after.characters[n.id]?.memory)) fields.push('记忆更新');
      labelled(changes, name + ' · ', fields);
    }
    if (dead || !castNames(n).some(alias => narrative.includes(alias))) continue;
    const fact = castSceneEvidence(n, narrative);
    if (fact === 'death') checks.push('请核对' + name + '的生死状态');
    if (fact === 'departure' && n.onScene && old?.onScene && !isLockedKey(lkNpcField(n.id, 'onScene')))
      checks.push(name + ' 可能已离开，档案仍为在场');
    if (full && n.onScene && !inScope('宠物', n.id)) {
      const fields = [['appearance5', '外观'], ['personality', '性格'], ['motiveNow', '当前动机']] as const;
      const missing = fields.filter(([key]) => !n[key] && !isLockedKey(lkNpcField(n.id, key)));
      if (missing.length) gaps.push(name + ' · ' + missing.map(([, title]) => title).join('、'));
    }
  }

  // 只识别格式明确的自报姓名，避免从普通名词猜人名。已有姓名、化名和玩家本人不再次提示。
  for (const m of narrative.matchAll(/(?:自报姓名(?:为|是)?|自称名叫|我的名字是|我叫|名叫)[「“【]?([\p{Script=Han}·]{2,6})(?=[」”】，。！？、\s])/gu)) {
    const name = m[1];
    // “替我叫人来作证”“我叫他过来”中的叫表示招呼，并非自我介绍。
    if (m[0].startsWith('我叫') && (/^(?:[他她你您人谁]们?|大家|小?伙计)(?:来|去|过来|回去|帮|把|先|拿|找|给|做|喊|替)/.test(name) ||
        /(?:替|帮|给|让|要|托)$/.test(narrative.slice(0, m.index)))) continue;
    if (name === profile.name || people.some(n => castNames(n).includes(name))) continue;
    const tip = name + ' 可能是新人物，暂未建档';
    if (!checks.includes(tip)) checks.push(tip);
    if (checks.length >= 12) break;
  }

  if (!trades.length) {
    const facts = tradeEvidence(narrative, after.localCurrencyName || '');
    const unused = new Set(matched);
    for (const line of facts) {
      if (line.blocked || !line.explicit || (line.kind !== '出售' && line.kind !== '购买')) continue;
      const item = before.items.find(it => it.name && line.text.includes(it.name));
      if (!item && !/你|主角|我/.test(line.text)) continue;
      // 只核销已经按整张面板收据匹配过的那次买卖。另一件商品或反向交易照常提示。
      const sign = line.kind === '购买' ? 1 : -1;
      const prior = [...unused].find(e => e.items.some(it => it.name && line.text.includes(it.name) &&
        Math.sign(it.delta) === sign && (!item || it.id === item.id)) &&
        (!line.money || e.coins.some(c => c.name === line.money!.currency && c.delta === -sign * line.money!.amount)));
      if (prior) { unused.delete(prior); continue; }
      const label = item ? '「' + item.name + '」' : '';
      let message = '正文提到' + line.kind + label + '，未发现对应的交易记录';
      if (line.kind === '出售' && item && line.money) {
        // 同名物品按合计核对，换格或拆堆不算卖出。余额只报本轮净变化，不能从差额直接推算欠款。
        const quantity = (s: Snapshot) => s.items.reduce((v, it) => v + (it.name === item.name ? it.quantity : 0), 0);
        const sold = quantity(before) - quantity(after);
        const { currency, amount } = line.money;
        const local = currency === '当地货币';
        const comparable = !local || (before.worldName === after.worldName && before.localCurrencyName === after.localCurrencyName);
        const net = local ? after.localCurrency - before.localCurrency : after.currency[currency] - before.currency[currency];
        if (sold > 0 && comparable && Number.isFinite(net) && net < amount) {
          const coin = local ? after.localCurrencyName || currency : currency;
          const balance = net === 0 ? '未变' : '净变动 ' + (net > 0 ? '+' : '') + net;
          message = label + '减少 ' + sold + ' 件，正文货款 ' + amount + ' ' + coin + '，本轮' + coin + '余额' + balance + '。请核对收支，未自动补款';
        }
      }
      checks.push(message);
      if (checks.length >= 8) break;
    }
  }
  const inventory = new Map(after.items.map(item => [item.id, item]));
  const others = people.flatMap(n => castNames(n)).filter(Boolean);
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
    if (it.quantity === next.quantity && it.durability === next.durability && missingConsumption(it.name, narrative, others))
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
  if (!changes.length && !gaps.length && !checks.length) return;
  return { changes: limit(changes, 20), checks: limit(checks, 8), gaps: limit(gaps, 8) };
}
