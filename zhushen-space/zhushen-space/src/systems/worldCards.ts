import { generationScope } from './generationDiagnostics';
import { WORLDVIEW_GEN_PROMPT } from '../promptRules';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { lenientJsonParse } from './stateParser';
import { useSkillTree } from '../store/skillTreeStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { realmFromLevel } from './derivedStats';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord, formatWorldviewForInjection, formatInheritAnchors, normWorldName, type Worldview } from '../store/worldRecordStore';
import { useCharacters } from '../store/characterStore';
import { getPrompt } from '../store/promptOverrideStore';
import type { WorldOption } from '../components/WorldSelector';
import { PROFESSION_QUEST_PROMPT } from '../worldGenPrompt';
import type { WorldRequest } from './worldRequests';
import { evolutionReply } from './evolutionRequest';
import type { EntryQuests } from './worldEntry';

export function readProfessionQuests(raw: string): EntryQuests {
  const match = /<职业任务>\s*([\s\S]*?)\s*<\/职业任务>/.exec(raw);
  if (!match) return { profQuests: raw, profTasks: [] };
  const display = raw.replace(match[0], '').trim();
  let tasks: NonNullable<EntryQuests['profTasks']> = [];
  try {
    const values: unknown = JSON.parse(match[1]);
    if (Array.isArray(values)) tasks = values.flatMap(x => {
      if (!x || typeof x.name !== 'string' || !x.name.trim()) return [];
      return [{ name: x.name.trim(), desc: String(x.desc ?? ''), reward: String(x.reward ?? '') }];
    });
  } catch { /* 非结构化的编辑只用于正文，不沿用此前的任务。 */ }
  return { profQuests: display || tasks.map(t => [t.name, t.desc, t.reward].filter(Boolean).join(' · ')).join('\n'), profTasks: tasks };
}

// 🎯 职业任务生成：读主角技能树 + 副职业树 → 为某张世界卡生成贴合其流派的额外职业任务与奖励（与世界选择共用 'world' api）。
function buildPlayerClassBrief(): string {
  try {
    const ch: any = useCharacters.getState().characters['B1'] ?? {};
    const st = useSkillTree.getState();
    const prog: any = (st.progress as any)?.['B1'];
    // 只读【玩家自设】的技能树，不读一开始的内置默认树（剑士/灭法…）：当前生效树是玩家自设(source!=='builtin')就用它；
    // 否则挑一棵玩家自设、投入点数最多的树；都没有则不写职业树行（改由下方"已掌握技能/天赋"体现流派）。
    const investedOf = (t: any) => (t?.nodes ?? []).reduce((n: number, nd: any) => n + (prog?.ranks?.[nd?.id] ?? 0), 0);
    let tree: any = prog?.activeTreeId ? (st.trees as any)?.[prog.activeTreeId] : undefined;
    if (!tree || tree.source === 'builtin') {
      const own = Object.values((st.trees as any) ?? {}).filter((t: any) => t?.source && t.source !== 'builtin');
      tree = own.sort((a: any, b: any) => investedOf(b) - investedOf(a))[0];
    }
    const sp = useSubProfTree.getState();
    const parts: string[] = [];
    if (tree && tree.source !== 'builtin') {
      const branches = Array.isArray(tree.branches) ? tree.branches.map((b: any) => b?.name).filter(Boolean).join('、') : '';
      parts.push(`【主职业·技能树】${tree.title || tree.name || '未命名树'}${branches ? `（流派：${branches}）` : ''}｜已投入潜能点 ${investedOf(tree) || (prog?.spent ?? 0)}`);
    }
    const skills = (ch.skills ?? []).map((s: any) => `${s.name}${s.rarity ? `(${s.rarity})` : ''}${s.level ? `·${s.level}` : ''}`).filter(Boolean);
    if (skills.length) parts.push(`【已掌握技能（${skills.length}）】${skills.slice(0, 24).join('、')}`);
    const traits = (ch.traits ?? []).map((t: any) => `${t.name}${t.rarity ? `(${t.rarity}级)` : ''}`).filter(Boolean);
    if (traits.length) parts.push(`【天赋（${traits.length}）】${traits.slice(0, 20).join('、')}`);
    const subs = (ch.subProfessions ?? []).map((s: any) => `${s.name}${s.tier ? `（${s.tier}）` : ''}`).filter(Boolean);
    if (subs.length) parts.push(`【副职业】${subs.join('、')}`);
    const recipes = (ch.subProfessions ?? []).flatMap((s: any) => Array.isArray(s.recipes) ? s.recipes.map((r: any) => r?.name).filter(Boolean) : []);
    if (recipes.length) parts.push(`【已解锁配方（${recipes.length}）】${recipes.slice(0, 20).join('、')}`);
    // 副职业树同理：只列玩家自设的（不列内置炼金术/锻造默认树）
    const subTrees = [...new Set(Object.values((sp.trees as any) ?? {}).filter((t: any) => t?.source && t.source !== 'builtin').map((t: any) => t?.profession).filter(Boolean))] as string[];
    if (subTrees.length && !subs.length) parts.push(`【副职业树】${subTrees.join('、')}`);
    return parts.join('\n') || '（主角暂无职业树 / 技能 / 副职业数据——请据主角当前定位设计贴身但通用的职业机遇）';
  } catch { return '（读取职业档案失败，请据主角当前定位设计职业机遇）'; }
}

