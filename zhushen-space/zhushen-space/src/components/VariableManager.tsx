/* 变量管理页 → 演化系统 · 功能中心
   原本是自定义变量编辑器（基本不用）+ 顶部一排挤在右上角的功能入口；
   现改为「居中、放大、分组」的模块卡片启动台。各模块仍是独立子面板（预设/API/调度）。 */
import { useState, useRef } from 'react';
import { downloadGlobalConfig, importGlobalConfig } from '../systems/configExport';
import VariableBridge from './VariableBridge';
import LockManager from './LockManager';
import OracleToolsPanel from './OracleToolsPanel';   // 🔮 剧情工具集中设置页（弧线/诊断/校正/参谋·借鉴 story-oracle）
import HealthOverview from './HealthOverview';       // 🩺 运行概览（借鉴 ACU 仪表盘·健康行+失败归因）
import { useSnapshots } from '../store/snapshotStore';
import { useSettings, type WorldDetailInjectConfig } from '../store/settingsStore';

type Cb = (() => void) | undefined;

/* 颜色映射用整段字面量类名，Tailwind 才不会被 purge 掉 */
const COLOR: Record<string, { ring: string; text: string }> = {
  sky:     { ring: 'border-sky-600/40 hover:border-sky-400/70 hover:bg-sky-500/10',         text: 'text-sky-300' },
  violet:  { ring: 'border-violet-600/40 hover:border-violet-400/70 hover:bg-violet-500/10', text: 'text-violet-300' },
  amber:   { ring: 'border-amber-600/40 hover:border-amber-400/70 hover:bg-amber-500/10',     text: 'text-amber-300' },
  teal:    { ring: 'border-teal-600/40 hover:border-teal-400/70 hover:bg-teal-500/10',        text: 'text-teal-300' },
  orange:  { ring: 'border-orange-600/40 hover:border-orange-400/70 hover:bg-orange-500/10',  text: 'text-orange-300' },
  emerald: { ring: 'border-emerald-600/40 hover:border-emerald-400/70 hover:bg-emerald-500/10', text: 'text-emerald-300' },
  cyan:    { ring: 'border-cyan-600/40 hover:border-cyan-400/70 hover:bg-cyan-500/10',        text: 'text-cyan-300' },
  fuchsia: { ring: 'border-fuchsia-600/40 hover:border-fuchsia-400/70 hover:bg-fuchsia-500/10', text: 'text-fuchsia-300' },
  rose:    { ring: 'border-rose-600/40 hover:border-rose-400/70 hover:bg-rose-500/10',        text: 'text-rose-300' },
  indigo:  { ring: 'border-indigo-600/40 hover:border-indigo-400/70 hover:bg-indigo-500/10',  text: 'text-indigo-300' },
  lime:    { ring: 'border-lime-600/40 hover:border-lime-400/70 hover:bg-lime-500/10',        text: 'text-lime-300' },
  pink:    { ring: 'border-pink-600/40 hover:border-pink-400/70 hover:bg-pink-500/10',        text: 'text-pink-300' },
};

interface ModuleItem { icon: string; label: string; desc: string; color: keyof typeof COLOR; cb: Cb; }

function ModuleCard({ it }: { it: ModuleItem }) {
  const c = COLOR[it.color];
  return (
    <button
      onClick={it.cb}
      className={`group relative flex flex-col items-center text-center gap-2 rounded-2xl border bg-panel/50 px-3 py-6 transition-all duration-200 hover:-translate-y-1 hover:shadow-lg ${c.ring}`}
    >
      <span className="text-[34px] leading-none transition-transform duration-200 group-hover:scale-110">{it.icon}</span>
      <span className={`text-[15px] font-bold font-mono tracking-wide ${c.text}`}>{it.label}</span>
      <span className="text-[12px] text-dim/55 leading-snug px-1">{it.desc}</span>
    </button>
  );
}

/* 配置备份 / 迁移：把所有功能的预设·世界书·正文预设·正则·API·生图·向量库·角色模板一键导出成一个 JSON，
   可在别的设备/浏览器导入整套配置。只含配置、不含游戏进度（NPC/背包/剧情等），导入也不会覆盖当前存档进度。 */
