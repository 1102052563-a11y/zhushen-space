import { useSkillTree, type TreeDef, type TreeNode } from '../store/skillTreeStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { usePlayer } from '../store/playerStore';
import { allTreePool } from '../systems/treePool';
import { potentialBudget, type TreeCtx, type ProgressLike } from '../systems/skillTree';
import { goalRoute } from '../systems/treeGoal';
import { trackGrowth, useGrowthTarget, openGrowthPanel, draftGrowth } from '../systems/growthLinks';

/** 两个进度源均需订阅，跨面板消费、回退或奖励后立即重算。 */
export function useTreeWallet() {
  useSkillTree(s => s.progress.B1);
  useSubProfTree(s => s.progress.B1);
  const level = usePlayer(s => s.profile.level);
  const tier = usePlayer(s => s.profile.tier);
  const pool = allTreePool('B1');
  const base = potentialBudget(level, tier);
  const available = base + pool.bonus - pool.spent;
  const detail = '升级 ' + base + ' · 额外 ' + pool.bonus + ' · 主树已用 ' + pool.skillSpent + ' · 副职业已用 ' + pool.subProfSpent;
  return { available, detail };
}

export function TreeGoal({ tree, node, ctx, progress, available, select, close, craft = false }: {
  tree: TreeDef; node: TreeNode; ctx: TreeCtx; progress?: ProgressLike & { treeSpent?: number };
  available: number; select: (id: string) => void; close: () => void; craft?: boolean;
}) {
  const goal = useGrowthTarget();
  const kind = craft ? 'sub' : 'skill';
  const tracked = goal?.kind === kind && goal.treeId === tree.id && goal.nodeId === node.id && !goal.materials;
  const { invalid, steps, tier, min, gate } = goalRoute(tree, node, progress, ctx);
  const first = steps[0]?.node;
  if (!first && !tracked) return null;
  const socket = steps.find(s => s.node.socket);
  const askMentor = () => {
    const prereqs = steps.slice(0, -1).map(s => s.node.name + (s.node.socket ? '待镶嵌' : ' ' + s.from + '/' + s.to));
    const needs = [prereqs.length && '先修' + prereqs.slice(0, 4).join('、') + (prereqs.length > 4 ? '等' : ''),
      tier && '需要' + tier, gate && '本树累计投入需达' + gate + '点',
      min > available && '至少还缺' + (min - available) + '点潜能'].filter(Boolean).join('，');
    close();
    draftGrowth('我想在附近打听能指点「' + tree.profession + '」的导师或传承，了解' +
      (steps.at(-1)?.from ? '精进' : '修习') + '「' + node.name + '」的方法。' +
      (needs ? '当前' + needs + '。' : '') + '我只询问训练条件、代价和线索，暂不付款或学习。');
  };
  return <section className="path-plan" aria-label="目标路线">
    <div className="path-plan-title">
      <span>{invalid ? '前置连接异常，请核对模板' : !first ? '目标已达成' :
        (gate || socket ? '至少还需 ' : '还需 ') + min + ' 潜能'}</span>
      <button type="button" aria-pressed={tracked} onClick={() => trackGrowth(tracked ? undefined : {
        kind, treeId: tree.id, nodeId: node.id, name: node.name, profession: tree.profession,
      })}>{tracked ? '取消追踪' : '追踪目标'}</button>
    </div>
    {!invalid && first && <>
      <div className="path-plan-gaps">{[
        min > available ? '缺 ' + (min - available) + ' 点' : '投入后余 ' + (available - min) + ' 点',
        tier && '需要' + tier, gate ? '需本树累计 ' + gate + ' 点' : '', socket && '需镶嵌星核',
      ].filter(Boolean).join(' · ')}</div>
      {steps.length > 1 && <details>
        <summary>前置路线 · 先完成「{first.name}」</summary>
        {steps.map(({node: n, from, to, cost}) => <button key={n.id} type="button"
          onClick={() => select(n.id)} disabled={n.id === node.id}>
          <span>{n.name} {n.socket ? '' : from + '→' + to}</span><span>{n.socket ? '镶嵌' : cost + ' 点'}</span>
        </button>)}
      </details>}
      {first.id !== node.id && <button className="path-step" type="button" onClick={() => select(first.id)}>前往「{first.name}」 ›</button>}
      {tracked && <div><button type="button" className="path-step" onClick={askMentor}>请教导师 · 写入草稿</button></div>}
    </>}
  </section>;
}

export function TreeTargetLink({ close, craft, jump }: {
  close: () => void; craft?: boolean; jump: (treeId: string, nodeId: string) => void;
}) {
  const target = useGrowthTarget();
  if (!target || target.kind !== (craft ? 'sub' : 'skill')) return null;
  return <div className="path-current">
    <button type="button" onClick={() => {
      if (target.materials && target.recipeId) {
        close();
        openGrowthPanel('subProf', target);
      } else jump(target.treeId, target.nodeId);
    }}>追踪 · {target.name}{target.materials ? '备料' : ''} ›</button>
    <button type="button" onClick={() => trackGrowth()} aria-label="取消追踪目标">取消</button>
  </div>;
}

export function LegacyNodes({ count, spent, tree, resolve }: {
  count: number; spent: number; tree: TreeDef; resolve: () => boolean;
}) {
  if (!count && !spent) return null;
  return <div className="path-action-row">
    <span>旧档有 {count} 个未归属节点，占用 {spent} 潜能。请核对原树后再绑定。</span>
    {!!count && <button type="button" onClick={() => {
      if (!window.confirm('将旧档中未归属的 ' + count + ' 个节点绑定到「' + (tree.title || tree.profession) + '」？只恢复投入，不补发奖励。')) return;
      if (!resolve()) window.alert('节点与当前树不匹配，保留旧记录。请检查原树。');
    }}>绑定至当前树</button>}
  </div>;
}