export function createWorldCards(setRawResponse: (raw: string) => void) {
  // 🌐 世界观生成核心：读主角当前阶位/等级 + 卡片全字段 → AI → 返回 Worldview（失败弹窗并返回 null）。卡片生成/面板重生成共用。
  async function genWorldviewCore(world: {
    name: string; tier?: string; worldType?: string; dangerLevel?: string; peakPower?: string; contractorDist?: string;
    region?: string; desc?: string; entryPoint?: string; identity?: string; mainMission?: string; sideMission?: string; warning?: string; reward?: string;
  }, live: WorldRequest): Promise<Worldview | null> {
    const chain = resolveApiChain('world', useSettings.getState().api).filter((a) => a.baseUrl && a.apiKey);
    if (chain.length === 0) { alert('请先配置 API（世界选择的接口路由或全局 API），再生成世界观'); return null; }
    const prof = usePlayer.getState().profile;
    const tier = prof.tier || realmFromLevel(prof.level ?? 1);
    const playerBlock = [
      '【主角档案（据此把世界的强度/规模/剧情烈度调到与主角相称·务必合理）】',
      `阶位：${tier}　等级：Lv.${prof.level ?? 1}`,
      prof.homeParadise && `所属乐园：${prof.homeParadise}`,
      prof.profession && `职业：${prof.profession}`,
      prof.identity && `当前身份：${prof.identity}`,
    ].filter(Boolean).join('\n');
    const cardBlock = [
      '【世界卡片（唯一事实来源·世界观必须与此一致、不得矛盾或另造世界）】',
      `世界名：${world.name}`,
      world.worldType && `类型：${world.worldType}`,
      world.tier && `阶位：${world.tier}`,
      world.dangerLevel && `难度：${world.dangerLevel}`,
      world.peakPower && `巅峰战力：${world.peakPower}`,
      world.contractorDist && `契约者分布：${world.contractorDist}`,
      world.region && `任务区域：${world.region}`,
      world.identity && `主角身份：${world.identity}`,
      world.desc && `世界简介：\n${world.desc}`,
      world.entryPoint && `切入点：\n${world.entryPoint}`,
      world.mainMission && `主线任务：\n${world.mainMission}`,
      world.sideMission && `支线任务：\n${world.sideMission}`,
      world.warning && `警告：\n${world.warning}`,
      world.reward && `奖励预览：${world.reward}`,
    ].filter(Boolean).join('\n');
    // 续作续写：本世界若有历史记录（上次的世界观骨架 + 离开时的进度锚点），作为续作参照喂进去——别当全新世界从头另造。
    const _nn = normWorldName(world.name);
    const _priors = useWorldRecord.getState().records
      .filter((r) => r.status === 'left' && normWorldName(r.name) === _nn && (r.worldview || r.summary));
    let _priorBlock = '';
    if (_priors.length > 0) {
      const _last = _priors[_priors.length - 1];   // 最近一次离开的记录
      const _pv = _last.worldviewText ?? (_last.worldview ? formatWorldviewForInjection(_last.worldview) : '');
      const _anchors = _last.summary?.['继承要点'];
      const _pa = _anchors ? formatInheritAnchors(_anchors) : '';
      const _seg: string[] = ['【上一次在本世界的记录（★续作·主角不是第一次来·据此延续，别当全新世界从头另造）】'];
      if (_pv) _seg.push('· 上次世界观骨架：\n' + _pv);
      if (_pa) _seg.push('· 上次离开时的进度锚点：\n' + _pa);
      if (_seg.length > 1) _priorBlock = _seg.join('\n');
    }
    const userMsg = `${playerBlock}\n\n${cardBlock}${_priorBlock ? '\n\n' + _priorBlock : ''}\n\n请据以上为【${world.name}】生成世界观骨架 JSON${_priorBlock ? '（这是续作——延续上次记录里的世界局势、关键人物、遗留后果与主角在此世界的影响 / 名声，别推翻另起；主角带着上次的印记再临本世界）' : ''}（只输出 JSON）。`;
    const responseCheck = generationScope();
    try {
      const { content } = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: getPrompt('WORLDVIEW_GEN_PROMPT', WORLDVIEW_GEN_PROMPT) },
        { role: 'user', content: userMsg },
      ], { promptTask: 'worldView', timeoutMs: 180000, signal: live.signal }));
      if (!live()) return null;
      setRawResponse(content || '');   // 便于「查看返回」排查
      const jsonText = evolutionReply(content, '世界观', false).match(/\{[\s\S]*\}/)?.[0] ?? content;
      const wv = lenientJsonParse(jsonText) as Worldview;
      if (!wv || typeof wv !== 'object' || !wv.世界名) throw new Error('返回的不是有效世界观 JSON（可点「查看返回」排查）');
      wv.世界名 = world.name;   // 世界名以卡片为准，防 AI 改名导致同名匹配错位
      return wv;
    } catch (e: any) {
      responseCheck.fail(e);
      if (live()) alert('世界观生成失败：' + (e?.message ?? String(e)));
      return null;
    }
  }

  function draft(name: string) {
    return useWorldRecord.getState().records.find(r => r.status === 'draft' && normWorldName(r.name) === normWorldName(name));
  }
  async function generateWorldview(world: WorldOption, live: WorldRequest) {
    const previous = draft(world.name);
    const wv = await genWorldviewCore(world, live);
    if (!wv || !live() || draft(world.name) !== previous) return;
    const prof = usePlayer.getState().profile;
    useWorldRecord.getState().upsertDraft({
      name: world.name, tier: String(world.tier || ''), worldview: wv,
      cardSnapshot: {
        name: world.name, tier: String(world.tier || ''), worldType: world.worldType, dangerLevel: world.dangerLevel,
        peakPower: world.peakPower, contractorDist: world.contractorDist, region: world.region, desc: world.desc,
        entryPoint: world.entryPoint, identity: world.identity || '', mainMission: world.mainMission,
        sideMission: world.sideMission, warning: world.warning, reward: world.reward,
      },
      playerTier: prof.tier || realmFromLevel(prof.level ?? 1), playerLevel: prof.level ?? 1,
    });
  }

  async function generateProfessionQuests(world: WorldOption, live: WorldRequest) {
    const chain = resolveApiChain('world', useSettings.getState().api).filter((a) => a.baseUrl && a.apiKey);
    if (chain.length === 0) { alert('请先配置 API（与世界选择同一条 world 接口），再生成职业任务'); return; }
    const responseCheck = generationScope();
    try {
      const card = [
        `【世界名】${world.name}${world.tier ? `（阶位 ${world.tier}）` : ''}`,
        world.worldType ? `【类型】${world.worldType}` : '',
        world.dangerLevel ? `【难度】${world.dangerLevel}` : '',
        world.peakPower ? `【巅峰战力】${world.peakPower}` : '',
        world.desc ? `【简介】${world.desc}` : '',
        world.region ? `【任务区域】${world.region}` : '',
        world.mainMission ? `【主线】${world.mainMission}` : '',
        world.sideMission ? `【支线】${world.sideMission}` : '',
        world.identity ? `【主角身份】${world.identity}` : '',
      ].filter(Boolean).join('\n');
      const userMsg = `【目标世界卡】\n${card}\n\n【主角的职业树 / 副职业档案】\n${buildPlayerClassBrief()}\n\n请据以上，为主角在【${world.name}】设计 2~4 条贴合其职业流派 / 副职业的专属任务与奖励（奖励忠于设定、与阶位 / 世界阶相称、绝不虚高）。`;
      const { content } = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: getPrompt('PROFESSION_QUEST_PROMPT', PROFESSION_QUEST_PROMPT) },
        { role: 'user', content: userMsg },
      ], { promptTask: 'professionQuest', timeoutMs: 180000, signal: live.signal }));
      if (!live()) return;
      setRawResponse(content || '');
      const quest = readProfessionQuests(evolutionReply(content, '职业任务', false));
      if (!quest.profQuests?.trim()) throw Error('没有收到有效的职业任务，请重试。');
      return quest;
    } catch (error) {
      responseCheck.fail(error);
      if (live()) alert('职业任务生成失败：' + (error instanceof Error ? error.message : String(error)));
    }
  }

  async function regenWorldviewForRecord(recordId: string, live: WorldRequest) {
    const rec = useWorldRecord.getState().getById(recordId);
    if (!rec) return;
    const cs = rec.cardSnapshot || {};
    const wv = await genWorldviewCore({ ...cs, name: rec.name, tier: rec.tier || cs.tier }, live);
    if (wv && live() && useWorldRecord.getState().getById(recordId) === rec) {
      useWorldRecord.getState().setWorldview(recordId, wv);
    }
  }
  return { generateWorldview, generateProfessionQuests, regenWorldviewForRecord };
}
