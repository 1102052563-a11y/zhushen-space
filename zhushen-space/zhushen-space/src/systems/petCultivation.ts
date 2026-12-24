import { useEffect, useState } from 'react';
import { PET_CULTIVATE_RULE } from '../promptRules';
import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { usePetEvo } from '../store/petEvoStore';
import type { EvolutionContext } from './evolutionRequest';
import { reportGenerationFailure } from './generationDiagnostics';
import { npcReplyCheck, petChatCompletion } from './npcEvolutionHelpers';
import { buildNpcPhaseSystemPrompt } from './npcEvolutionPrompts';
import { ensureNpcLuck, ensureNpcVitalsCap } from './narrativeVitals';
import { petApiReady, petEvolutionCommands, sameLivingPet } from './petEvolutionPhase';
import { parseAllCharCommands, applyCharacterCommands, parseAllNpcCommands, applyNpcCommands } from './stateParser';
import { runStateTransaction } from './stateTransaction';

type Material = { id: string; name: string; qty: number };
type Proposal = { pet: NpcRecord; materials: Material[]; current(): boolean; signal?: AbortSignal; result?: string; check?: ReturnType<typeof npcReplyCheck> };
type View = { pet: NpcRecord; loading: boolean; error: string; result: string };
interface CultivationContext {
  evolutionTurn: EvolutionContext['evolutionTurn'];
  applyNpcShortCommandsImpl(reply: string, petId: string, narrative: string): number;
  onAccepted(name: string, total: number): void;
}

function checkMaterials(materials: Material[]) {
  const items = useItems.getState().items;
  const seen = new Set<string>();
  for (const { id, name, qty } of materials) {
    const item = items.find(it => it.id === id);
    if (!item || seen.has(id) || item.name !== name || item.equipped || item.archived ||
        !Number.isSafeInteger(qty) || qty < 1 || !Number.isFinite(item.quantity) || item.quantity < qty) {
      throw Error('「' + name + '」数量不足或已不可用，请重新选择材料。');
    }
    seen.add(id);
  }
}

function petState(id: string) {
  // 写回完全相同的属性也会刷新 updatedAt，不能据此认定培养生效。
  const pet = { ...useNpc.getState().npcs[id], updatedAt: undefined };
  return JSON.stringify([pet, useCharacters.getState().characters[id]]);
}

// 只接受目标宠物的变化。无变化、材料不足或任一存储写入异常时，档案、技能和背包一起撤销。
function applyCultivation(pet: NpcRecord, reply: string, materials: Material[], ctx: CultivationContext) {
  checkMaterials(materials);
  return runStateTransaction('宠物培养', () => {
    const id = pet.id;
    const before = petState(id);
    const profiles = applyNpcCommands(parseAllNpcCommands(reply).filter(c => c.id === id && c.type === 'add'));
    const skills = applyCharacterCommands(parseAllCharCommands(reply).filter(c => c.charId === id));
    // 采纳表示主人已授权投入，和自动演化的成长门控分开。
    const shorts = ctx.applyNpcShortCommandsImpl(reply, id, '');
    if (before === petState(id)) throw Error('没有可应用到该宠物的提升，请重新生成。');
    ensureNpcLuck(target => target === id);
    ensureNpcVitalsCap(target => target === id);
    for (const m of materials) {
      const inventory = useItems.getState();
      const quantity = inventory.items.find(it => it.id === m.id)?.quantity ?? 0;
      inventory.consumeItem(m.id, m.qty);
      const after = useItems.getState().items.find(it => it.id === m.id)?.quantity ?? 0;
      if (after !== quantity - m.qty) throw Error('「' + m.name + '」扣除数量不符，已取消培养。');
    }
    const applied = profiles.concat(skills).filter(r => r.ok && !r.skipped).length;
    return Math.max(1, applied + shorts);
  });
}

