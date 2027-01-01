import { useCombat } from '../store/combatStore';
import { useCraft, type CraftProduct, type CraftSession } from '../store/craftStore';
import { useGame } from '../store/gameStore';
import { useItems } from '../store/itemStore';
import { alchemyCraftBlock, alchemyDay, alchemyState, entryFor, recordAlchemyCraft } from './alchemy';
import { alchemyFormula } from './alchemyCatalog';
import type { AlchemyProduct } from './alchemyTypes';
import { learnedEffectKey, type LearnedTarget } from './craftLearned';
import { effectiveResource } from './derivedStats';
import { playerMaxEp } from './playerVitals';

/** 只在这次开炉会话中保留。撤销不需要退法力，重试不能更换剂型或重复付费。 */
export interface AlchemyQuote {
  id: string;
  day: number;
  ep: number;
  variant?: string;
  quick: boolean;
  issue: string;
}

function energy() {
  const player = useGame.getState().player;
  const max = playerMaxEp();
  return { max, current: effectiveResource(player.mp, player.maxMp, max) };
}

export function quoteAlchemy(target?: LearnedTarget): AlchemyQuote | undefined {
  const recipe = target?.recipe;
  if (!recipe?.alchemyId) return;
  const id = recipe.alchemyId;
  const state = alchemyState();
  const formula = alchemyFormula(id);
  const day = alchemyDay();
  const { max, current } = energy();
  const percent = id === '活力原液' ? 25 : 5 * (1 + (formula?.tier ?? 0));
  const variant = state?.variant[id];
  const base = Math.ceil(max * percent / 100);
  const ep = variant === '改良' ? Math.max(1, Math.ceil(base * 0.9)) : base;
  const quick = state?.bomb === '快速制造' && /^(低|中|高|特)级精神力炸弹$/.test(id) && state.fastDay !== day;
  let issue = '';
  if (!state || !formula || !recipe.id || entryFor(id, state)?.r !== recipe) issue = '此配方尚未在副职业界面确认研习';
  else if (recipe.name !== formula.name || recipe.materials !== formula.materials)
    issue = '原典图纸名称或用料已变化，请先在炼金实验室核方';
  else if (useCombat.getState().battle.active) issue = '战斗中不能开炉或领取炼金成品';
  else if (!Number.isSafeInteger(base) || base < 1 || !Number.isFinite(current)) issue = '请先检查角色法力上限';
  else if (current < ep) issue = '法力不足，现有 ' + current + ' EP，本炉需 ' + ep + ' EP';
  else issue = alchemyCraftBlock(id);
  return Object.freeze({ id, day, ep, variant, quick, issue });
}

/** 将当前状态与开炉前确认的条件对照。资格、限额和 EP 在预览后仍可能变化。 */
export function validateAlchemy(session: CraftSession) {
  const quote = quoteAlchemy(session.learned);
  if (quote?.issue) throw Error(quote.issue);
  const locked = session.alchemyQuote;
  if (session.phase !== 'idle' && (quote?.id !== locked?.id || quote?.day !== locked?.day ||
      quote?.quick !== locked?.quick || quote?.variant !== locked?.variant || quote?.ep !== locked?.ep))
    throw Error('炼金研习、日期或成本已改变，请重新备料。');
  return quote;
}

function isApproved(session: CraftSession) {
  return session.quality?.tier === 'success' || session.quality?.tier === 'perfect';
}

export function potencyAllowed(id: string) {
  const f = alchemyFormula(id);
  return f?.use === '饮用' || f?.use === '投掷';
}

const doses = (id: string) => id === '林荫药剂' || id === '龙之力' || alchemyFormula(id)?.use === '造物' ? 3 : 1;

/** 认证图纸的效果原本就固定。稳定复现只给已成功过的同版同档产品节约法力，不改掷骰。 */
export function alchemyEnergy(session: CraftSession) {
  const ep = session.alchemyQuote?.ep ?? 0;
  if (!ep || !isApproved(session) || session.learned?.recipe.specialty !== 'stability') return ep;
  const key = learnedEffectKey(session);
  const made = key && Object.values(useCraft.getState().discovered).some(entry => entry.learned?.signature === key);
  return made ? Math.ceil(ep * 0.8) : ep;
}

/** 只有原典中已知的图纸才由本地确定成品。失败和瑕疵不保留可触发效果的名称。 */
export function alchemyPreview(session: CraftSession): CraftProduct {
  const lock = session.alchemyQuote;
  const formula = alchemyFormula(lock?.id);
  if (!lock || !formula || !session.quality) throw Error('炼金图纸已失效。');
  const gradeDesc = session.quality.ceilingName;
  if (!isApproved(session)) return {
    name: session.quality.tier === 'fail' ? '炼金残渣' : '瑕疵试料',
    category: '材料', subType: '废料', gradeDesc,
    effect: '仅供复盘，不能使用或交付。', intro: '原方 · ' + formula.name + '。未获得合格证明。',
  };
  const use = lock.variant === '外用' ? '外用' : formula.use;
  const potency = session.learned?.recipe.specialty === 'potency' && potencyAllowed(formula.id);
  const category = use === '造物' ? '特殊物品' : use === '场景' ? '重要物品' : '消耗品';
  const detail = lock.variant === '外用' && formula.id === '活力原液'
    ? '捏碎外用，立即恢复 22% 生命，无后续恢复。' : formula.effect;
  return {
    name: formula.name, category, gradeDesc,
    subType: use === '造物' ? '休眠造物' : '炼金·' + use,
    effect: (potency ? '【增效】' : '') + detail,
    intro: [formula.source, lock.variant && '版本 · ' + lock.variant, use === '造物' && '激活前不占随行位',
      doses(formula.id) > 1 && '初始 3 次', use === '场景' && '限相应剧情目标'].filter(Boolean).join('　'),
  };
}

export function settleAlchemy(session: CraftSession): AlchemyProduct | undefined {
  const lock = session.alchemyQuote;
  if (!lock) return;
  const expected = alchemyPreview(session);
  if (session.pending?.length !== 1 || JSON.stringify(session.pending[0]) !== JSON.stringify(expected))
    throw Error('本炉成品与原典图纸不一致，请重新预览。');
  const { max, current } = energy();
  const ep = alchemyEnergy(session);
  if (current < ep) throw Error('法力不足，请先恢复。');
  useGame.setState(s => ({ player: { ...s.player, maxMp: max, mp: current - ep } }));
  if (!isApproved(session)) return;
  const batch = globalThis.crypto?.randomUUID?.() ?? 'alch_' + Date.now() + '_' + Math.random().toString(36).slice(2);
  return {
    id: lock.id, day: lock.day, variant: lock.variant, batch, review: '合格', uses: doses(lock.id),
    potency: session.learned?.recipe.specialty === 'potency' && potencyAllowed(lock.id),
  };
}

export function verifyAlchemyBatch(product: AlchemyProduct, grade: string) {
  const found = useItems.getState().items.filter(i => i.alchemy?.batch === product.batch);
  const actual = found[0]?.alchemy;
  if (found.length !== 1 || !actual || found[0].quantity !== 1 || found[0].gradeDesc !== grade ||
      found[0].name !== product.id || actual.id !== product.id || actual.day !== product.day ||
      actual.variant !== product.variant || actual.uses !== product.uses ||
      actual.review !== product.review || actual.potency !== product.potency)
    throw Error('炼金批次未能单独入库。');
}

export function registerAlchemy(product: AlchemyProduct, grade: string) {
  verifyAlchemyBatch(product, grade);
  recordAlchemyCraft(product, grade);
}