/* 演化快照·防漂：保留回合数滑块（每回合把全部变量快照一次，演化后无据漂移自动退回基线）。*/
function SnapshotConfigBar() {
  const keep = useSnapshots((s) => s.keep);
  const setKeep = useSnapshots((s) => s.setKeep);
  const snapCount = useSnapshots((s) => s.snaps.length);
  return (
    <div className="mt-6 rounded-xl border border-edge/50 bg-black/20 p-4">
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <span className="text-sm font-semibold text-slate-200">🛡 演化快照 · 防漂</span>
        <span className="text-[11px] text-dim/60">每回合把全部变量快照一份；演化后"无剧情依据"的六维/技能/天赋/物品/势力被改写时自动退回基线，防"肉盾变脆皮/技能5回合改3次"。</span>
      </div>
      <div className="flex items-center gap-3 text-sm">
        <label className="text-dim/80 shrink-0">保留回合数</label>
        <input type="range" min={1} max={10} value={keep} onChange={(e) => setKeep(Number(e.target.value))} className="accent-god flex-1 max-w-xs" />
        <span className="font-mono text-god w-6 text-center">{keep}</span>
        <span className="text-[11px] text-dim/50 ml-auto shrink-0">当前已存 {snapCount} 份</span>
      </div>
    </div>
  );
}

/* 世界资料库 → 正文的注入方式（引擎 systems/worldDetailInject.ts；面板入口 右侧导航🗂世界资料库） */
function SegBtn({ active, onClick, label, hint }: { active: boolean; onClick: () => void; label: string; hint?: string }) {
  return (
    <button onClick={onClick} title={hint}
      className={`px-2.5 py-1 rounded-lg text-[12px] font-mono border transition-colors ${active ? 'bg-god/15 text-god border-god/40' : 'text-dim/60 border-edge hover:text-slate-200 hover:border-god/30'}`}>
      {label}
    </button>
  );
}

function WorldDetailInjectBar() {
  const cfg = useSettings((s) => s.worldDetailInject);
  const setCfg = useSettings((s) => s.setWorldDetailInject);
  const mode = cfg?.mode ?? 'layered';
  const budget = cfg?.budget ?? 'standard';
  const outlineFull = cfg?.outlineFull ?? true;
  const MODES: { v: WorldDetailInjectConfig['mode']; label: string; hint: string }[] = [
    { v: 'layered', label: '分层节选（推荐）', hint: '常驻核心+当前阶段剧情线+按近期正文选取的相关节；未来剧情/隐藏剧情对正文不可见（防抢进度/泄底）' },
    { v: 'full', label: '全量档案', hint: '整份档案(~1万字)每回合注入——最忠实但费 token，且全部剧情线摊开、有抢进度风险' },
    { v: 'off', label: '关闭', hint: '正文不再注入世界详情档案（世界卡生成不受影响）' },
  ];
  const BUDGETS: { v: WorldDetailInjectConfig['budget']; label: string; hint: string }[] = [
    { v: 'lean', label: '精简 ~3千字', hint: '各层预算 ×0.6：上下文紧张/便宜模型用' },
    { v: 'standard', label: '标准 ~4-5千字', hint: '默认预算：核心2800+剧情线1600+相关2200字' },
    { v: 'rich', label: '充裕 ~7千字', hint: '各层预算 ×1.6：大上下文模型可开' },
  ];
  return (
    <div className="mt-6 rounded-xl border border-edge/50 bg-black/20 p-4 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-semibold text-slate-200">🗂 世界详情注入</span>
        <span className="text-[11px] text-dim/60">入世后正文怎么读「世界资料库」档案。分层=只给正文当下需要的部分，未来剧情不摊开；档案本体在 右侧导航→世界资料库 里看/改。</span>
      </div>
      <div className="flex items-center gap-2 flex-wrap text-[12px]">
        <span className="text-dim/70 shrink-0 font-mono">注入模式</span>
        {MODES.map((m) => <SegBtn key={m.v} active={mode === m.v} onClick={() => setCfg({ mode: m.v })} label={m.label} hint={m.hint} />)}
      </div>
      {mode === 'layered' && (
        <div className="flex items-center gap-2 flex-wrap text-[12px]">
          <span className="text-dim/70 shrink-0 font-mono">体量档位</span>
          {BUDGETS.map((b) => <SegBtn key={b.v} active={budget === b.v} onClick={() => setCfg({ budget: b.v })} label={b.label} hint={b.hint} />)}
        </div>
      )}
      {mode !== 'off' && (
        <label className="flex items-center gap-2 text-[12px] text-dim/80 cursor-pointer select-none w-fit">
          <input type="checkbox" checked={outlineFull} onChange={(e) => setCfg({ outlineFull: e.target.checked })} className="accent-god" />
          细纲（规划层）拿完整档案
          <span className="text-dim/45">——规划者知全局（含后续阶段/隐藏剧情）、叙事者只知眼前；关掉则细纲也用分层节选</span>
        </label>
      )}
    </div>
  );
}

