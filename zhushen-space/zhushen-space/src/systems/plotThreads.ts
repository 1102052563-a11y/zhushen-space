import { useMisc, type StoryThread } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { defaultStoryConfig } from './storyMemory/types';
import { sameWorld, isHomeWorld } from './worldScope';

export const DUN_AGE = defaultStoryConfig.reminderAge;
export const DUN_MAX = defaultStoryConfig.reminderLimit;
export const TRUTH_PERIOD = 6;
export const TRUTH_CAP = 12;

export function threadInCurrentWorld(thread: StoryThread, currentWorld?: string): boolean {
  const cur = currentWorld?.trim();
  return !cur || isHomeWorld(cur) || !thread.world || isHomeWorld(thread.world) || sameWorld(thread.world, cur);
}

export function activeThreads(threads: StoryThread[], world?: string) {
  return threads.filter(t => t?.id && t.title && !/已回收|已废弃/.test(t.state) && threadInCurrentWorld(t, world));
}

export function threadAge(thread: StoryThread, turn: number) {
  return thread.touched == null ? null : Math.max(0, turn - thread.touched);
}

export function collectStaleThreads(turn: number) {
  const { storyThreads, worldName } = useMisc.getState();
  const { reminderAge } = useSettings.getState().storyConfig;
  return activeThreads(storyThreads, worldName)
    .map(t => ({ ...t, age: threadAge(t, turn) }))
    .filter(t => t.age === null || t.age >= reminderAge)
    .sort((a, b) => (b.age ?? Infinity) - (a.age ?? Infinity));
}

export function buildForeshadowDunning(turn: number): string {
  const { remindThreads, reminderLimit } = useSettings.getState().storyConfig;
  if (!remindThreads) return '';
  const stale = collectStaleThreads(turn);
  if (!stale.length) return '';
  const lines = stale.slice(0, reminderLimit).map(t => {
    const age = t.age === null ? '久远' : `已 ${t.age} 回合`;
    return `- [${t.id}]「${t.title.slice(0, 100)}」${age}无进展${t.expect ? '，预期回收：' + t.expect.slice(0, 80) : ''}`;
  });
  const more = stale.length > reminderLimit ? `\n另有 ${stale.length - reminderLimit} 条较陈旧未列出。` : '';
  return `<伏笔催收>\n仅在时机合适时自然推进其中一条，不得把未证实的线索写成事实。\n${lines.join('\n')}${more}\n</伏笔催收>`;
}

/** <世界真相·重申> 块；仅每 TRUTH_PERIOD 回合且清单非空时出现。 */
export function buildTruthReinforcement(turn: number): string {
  if (turn <= 0 || turn % TRUTH_PERIOD !== 0) return '';
  const truths = (useMisc.getState().truths ?? []).map((t) => String(t ?? '').trim()).filter(Boolean);
  if (!truths.length) return '';
  const lines = truths.slice(0, TRUTH_CAP).map((t, i) => `${i + 1}. ${t}`);
  return `<世界真相·重申>\n（周期性强化注入·每 ${TRUTH_PERIOD} 回合一次：以下为已确立的关键事实，正文**不得违背**；若角色行为与之冲突，必须给出剧情内的合理理由。这些事实可能很久没被提及——那正是最容易写崩的地方。）\n${lines.join('\n')}\n</世界真相·重申>`;
}

export function buildPlotStateBrief(turn?: number): string {
  const { storyThreads, worldName, turnCount } = useMisc.getState();
  const { reminderAge } = useSettings.getState().storyConfig;
  const lines = activeThreads(storyThreads, worldName)
    .filter(t => (threadAge(t, turn ?? turnCount) ?? Infinity) < reminderAge)
    .slice(-4).map(t => '- ' + [t.title, t.subject, t.state, t.expect].filter(Boolean).join(' · ').slice(0, 140));
  return lines.length ? '【未决线索，按本轮证据推进】\n' + lines.join('\n') : '';
}

/** 正文注入组装用：三块合一（空块自动省略）；自身绝不抛错、不阻断正文。 */
export function buildPlotGuardInjection(turn: number): { role: 'system'; content: string }[] {
  const out: { role: 'system'; content: string }[] = [];
  try {
    const brief = buildPlotStateBrief(turn);
    if (brief) out.push({ role: 'system', content: brief });
    const dun = buildForeshadowDunning(turn);
    if (dun) out.push({ role: 'system', content: dun });
    const truth = buildTruthReinforcement(turn);
    if (truth) out.push({ role: 'system', content: truth });
  } catch (e) { console.warn('[plotGuard] 注入构建失败（跳过·不阻断正文）：', e); }
  return out;
}

/* 杂项演化阶段的清单维护规则（拼进杂项 systemPrompt；数据经 miscParser 的 truths(...) 指令落库） */
export const TRUTHS_MAINTAIN_RULE = `【已确立真相清单·维护规则（「世界真相周期强化注入」的数据源）】
- 用 truths(["事实1","事实2",...]) **单行·覆盖式**维护一个 ≤${TRUTH_CAP} 条的清单：只收「一旦违背，读者会觉得崩设定」的硬事实——身份秘密及知情人范围、誓言与债、身体特征/伤残、世界铁律、重大死亡。
- 每条 ≤40 字、写成可判定的陈述句（谁+什么，如「凯莉知道主角是契约者，其余土著不知」）；剧情进展/情绪变化不进清单；任务与数值也不进。
- 满 ${TRUTH_CAP} 条还要新增时，先合并或淘汰最不再要紧的；离开某任务世界后，该世界专属铁律应从清单移除（跨世界长线如主角自身之谜、乐园层面的秘密保留）。
- 清单无变化就**不输出** truths 指令。`;
