import { useEffect, useId, useRef, useState } from 'react';
import { buildGlobalConfig, downloadGlobalConfig, importGlobalConfig } from '../systems/configExport';
import { jsonFileTypes } from '../platform/downloadFile';
import { useSnapshots } from '../store/snapshotStore';
import { useSettings, type WorldDetailInjectConfig } from '../store/settingsStore';
import { managerKeywords, managerPages, type ManagerPage } from './SettingsManagerPage';
import { navigationGlyphs as icons } from './navigationGlyphs';
import GameGlyph from './GameGlyph';
import VariableBridge from './VariableBridge';
import LockManager from './LockManager';
import OracleToolsPanel from './OracleToolsPanel';
import HealthOverview from './HealthOverview';
import './VariableManager.css';

type Page = Exclude<ManagerPage, 'image-gen'>;

// 标题与加载器统一由 SettingsManagerPage 提供，目录只保存分组、图标和检索词。
const modules = {
  'player-manager': [icons.npc, '六维、技能、天赋与身份'],
  'npc-manager': [icons.friends, '登退场、人物档案与重点演化'],
  'pet-manager': [icons.petRoster, '宠物与召唤物的成长规则'],
  'item-manager': [icons.backpack, '背包、装备与更新规则'],
  'misc-manager': [icons.playtime, '任务、时间、天气与世界大事'],
  'faction-manager': [icons.faction, '组织、帮派与阵营'],
  'territory-manager': [icons.territory, '主神空间的个人基地'],
  'team-manager': [icons.team, '冒险团成员与团队发展'],
  'cosmos-manager': [icons.cosmos, '宇宙背景与族群变化'],
  'memory-manager': [icons.summary, '整理角色生平与长期记忆'],
  'novelvec-manager': [icons.worldLib, '检索原著与世界书'],
  'codex-manager': [icons.worldCodex, '同人世界的原著情报'],
  'channel-manager': [icons.channel, '契约者公共广场'],
  'dice-manager': ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 7h.5M12 12h.5M16.5 17h.5M7 17h.5M16.5 7h.5', '掷骰与判定规则'],
  'combat-manager': [icons.combatSetup, '回合制战斗与结算预设'],
  'arena-manager': [icons.arena, '阶位榜单、挑战与奖励'],
  'chest-manager': [icons.chest, '开箱接口与领取规则'],
  'enhance-manager': [icons.equip, '强化等级、保底与看板娘'],
  'skill-upgrade-manager': ['M5 12l7-7 7 7M5 19l7-7 7 7', '升级费用、支付与融合'],
  'skilltree-manager': [icons.skillTree, '职业树、节点与模板'],
  'subprof-manager': [icons.subProf, '配方星图与 AI 生成'],
  'craft-manager': [icons.craft, '投料、合成倾向与图鉴'],
  'joy-manager': ['M12 21 4 13C-2 7 6 0 12 6c6-6 14 1 8 7Z', '看板娘、情欲值与阶段'],
} satisfies Record<Page, [string | undefined, string]>;

const groups: { title: string; pages: Page[]; shared?: boolean }[] = [
  { title: '演化系统', pages: [
    'player-manager', 'npc-manager', 'pet-manager', 'item-manager',
    'misc-manager', 'faction-manager', 'territory-manager', 'team-manager', 'cosmos-manager',
  ] },
  { title: '记忆与资料', pages: ['memory-manager', 'novelvec-manager', 'codex-manager'] },
  { title: '社交与玩法', pages: [
    'channel-manager', 'dice-manager', 'combat-manager', 'joy-manager',
  ] },
  { title: '技能与副职业', shared: true, pages: ['skilltree-manager', 'subprof-manager'] },
  { title: '强化、合成与挑战', shared: true, pages: ['enhance-manager', 'craft-manager', 'skill-upgrade-manager', 'chest-manager', 'arena-manager'] },
];

function LineIcon({ d }: { d?: string }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>;
}