function ConfigBackupBar() {
  const [includeKeys, setIncludeKeys] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  function exportConfig() {
    if (includeKeys) {
      setIncludeKeys(false);
      if (!window.confirm('导出的 JSON 文件会以明文保存 API 密钥。拿到文件的人可以使用这些密钥并产生费用。确定要包含密钥吗？')) return;
    }
    downloadGlobalConfig(includeKeys);
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';   // 允许重复选同一文件
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? '');
      if (!window.confirm(
        '导入将覆盖当前所有功能的「预设 / 世界书 / 正文预设 / 正则 / API 设置」。\n' +
        '不会影响 NPC、背包、剧情、主角属性等游戏进度。\n\n' +
        '建议先点「导出」备份当前配置。确定继续导入？',
      )) return;
      const r = importGlobalConfig(raw);
      setErr(!r.ok);
      setMsg(r.message + (r.ok && r.skipped && r.skipped.length ? `（文件未含：${r.skipped.join('、')}）` : ''));
    };
    reader.onerror = () => { setErr(true); setMsg('读取文件失败'); };
    reader.readAsText(file);
  }

  return (
    <div className="mt-12">
      <div className="flex items-center gap-3 mb-3.5">
        <span className="text-[12px] font-mono uppercase tracking-[0.25em] text-dim/45">配置备份 · 迁移</span>
        <div className="h-px flex-1 bg-edge/50" />
      </div>
      <div className="rounded-2xl border border-edge bg-panel/50 p-5 space-y-4">
        <p className="text-[13px] text-dim/70 leading-relaxed">
          一键导出 / 导入<span className="text-god">全部功能的预设、世界书、正文预设、正则、API 设置、生图模板、向量库参数、角色创建模板</span>。
          <br />
          只打包<span className="text-dim/90">配置</span>，<span className="text-dim/90">不含</span>游戏进度（NPC 档案 / 背包 / 剧情 / 主角属性等）；导入也<span className="text-dim/90">不会覆盖</span>当前存档进度。换设备、换浏览器或分享整套配置时用。
        </p>

        <label className="flex items-center gap-2 text-[13px] text-dim/80 cursor-pointer select-none w-fit">
          <input type="checkbox" checked={includeKeys} onChange={(e) => setIncludeKeys(e.target.checked)} className="accent-god" />
          导出时包含 API 密钥
          <span className={includeKeys ? 'text-amber-400' : 'text-dim/45'}>{includeKeys ? '（密钥将以明文写入，请妥善保管文件）' : '（默认移除密钥，导入后需重新填写）'}</span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={exportConfig}
            className="px-4 py-2 rounded-lg border border-god/40 text-god text-sm font-mono hover:bg-god/10 transition-colors"
          >
            ⬇ 导出全局配置
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="px-4 py-2 rounded-lg border border-edge text-dim text-sm font-mono hover:border-god/40 hover:text-god transition-colors"
          >
            ⬆ 导入 (.json)
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" onChange={onPickFile} className="hidden" />
          {msg && <span className={`text-[12px] ${err ? 'text-rose-400' : 'text-emerald-400'}`}>{msg}</span>}
        </div>
      </div>
    </div>
  );
}