/** 每次打开或重掷都更换请求对象。关闭、切换宠物或停止时，旧回复不能再写入面板。 */
export function createPetCultivation(ctx: CultivationContext, show: (view: View | null) => void) {
  let active: Proposal | undefined;
  function openCultivateFor(pet: NpcRecord) {
    const { current, signal } = ctx.evolutionTurn();
    active = { pet, materials: [], current, signal };
    show({ pet, loading: false, error: '', result: '' });
  }
  function closeCultivate() {
    active = undefined;
    show(null);
  }
  function checkTarget(request: Proposal) {
    if (!request.current() || !sameLivingPet(request.pet, useNpc.getState().npcs[request.pet.id])) {
      throw Error('本次培养已失效，请重新打开培养面板。');
    }
  }
  function fail(request: Proposal, error: unknown) {
    if (active !== request) return;
    request.result = undefined;
    show({ pet: request.pet, loading: false, error: error instanceof Error ? error.message : '培养未完成，请重试。', result: '' });
  }
  async function runPetCultivation(prompt: string, materials: Material[]) {
    if (!active) return;
    const check = npcReplyCheck('宠物培养');
    const request: Proposal = { pet: active.pet, current: active.current, signal: active.signal, check, materials: materials.map(m => ({ ...m })) };
    active = request;
    const { pet } = request;
    try {
      checkTarget(request);
      checkMaterials(request.materials);
      if (!petApiReady()) {
        const error = Error('宠物培养接口未配置，请在 API 接口库中选择 pet 路由或启用共享接口。');
        reportGenerationFailure({ label: '宠物培养', stage: '配置', error });
        throw error;
      }
      show({ pet, loading: true, error: '', result: '' });
      const petEntries = usePetEvo.getState().settings.entries;
      // 复用整套 NPC 规则体系 + 目标宠物档案快照，末尾追加「培养铁则」PET_CULTIVATE_RULE（合理性/不灌水/不越阶）。
      const systemPrompt = buildNpcPhaseSystemPrompt(petEntries, '', pet.id, undefined, PET_CULTIVATE_RULE, [pet]);
      const matText = materials.length ? materials.map((m) => `- ${m.name} ×${m.qty}`).join('\n') : '（无材料·仅凭主人的调教与培养方向）';
      const userContent = `# 培养对象\n${pet.name}（角色ID ${pet.id}·详见系统提示中的角色档案）\n\n# 投入的材料（来自主人的储存空间·采纳后会被消耗）\n${matText}\n\n# 主人的培养意图（玩家输入）\n${prompt.trim() || '（未填写·请按材料与常理给出合理的小幅提升）'}\n\n---\n请据【宠物/召唤物·培养铁则】：先输出一段简短【培养叙述】（过程 + 所得 + 为何合理），随后输出 <state> / <upstore> 指令，把合理的提升写到该宠物（角色ID ${pet.id}）。只动这一只，勿碰主角 / 其它 NPC / 货币。`;
      const reply = check.watch(await petChatCompletion(systemPrompt, userContent, 'petCultivation', request.signal, check.onTrace));
      if (active !== request) return;
      checkTarget(request);
      request.result = petEvolutionCommands(reply, '宠物培养', check.repairs);
      show({ pet, loading: false, error: '', result: request.result });
    } catch (error) {
      if (active === request && request.current()) check.fail(error);
      fail(request, error);
    }
  }
  function acceptPetCultivation() {
    const request = active;
    if (!request?.result) return;
    const reply = request.result;
    request.result = undefined;
    let total: number;
    try {
      checkTarget(request);
      total = applyCultivation(request.pet, reply, request.materials, ctx);
    } catch (error) {
      if (active === request && request.current()) request.check?.fail(error, '写入');
      fail(request, error);
      return;
    }
    closeCultivate();
    ctx.onAccepted(request.pet.name, total);
  }
  return {
    openCultivateFor, closeCultivate, runPetCultivation, acceptPetCultivation,
    dispose: () => { active = undefined; },
  };
}

export function usePetCultivation(ctx: CultivationContext) {
  const [panel, setPanel] = useState<View | null>(null);
  const [actions] = useState(() => createPetCultivation(ctx, setPanel));
  useEffect(() => actions.dispose, [actions]);
  return { panel, ...actions };
}
