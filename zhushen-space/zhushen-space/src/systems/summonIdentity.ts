const temporary = /(?:临时|限时|短时(?:间)?|短暂|一次性|暂时)(?:的)?(?:召唤(?!师|者|术|技能|能力|系)|(?:技能|魔法|法术)?造物|[影水木血雷冰火风]?分身|投影|幻象|镜像)/;
const conjured = /召唤(?:物|兽|体|生物|单位|出|而来)|(?:技能|魔法|法术)造物|分身|镜像|幻象/;
const persistent = /永久|常驻(?:伙伴|宠物|召唤)|长期(?:契约|伙伴|随行)|可(?:重复|反复|再次)召唤|(?:终身|灵魂|本命)契约|(?:并非|不是|不再是)临时/;
const duration = /^(?:\d+|[一二三四五六七八九十百两半几]+)个?(?:回合|轮|秒钟?|分钟|小时)/;
const expires = /(?:后|结束时?|结束后|到期|期满)(?:就|便|会|将|自动|自行|立即)*(?:消散|消失|消亡|解体|消逝|解除召唤)/;
const group = /(?:一[群队批排波]|成群|成批|大量|无名|[×xX]\d+|(?:骷髅|亡灵|召唤兽|元素|傀儡|分身)(?:兵|战士)?(?:群|小队|军团))/;
const target = /(?:召唤(?:出|来)?|分身|造物|召唤物|镜像|幻象)(?:了|的|名为|名叫|一只|一名|一个|一具|一头)*$/;

function timed(text: string) {
  const lifetime = text.replace(/^(?:召唤物?|分身)?[（(:：]?(?:仅|只)?(?:持续|存在|存活|维持|剩余)(?:时间|时长)?[:：为]?/, '');
  return (duration.test(lifetime) && (lifetime !== text || expires.test(text))) ||
    (/^(?:将|会)?(?:随|在)?(?:本轮|回合|战斗|技能)结束/.test(text) && expires.test(text));
}

const clean = (s: unknown) => typeof s === 'string' ? s.replace(/[\s「」“”【】"『』]/g, '') : '';

function describesSelf(text: string) {
  const at = text.search(temporary);
  if (at === 0) return true;
  if (at < 0) return false;
  const prefix = text.slice(0, at);
  return /(?:是|为|系|属于|法术|技能|生成的|召出的|制造的|[（(])$/.test(prefix) ||
    (prefix.endsWith('被') && /召唤(?:出|来|而来)/.test(text.slice(at)));
}

/** 只检查准备新建的个体。已有角色的召回时长、技能冷却和临时增益不能改变其身份。 */
export function isTransientSummon(row: Record<string, unknown>, narrative = ''): boolean {
  const name = clean(row.姓名 ?? row.名称 ?? row.name ?? row.n).split('|')[0];
  const role = [row.类别, row.人物类型, row.种类, row.身份, row.职业, row.单位类型, row.阶位,
    row.npcTag, row.tag, row.species, row.profession, row.realm, row.r, row.ty].map(clean).join('|');
  const status = clean(row.状态 ?? row.status);
  const origin = [row.背景, row.background, row.bg, row.召唤来源].map(clean).join('|');
  if (persistent.test(role) || persistent.test(origin) || persistent.test(status)) return false;
  if (temporary.test(role) || temporary.test(name)) return true;
  if (/召唤师|召唤者|驭兽师|驯兽师/.test(role)) return false;
  const summoned = conjured.test(role) || conjured.test(name) || /召唤而来|被召唤出|技能造物/.test(origin);
  const details = [status, origin].flatMap(text => text.split(/[|，,。；;]/));
  // “被临时召唤物击伤”“擅长临时召唤”均不能据此把受击者或施法者认作造物。
  if (details.some(describesSelf)) return true;
  if (summoned) {
    const lifetime = clean(row.持续时间 ?? row.存在时间 ?? row.duration);
    if (duration.test(lifetime) || group.test(name) || group.test(role)) return true;
    if (details.some(timed) || role.split(/[|，,（(]/).some(timed)) return true;
  }
  if (name.length < 2 || !narrative.includes(name)) return false;
  // 仅采信姓名紧邻的指向性表述，避免把施法者、旁观者或另一只召唤物的时限串到本体。
  for (const sentence of narrative.split(/[。！？；\n]/)) {
    if (!sentence.includes(name)) continue;
    const clauses = clean(sentence).split(/[，,]/);
    for (const [i, part] of clauses.entries()) {
      const at = part.indexOf(name);
      if (at < 0 || persistent.test(part) || /假如|如果|准备|打算|并未|没有|并非|不是/.test(part)) continue;
      const before = part.slice(Math.max(0, at - 18), at);
      const after = part.slice(at + name.length);
      if (/^(?:的|分身|镜像)/.test(after)) continue;
      if (temporary.test(before) && target.test(before)) return true;
      if (/召唤(?:出|来)?了?(?:一[群队批排波]|成群的?|成批的?|大量的?|(?:[2-9]|\d{2,}|[二三四五六七八九十百两]+)[具只名头个])$/.test(before)) return true;
      if (/^(?:是|为|系|只是|属于|[（(])/.test(after) && describesSelf(after.slice(0, 16))) return true;
      if ((summoned || target.test(before)) && timed(after || clauses[i + 1] || '')) return true;
    }
  }
  return false;
}