function SnapshotConfigBar() {
  const keep = useSnapshots(s => s.keep);
  const setKeep = useSnapshots(s => s.setKeep);
  const snapCount = useSnapshots(s => s.snaps.length);
  return (
    <>
      <p>每回合自动保存变量快照。演化意外改动六维、技能、物品等数据时，系统会用快照恢复。</p>
      <label className="vm-retention">
        保留回合数
        <input type="range" min={1} max={10} value={keep} onChange={e => setKeep(Number(e.target.value))} aria-label="保留回合数" />
        <strong>{keep}</strong>
        <span>已保存 {snapCount} 份</span>
      </label>
    </>
  );
}

function WorldDetailInjectBar() {
  const cfg = useSettings(s => s.worldDetailInject);
  const setCfg = useSettings(s => s.setWorldDetailInject);
  const mode = cfg?.mode ?? 'layered';
  const budget = cfg?.budget ?? 'standard';
  const modes: { v: WorldDetailInjectConfig['mode']; label: string; hint: string }[] = [
    { v: 'layered', label: '分层节选', hint: '推荐。按当前剧情选取世界资料，隐藏后续发展。' },
    { v: 'full', label: '全量档案', hint: '每回合加入约 1 万字的完整档案，可能提前透露后续剧情。' },
    { v: 'off', label: '关闭', hint: '正文不再使用世界详情档案，世界卡生成仍可使用。' },
  ];
  const budgets: { v: WorldDetailInjectConfig['budget']; label: string }[] = [
    { v: 'lean', label: '精简 · 约 3 千字' },
    { v: 'standard', label: '标准 · 约 4–5 千字' },
    { v: 'rich', label: '充裕 · 约 7 千字' },
  ];
  return (
    <>
      <fieldset className="vm-choices">
        <legend>注入模式</legend>
        {modes.map(m => <button type="button" key={m.v} aria-pressed={mode === m.v}
          onClick={() => setCfg({ mode: m.v })}>{m.label}</button>)}
      </fieldset>
      <p>{modes.find(m => m.v === mode)?.hint} 在「世界资料库」中可查看和编辑档案。</p>
      {mode === 'layered' && (
        <fieldset className="vm-choices">
          <legend>档案字数</legend>
          {budgets.map(b => <button type="button" key={b.v} aria-pressed={budget === b.v}
            onClick={() => setCfg({ budget: b.v })}>{b.label}</button>)}
        </fieldset>
      )}
    </>
  );
}