export default function VariableManager({
  onOpenTableManager,
  onOpenItemManager,
  onOpenPlayerManager,
  onOpenNpcManager,
  onOpenPetManager,
  onOpenEntryJudgeManager,
  onOpenFactionManager,
  onOpenTerritoryManager,
  onOpenTeamManager,
  onOpenCosmosManager,
  onOpenMemoryManager,
  onOpenMiscManager,
  onOpenQuestManager,
  onOpenMapManager,
  onOpenDiceManager,
  onOpenCombatManager,
  onOpenArenaManager,
  onOpenEnhanceManager,
  onOpenCasinoManager,
  onOpenAbyssManager,
  onOpenJoyManager,
  onOpenChannelManager,
  onOpenNovelVecManager,
  onOpenWorldCodexManager,
  onOpenSkillTreeManager,
  onOpenSubProfManager,
  onOpenCraftManager,
}: {
  onOpenTableManager?: () => void;
  onOpenItemManager?: () => void;
  onOpenPlayerManager?: () => void;
  onOpenNpcManager?: () => void;
  onOpenPetManager?: () => void;
  onOpenEntryJudgeManager?: () => void;
  onOpenFactionManager?: () => void;
  onOpenTerritoryManager?: () => void;
  onOpenTeamManager?: () => void;
  onOpenCosmosManager?: () => void;
  onOpenMemoryManager?: () => void;
  onOpenMiscManager?: () => void;
  onOpenQuestManager?: () => void;
  onOpenMapManager?: () => void;
  onOpenDiceManager?: () => void;
  onOpenCombatManager?: () => void;
  onOpenArenaManager?: () => void;
  onOpenEnhanceManager?: () => void;
  onOpenCasinoManager?: () => void;
  onOpenAbyssManager?: () => void;
  onOpenJoyManager?: () => void;
  onOpenCraftManager?: () => void;
  onOpenChannelManager?: () => void;
  onOpenNovelVecManager?: () => void;
  onOpenWorldCodexManager?: () => void;
  onOpenSkillTreeManager?: () => void;
  onOpenSubProfManager?: () => void;
}) {
  // 🔮 剧情工具页：零 App 布线——本地 state 打开，overlay 渲染在本组件子树内（与其它经 App 的 onOpenXxx 卡不同）
  const [oracleOpen, setOracleOpen] = useState(false);
  const GROUPS: { title: string; items: ModuleItem[] }[] = [
    {
      title: '演化系统',
      items: [
        { icon: '🗃', label: '表格数据库', desc: '游戏状态表 · 查看/编辑',      color: 'cyan',    cb: onOpenTableManager },
        { icon: '🧬', label: '主角演化',   desc: '六维 · 技能 · 天赋 · 身份',  color: 'sky',     cb: onOpenPlayerManager },
        { icon: '🧑‍🤝‍🧑', label: 'NPC 演化', desc: '角色档案 · 重点演化',        color: 'violet',  cb: onOpenNpcManager },
        { icon: '🐾', label: '宠物/召唤物演化', desc: '豢养/召唤 · 不自行成长',  color: 'teal',    cb: onOpenPetManager },
        { icon: '🚪', label: '登场判断',   desc: 'API · 世界书 · 提示词 · 联网',  color: 'violet',  cb: onOpenEntryJudgeManager },
        { icon: '⚔',  label: '物品管理',   desc: '背包 · 装备 · 定价',         color: 'amber',   cb: onOpenItemManager },
        { icon: '🧩', label: '杂项演化',   desc: '总结 · 大事 · 时间天气',      color: 'teal',    cb: onOpenMiscManager },
        { icon: '🎯', label: '任务演化',   desc: '主线路线图 · 推进结算 · 独立API', color: 'amber',  cb: onOpenQuestManager },
        { icon: '🧭', label: '地图演化',   desc: '节点图 · 迷雾足迹 · 独立API',   color: 'cyan',    cb: onOpenMapManager },
        { icon: '🏛', label: '势力演化',   desc: '组织 · 帮派 · 阵营',         color: 'orange',  cb: onOpenFactionManager },
        { icon: '🏯', label: '领地演化',   desc: '主神空间个人基地',           color: 'emerald', cb: onOpenTerritoryManager },
        { icon: '🛡', label: '冒险团演化', desc: '主角自有团队',               color: 'cyan',    cb: onOpenTeamManager },
        { icon: '🌌', label: '万族演化',   desc: '宇宙背景层',                 color: 'fuchsia', cb: onOpenCosmosManager },
      ],
    },
    {
      title: '记忆 · 资料',
      items: [
        { icon: '📜', label: '生平压缩',   desc: '角色记忆整理',               color: 'rose',    cb: onOpenMemoryManager },
        { icon: '📚', label: '向量资料库', desc: '原著 + 世界书语义检索',       color: 'fuchsia', cb: onOpenNovelVecManager },
        { icon: '📖', label: '世界百科',   desc: '同人世界原著情报 · 先知',      color: 'indigo',  cb: onOpenWorldCodexManager },
      ],
    },
    {
      title: '社交 · 玩法',
      items: [
        { icon: '📡', label: '公共频道',   desc: '契约者公共广场',             color: 'indigo',  cb: onOpenChannelManager },
        { icon: '🎲', label: 'ROLL 点设置', desc: '骰子判定系统',              color: 'lime',    cb: onOpenDiceManager },
        { icon: '⚔️', label: '战斗系统',   desc: '回合制战斗 · 结算 · 预设',    color: 'rose',    cb: onOpenCombatManager },
        { icon: '🏟', label: '竞技场',     desc: '阶位榜单 · 挑战 · 奖励',      color: 'amber',   cb: onOpenArenaManager },
        { icon: '⚒', label: '装备强化',   desc: '强化等级 · 看板娘 · 保底',    color: 'amber',   cb: onOpenEnhanceManager },
        { icon: '🎰', label: '赌场',       desc: '玩法 · API · 限红抽水 · 荷官',  color: 'amber',   cb: onOpenCasinoManager },
        { icon: '🕳', label: '深渊地牢',   desc: 'API · 门票 · 进度 · 重置',     color: 'violet',  cb: onOpenAbyssManager },
        { icon: '🌳', label: '技能树',     desc: '职业树 · 节点编辑 · 模板',    color: 'emerald', cb: onOpenSkillTreeManager },
        { icon: '🛠', label: '副职业设置', desc: '配方星图 · AI 生成 · 独立API',  color: 'teal',    cb: onOpenSubProfManager },
        { icon: '🧰', label: '合成工坊',   desc: '门类 · 投料 · 倾向 · 合成图鉴',  color: 'teal',    cb: onOpenCraftManager },
        { icon: '💗', label: '欢愉宫',     desc: '看板娘 · 情欲值 · 四阶段',    color: 'pink',    cb: onOpenJoyManager },
      ],
    },
    {
      title: '剧情工坊',
      items: [
        { icon: '🔮', label: '剧情工具', desc: '故事弧线 · 状态诊断 · 正文校正 · 参谋', color: 'violet', cb: () => setOracleOpen(true) },
      ],
    },
  ];

  return (
    <div className="min-h-[72dvh] flex flex-col items-center justify-center py-8">
      <div className="w-full max-w-5xl">
        {/* 标题 */}
        <div className="text-center mb-9">
          <h2 className="text-xl font-bold text-slate-100 tracking-wide">演化系统 · 功能中心</h2>
          <p className="text-sm text-dim/70 mt-1.5">各模块独立运行，分别配置预设 / API / 调度。点击进入。</p>
        </div>

        {/* 🩺 运行概览（借鉴 ACU 仪表盘）：接口/填表/状态指令/一致性 健康行 + 失败归因 */}
        <HealthOverview />

        {/* 分组网格 */}
        <div className="space-y-8">
          {GROUPS.map((g) => {
            const items = g.items.filter((i) => i.cb);
            if (items.length === 0) return null;
            return (
              <div key={g.title}>
                <div className="flex items-center gap-3 mb-3.5">
                  <span className="text-[12px] font-mono uppercase tracking-[0.25em] text-dim/45">{g.title}</span>
                  <div className="h-px flex-1 bg-edge/50" />
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
                  {items.map((it) => <ModuleCard key={it.label} it={it} />)}
                </div>
              </div>
            );
          })}
        </div>

        <VariableBridge />
        <SnapshotConfigBar />
        <WorldDetailInjectBar />
        <details className="mt-6 rounded-xl border border-edge/50 bg-black/20 p-4">
          <summary className="cursor-pointer select-none text-sm font-semibold text-slate-200 flex items-center gap-2">
            🔒 字段锁定 / Pin
            <span className="text-[11px] text-dim/60 font-normal">把调好的数值钉死，演化时 AI 改不动（点开设置）</span>
          </summary>
          <div className="mt-3"><LockManager /></div>
        </details>
        <ConfigBackupBar />
        {oracleOpen && <OracleToolsPanel onClose={() => setOracleOpen(false)} />}
      </div>
    </div>
  );
}
