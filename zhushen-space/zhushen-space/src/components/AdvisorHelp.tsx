import type { AdvisorMode } from './AdvisorStudio';
import GameGlyph from './GameGlyph';
import './AdvisorHelp.css';

type Guide = {
  summary: string;
  steps: string;
  impact: string;
  cost: string;
  control: string;
};

const guides: Record<AdvisorMode, Guide> = {
  chat: {
    summary: '商量下一步，也能起草任务和伏笔',
    steps: '选一个话题或直接提问。想设计任务、伏笔或世界历，说明要新增还是修改。',
    impact: '问答不推进回合。先检查提案，点「确认应用」才会写入存档。',
    cost: '发送和追问会调用参谋接口。挑选话题、查看资料、应用提案不调用模型。',
    control: '不合适就选「让参谋调整」。清空问答不会撤销已应用的提案，应用后可到对应面板修改。',
  },
  guide: {
    summary: '定下氛围和节奏，走向仍由你选',
    steps: '自己写一句方向并保存，或在下方让参谋代拟。选好节奏，再点「开启引导」。',
    impact: '正文会参考你的方向。你可以随时绕路或拒绝。节奏设置也适用于已启用的大纲。',
    cost: '「生成引导」会调用参谋接口。手写和调节节奏不另发请求，开启后按需给正文添加一段提示。',
    control: '点「暂停引导」就能停用，内容会保留。大纲有独立开关，生成新方向会替换旧内容。',
  },
  outline: {
    summary: '规划接下来的几幕，可以边玩边改',
    steps: '用默认模板或改好模板再保存。写下想法，点「生成大纲」。看过各幕安排后，再点「启用大纲」。',
    impact: '启用后，正文只在行动相关时参考当前幕。动态调整会按实际结果改写后续，你可以离开原有路线。',
    cost: '生成和手动发起动态修订会调用参谋接口。启用大纲和动态调整后，每回合最多另核对一次。',
    control: '暂停大纲可停用整份计划。下方可回退最近一次自动修订，手动改动或重新生成后不可回退。',
  },
  sequence: {
    summary: '逐幕改目标、调顺序或跳过一幕',
    steps: '和大纲共用一份计划。点开一幕，查看触发条件、目标和分支。第一幕待演内容就是当前幕。',
    impact: '启用后，当前幕可影响之后的正文。完成或跳过只改变安排，不会替你行动、发放奖励或推进回合。',
    cost: '手动编辑和移动不调用模型。生成序列、重排后续会调用参谋接口。自动核对与大纲共用一次请求。',
    control: '想保留已完成和跳过的幕，用「重排后续」。手动完成或跳过不能直接撤销，确认前请检查幕名。',
  },
  simulate: {
    summary: '试走另一条路，看看选择的后果',
    steps: '输入一个假设，点「开始推演」。随后可以追问，也可以留空点「继续推演」，让参谋再走一步。',
    impact: '推演独立保存，不进入正文，不改任务、角色状态或大纲。想让这个选择真的发生，回到游戏自己行动。',
    cost: '每次开始或继续推演都会调用参谋接口。打开本页和填入示例不调用模型。',
    control: '想换一个假设重新开始，点「清空推演」。它只删除当前世界的推演记录和草稿，清空后无法直接找回。',
  },
};

export default function AdvisorHelp({ mode, open, toggle }: {
  mode: AdvisorMode; open: boolean; toggle(): void;
}) {
  const guide = guides[mode];
  return <>
    <button className="adv-help" onClick={toggle} aria-expanded={open} aria-controls={open ? 'adv-help-body' : undefined}>
      <span>{guide.summary}</span>
      <b><GameGlyph name="book" size={15} />{open ? '收起说明' : '使用说明'}<GameGlyph name="down" size={14} /></b>
    </button>
    {open && <div className="adv-options adv-instructions" id="adv-help-body" tabIndex={0}>
      <dl>
        <div><dt>怎么用</dt><dd>{guide.steps}</dd></div>
        <div><dt>对正文</dt><dd>{guide.impact}</dd></div>
        <div><dt>接口费用</dt><dd>{guide.cost}</dd></div>
        <div><dt>如何调整</dt><dd>{guide.control}</dd></div>
      </dl>
      <p>可在右上角「接口」查看所用模型。实际费用按你的接口计费规则计算。</p>
    </div>}
  </>;
}