function ConfigBackupBar() {
  const [includeKeys, setIncludeKeys] = useState(false);
  const [busy, setBusy] = useState(false);
  const [manualJson, setManualJson] = useState('');
  const [confirmKeys, setConfirmKeys] = useState(false);
  const [downloadInstead, setDownloadInstead] = useState<(() => void) | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const manual = useRef<HTMLTextAreaElement>(null);

  // 面板位于设置页最下方，新增的回执在手机上容易落到屏幕外。
  useEffect(() => {
    if (manualJson) {
      manual.current?.focus();
      manual.current?.select();
    }
    if (msg) status.current?.scrollIntoView({ block: 'nearest' });
  }, [msg, manualJson, downloadInstead]);

  async function exportConfig() {
    setManualJson('');
    setErr(false);
    if (includeKeys && !confirmKeys) {
      setConfirmKeys(true);
      setMsg('文件将以明文保存 API 密钥。拿到文件的人可以使用这些密钥并产生费用。确定要包含密钥吗？');
      return;
    }
    setConfirmKeys(false);
    setIncludeKeys(false);
    setBusy(true);
    setMsg('正在导出全局配置…');
    try {
      const { kind, name } = await downloadGlobalConfig(includeKeys, fallback => setDownloadInstead(() => fallback));
      if (kind === 'saved') setMsg(`已保存至 ${name}`);
      else if (kind === 'shared') setMsg(`已交给系统分享。请在接收应用中查看 ${name}`);
      else setMsg(`已发起下载，请在“下载”文件夹中查找 ${name}。找不到文件时可复制无密钥 JSON。`);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        setMsg('已取消导出。');
      } else {
        setErr(true);
        setMsg('配置导出失败。' + (e instanceof Error ? e.message : '请检查存储空间和文件权限。'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function copyConfig() {
    setManualJson('');
    let json: string;
    try {
      json = JSON.stringify(buildGlobalConfig(false), null, 2);
    } catch {
      setErr(true);
      setMsg('无法生成配置，请检查预设数据。');
      return;
    }
    try {
      await navigator.clipboard.writeText(json);
      setErr(false);
      setMsg('已复制不含 API 密钥的配置。请粘贴到文本文件并保存为 .json。');
    } catch {
      setErr(false);
      setManualJson(json);
      setMsg('剪贴板不可用，请手动复制下方内容，粘贴到文本文件并保存为 .json。');
    }
  }

  function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';   // 允许重复选同一文件
    if (!file) return;
    setManualJson('');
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
    <>
      <p>导出或导入预设、世界书、正则、接口、图片模板、向量库参数与角色创建模板。配置备份不包含游戏进度。</p>
      <label className="vm-check">
        <input type="checkbox" disabled={busy || confirmKeys} checked={includeKeys} onChange={e => setIncludeKeys(e.target.checked)} />
        <span>导出时包含 API 密钥
          <small className={includeKeys ? 'vm-warning' : ''}>
            {includeKeys ? '密钥将以明文保存，请妥善保管文件。' : '默认移除密钥，导入后需重新填写。'}
          </small>
        </span>
      </label>
      <div className="vm-actions">
        <button type="button" disabled={busy || confirmKeys} onClick={exportConfig}>
          <LineIcon d="M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5" />{busy ? '正在导出…' : '导出全局配置'}
        </button>
        <button type="button" disabled={busy || confirmKeys} onClick={() => fileRef.current?.click()}>
          <LineIcon d="M12 15V3M7 8l5-5 5 5M3 16v5h18v-5" />导入 JSON
        </button>
        <button type="button" disabled={confirmKeys} onClick={copyConfig}>复制无密钥 JSON</button>
        {downloadInstead && <button type="button" onClick={downloadInstead}>改用直接下载</button>}
        <input ref={fileRef} type="file" accept={jsonFileTypes} onChange={onPickFile} hidden />
      </div>
      {msg && <div ref={status} className="vm-backup-result">
        <p role="status" className={err || confirmKeys ? 'vm-warning' : 'text-god'}>{msg}</p>
        {confirmKeys && <div className="vm-actions">
          <button type="button" onClick={() => {
            setConfirmKeys(false);
            setIncludeKeys(false);
            setMsg('已取消导出。');
          }}>取消导出</button>
          <button type="button" className="vm-warning" onClick={exportConfig}>确认导出含密钥文件</button>
        </div>}
        {manualJson && <textarea ref={manual} aria-label="手动复制无密钥 JSON" rows={4} className="w-full" readOnly
          spellCheck={false} value={manualJson} onFocus={e => e.currentTarget.select()} />}
      </div>}
    </>
  );
}

const tools = [
  { title: '自定义变量', hint: '变量目录、引用与编辑', icon: icons.settings, body: VariableBridge },
  { title: '演化快照', hint: '保留回合与防漂移', icon: icons.team, body: SnapshotConfigBar },
  { title: '世界详情注入', hint: '世界资料库的模式与字数', icon: icons.worldCodex, body: WorldDetailInjectBar },
  { title: '字段锁定', hint: '固定角色、装备和技能数值', icon: icons.vault, body: LockManager },
  { title: '配置备份', hint: '导入、导出与设备迁移', icon: icons.save, body: ConfigBackupBar },
];
const toolsGroup = '变量与配置';

export default function VariableManager({ onOpen }: { onOpen(page: ManagerPage): void }) {
  const [oracleOpen, setOracleOpen] = useState(false);
  const [overview, setOverview] = useState(false);
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const overviewId = useId();
  const query = search.trim().toLowerCase();
  const matches = (title: string, content: string) => (!group || group === title) &&
    (!query || (title + ' ' + content).toLowerCase().includes(query));
  const filtered = groups.map(({ title, pages, shared }) => ({
    title, shared,
    pages: pages.filter(page => matches(title, [managerPages[page].title, modules[page][1], managerKeywords[page]].join(' '))),
  })).filter(section => section.pages.length);
  const visibleTools = tools.filter(item => matches(toolsGroup, item.title + ' ' + item.hint));
  const empty = !filtered.length && !visibleTools.length;

  return (
    <>
      <div className="vm-directory">
        <div className="vm-toolbar">
          <div className="vm-search">
            <GameGlyph name="search" />
            <input type="text" ref={input} aria-label="搜索变量管理模块" placeholder="搜索模块或关键词"
              value={search} onChange={e => setSearch(e.target.value)} />
            {search && <button type="button" aria-label="清空模块搜索" onClick={() => {
              setSearch('');
              input.current?.focus();
            }}><GameGlyph name="close" /></button>}
          </div>
          <select className="vm-filter" aria-label="筛选模块分组" value={group} onChange={e => setGroup(e.target.value)}>
            <option value="">全部分组</option>
            {groups.map(section => <option value={section.title} key={section.title}>{section.title}</option>)}
            <option value={toolsGroup}>{toolsGroup}</option>
          </select>
          <button type="button" onClick={() => setOverview(!overview)} aria-expanded={overview} aria-controls={overviewId}>
            <LineIcon d="M2 12h5l3-8 4 16 3-8h5" />运行概览<GameGlyph name="down" size={15} />
          </button>
          <button type="button" onClick={() => setOracleOpen(true)} title="状态诊断与参谋">
            <GameGlyph name="compass" />剧情工具
          </button>
        </div>
        <div hidden={!overview} id={overviewId} className="vm-overview">{overview && <HealthOverview />}</div>
        {empty && <div className="vm-empty" role="status">
          未找到匹配的模块
          <button type="button" onClick={() => { setGroup(''); setSearch(''); input.current?.focus(); }}>显示全部</button>
        </div>}

        {filtered.map(({ title, pages, shared }) => (
          <section key={title} aria-label={title} className="vm-group">
            <h3>{title}<span>{shared ? '组内共用 API' : pages.length}</span></h3>
            <div className={shared && pages.length === 2 ? 'vm-grid vm-pair' : 'vm-grid'}>
              {pages.map(page => {
                const [icon, desc] = modules[page];
                return (
                  <button type="button" className="vm-entry" key={page} onClick={() => onOpen(page)} title={desc}>
                    <LineIcon d={icon} />
                    <span className="vm-label"><span>{managerPages[page].title}</span><small>{desc}</small></span>
                    <GameGlyph name="down" size={15} />
                  </button>
                );
              })}
            </div>
          </section>
        ))}

        {/* 筛选只隐藏控制项，保留变量编辑器中尚未提交的输入。 */}
        <section hidden={!visibleTools.length} aria-label={toolsGroup} className="vm-group">
          <h3>{toolsGroup}<span>{visibleTools.length}</span></h3>
          <div className="vm-tools">
            {tools.map(item => (
              <details key={item.title} hidden={!visibleTools.includes(item)}>
                <summary>
                  <LineIcon d={item.icon} />
                  <span>{item.title}</span>
                  <small>{item.hint}</small>
                  <GameGlyph name="down" size={16} />
                </summary>
                <div className="vm-options"><item.body /></div>
              </details>
            ))}
          </div>
        </section>
      </div>
      {oracleOpen && <OracleToolsPanel onClose={() => setOracleOpen(false)} />}
    </>
  );
}
