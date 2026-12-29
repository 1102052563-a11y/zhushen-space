import { useEffect, useRef, useState } from 'react';
import { useEnhance, hydrateEnhancePortraits } from '../store/enhanceStore';
import { shrinkDataUrl } from '../systems/imageGen';
import {
  MAX_ENHANCE, DEFAULT_BOSSES, PITY_THRESHOLD, type BossDef,
  enhancementOdds, enhanceCost, protectCost, amuletCost,
} from '../systems/enhanceEngine';
import SharedFeatureApi from './SharedFeatureApi';
import { coinText, ForgeHead, ForgeNumber, ForgeSwitch } from './ForgeSettings';

const percent = (rate: number) => Math.round(rate * 1000) / 10;

function BossCard({ boss }: { boss: BossDef }) {
  const { upsertBoss, removeBoss, setBossPortrait } = useEnhance.getState();
  const bossCount = useEnhance(s => s.settings.bosses.length);
  const [editing, setEditing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const patch = (p: Partial<BossDef>) => upsertBoss({ ...boss, ...p });

  function onFile(file?: File) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const raw = String(reader.result);
      const shrunk = await shrinkDataUrl(raw, 768, 0.85).catch(() => raw);
      if (useEnhance.getState().settings.bosses.some(b => b.id === boss.id)) setBossPortrait(boss.id, shrunk);
    };
    reader.readAsDataURL(file);
  }

  return <div className="fs-rule">
    <div className="fs-profile">
      <div className="fs-portrait">
        <input ref={fileRef} type="file" accept="image/*" hidden
          onChange={event => { onFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
        <button type="button" onClick={() => fileRef.current?.click()}>
          {boss.portrait ? <img src={boss.portrait} alt={boss.name} /> : <strong>{boss.name?.trim().slice(0, 1) || '工'}</strong>}
          <span>{boss.portrait ? '更换立绘' : '上传立绘'}</span>
        </button>
        {boss.portrait && <button className="fs-btn fs-danger" type="button" onClick={() => setBossPortrait(boss.id, undefined)}>清除立绘</button>}
      </div>
      <div className="fs-stack">
        <div className="fs-names">
          <label className="fs-field">强化师姓名<input value={boss.name} onChange={e => patch({ name: e.target.value })} /></label>
          <label className="fs-field">性别<select value={boss.gender} onChange={e => patch({ gender: e.target.value as BossDef['gender'] })}>
            <option value="女">女</option><option value="男">男</option><option value="">其他</option>
          </select></label>
        </div>
        <label className="fs-field">性格描述<textarea value={boss.persona} rows={3} onChange={e => patch({ persona: e.target.value })}/></label>
      </div>
    </div>
    <div className="fs-line">
      <button type="button" className="fs-btn fs-accent" onClick={() => setEditing(true)}>编辑对话预设</button>
      {bossCount > 1 && <button type="button" className="fs-btn fs-danger" onClick={() => {
        if (window.confirm(`删除强化师「${boss.name}」及已上传的立绘？`)) removeBoss(boss.id);
      }}>删除强化师</button>}
    </div>
    <div className="fs-fields fs-four">
      <ForgeNumber label="花费倍率" unit="×" value={boss.costMul} step={0.05} min={0} onChange={costMul => patch({ costMul })} />
      <ForgeNumber label="成功率加成" unit="%" value={percent(boss.rateAdd)} min={-100} max={100} step={0.1} onChange={v => patch({ rateAdd: v / 100 })}/>
      <ForgeNumber label="显示偏差" unit="%" value={percent(boss.displayLie)} min={-100} max={100} step={0.1} onChange={v => patch({ displayLie: v / 100 })}/>
      <ForgeNumber label="暴击跳级率" unit="%" value={percent(boss.critJump)} min={0} max={100} step={0.1} onChange={v => patch({ critJump: v / 100 })}/>
    </div>
    <p>成功率加成直接影响判定。显示偏差仅改变报价时显示的成功率。暴击会在成功后额外提升 1 级。</p>
    <details>
      <summary>分阶段立绘</summary>
      <label className="fs-field">立绘文件夹名<input value={boss.portraitFolder ?? ''}
        onChange={e => patch({ portraitFolder: e.target.value.trim() || undefined })} placeholder="留空使用上传的立绘" /></label>
      <p>本地构建时，将图片放入「图片 / 文件夹名 / 阶段1」至「阶段4」。强化等级每达到 +4、+7、+10，切换到下一阶段。</p>
    </details>
    {editing && <BanterPresetModal boss={boss} onClose={() => setEditing(false)} />}
  </div>;
}

function BanterPresetModal({ boss, onClose }: { boss: BossDef; onClose: () => void }) {
  const upsertBoss = useEnhance((s) => s.upsertBoss);
  const [text, setText] = useState(boss.banterPreset ?? '');
  const dflt = DEFAULT_BOSSES.find((d) => d.id === boss.id)?.banterPreset ?? '';
  const save = () => { upsertBoss({ ...boss, banterPreset: text.trim() || undefined }); onClose(); };
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[80] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
         onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="EnhanceManager" className="w-full max-w-2xl rounded-2xl border border-edge bg-void shadow-[0_0_50px_rgba(0,0,0,0.85)] flex flex-col max-h-[88dvh]">
        <header data-sheet-head="" className="shrink-0 flex items-center gap-2 px-4 py-3 border-b border-edge bg-panel">
          <span className="text-base">✎</span>
          <div className="flex-1 min-w-0">
            <div data-sheet-title="" className="text-sm font-bold text-slate-100 truncate">{boss.name} · 对话预设</div>
            <div className="text-[11px] font-mono text-dim">点击立绘时，强化师会按此风格回应</div>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg">✕</button>
        </header>
        <div className="p-4 flex-1 overflow-y-auto space-y-2">
          <p className="text-[12px] text-dim/60 leading-relaxed">
            可按强化阶段分别设置语气。第 1 至 4 阶段依次对应 +0 至 +3、+4 至 +6、+7 至 +9、+10 及以上。
            留空则沿用性格描述和默认语气。当前装备、花费和成败记录会自动提供。
          </p>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={14}
            placeholder={'例：\n你是XX本人——（性格/口吻）。随强化进度：\n· 阶段1：…\n· 阶段2：…\n· 阶段3：…\n· 阶段4：…'}
            className="w-full bg-void border border-edge rounded-lg px-3 py-2 text-[13px] text-slate-200 leading-relaxed resize-y focus:outline-none focus:border-god/40 font-mono" />
        </div>
        <footer className="shrink-0 flex items-center gap-2 px-4 py-3 border-t border-edge bg-panel">
          {dflt && <button onClick={() => setText(dflt)} className="text-[12px] font-mono py-1.5 px-3 rounded-lg border border-edge text-dim hover:text-slate-100">恢复默认</button>}
          <div className="flex-1" />
          <button onClick={onClose} className="text-[12px] font-mono py-1.5 px-3 rounded-lg border border-edge text-dim hover:text-slate-100">取消</button>
          <button onClick={save} className="text-[13px] font-mono py-1.5 px-4 rounded-lg border border-god/50 text-god bg-god/10 hover:bg-god/20">保存</button>
        </footer>
      </div>
    </div>
  );
}

function OddsPreview({ boss }: { boss: BossDef }) {
  const [level, setLevel] = useState(7);
  const [amulet, setAmulet] = useState(false);
  const [protect, setProtect] = useState(false);
  const tables = useEnhance(s => s.settings.tables);
  const pity = useEnhance(s => s.pity);
  const odds = enhancementOdds(level, boss, { pity, useAmulet: amulet, useProtect: protect }, tables);
  const price = enhanceCost(level, boss, '蓝', '30', tables)
    + (odds.useAmulet ? amuletCost(level, tables) : 0) + (odds.useProtect ? protectCost(level, tables) : 0);
  const failure = { fail: '保留等级', destroy: '装备分解', reset: '强化归零', downgrade: '降低一级' }[odds.failure];
  return <section className="fs-body">
    <div className="fs-line"><h3>强化试算</h3><span>蓝色装备 · 评分 30</span></div>
    <p>使用上方所选强化师和当前保底计数。试算不扣费，也不会改变装备或保底进度。</p>
    <div className="fs-line">
      <label className="fs-field">当前等级
        <select value={level} onChange={e => setLevel(Number(e.target.value))}>
          {Array.from({ length: MAX_ENHANCE }, (_, n) => <option key={n} value={n}>+{n} → +{n + 1}</option>)}
        </select>
      </label>
      <div className="fs-actions">
        <button className="fs-btn" type="button" disabled={!odds.amuletGain}
          aria-pressed={odds.useAmulet} onClick={() => setAmulet(!amulet)}>强化符</button>
        <button className="fs-btn" type="button" disabled={!odds.canProtect}
          aria-pressed={odds.useProtect} onClick={() => setProtect(!protect)}>保护石</button>
      </div>
    </div>
    <div className="fs-stats">
      <div><span>显示成功率</span><strong>{percent(odds.quotedRate)}%</strong></div>
      <div><span>实际成功率</span><strong>{percent(odds.rate)}%</strong></div>
      <div><span>总价 · 乐园币</span><strong>{coinText(price)}</strong></div>
    </div>
    <p>{odds.guaranteed ? '已触发保底，本次必成。' : odds.rate === 1 ? '本次必成。' : '失败后果为' + failure + '。'}
      {!odds.guaranteed && '只有实际生效的强化符和保护石才计费。'}</p>
  </section>;
}

function EnhancementTables() {
  const tables = useEnhance(s => s.settings.tables);
  const { resetTables, setTables } = useEnhance.getState();
  return <section className="fs-body">
    <div className="fs-line">
      <h3>费用与概率</h3>
      <button className="fs-btn" type="button" onClick={() => {
        if (window.confirm('恢复默认费用、失败规则和各级成功率？')) resetTables();
      }}>恢复默认率表</button>
    </div>
    <p>按强化前的等级判断失败后果。分解优先于归零，归零优先于降级。设为 +{MAX_ENHANCE} 即停用该后果。</p>
    <div className="fs-fields fs-three">
      <ForgeNumber label="降级起点" value={tables.downgradeFloor} min={1} max={MAX_ENHANCE} onChange={downgradeFloor => setTables({ downgradeFloor })} />
      <ForgeNumber label="归零起点" value={tables.resetFloor} min={1} max={MAX_ENHANCE} onChange={resetFloor => setTables({ resetFloor })} />
      <ForgeNumber label="分解起点" value={tables.destroyFloor} min={1} max={MAX_ENHANCE} onChange={destroyFloor => setTables({ destroyFloor })} />
    </div>
    <details>
      <summary>各等级基础成功率</summary>
      <p>强化师和强化符的加成会在此基础上叠加。</p>
      <div className="fs-fields fs-four">
        {tables.base.map((r, i) =>
          <ForgeNumber key={i} label={`+${i} → +${i + 1}`} value={percent(r)} min={0} max={100} step={0.1} unit="%"
            onChange={v => {
              const base = tables.base.slice();
              base[i] = v / 100;
              setTables({ base });
            }} />)}
      </div>
    </details>
    <details>
      <summary>费用与辅助道具</summary>
      <p>基数决定初始价格，指数决定费用随等级增长的速度。强化费另受强化师、装备品级和评分影响。</p>
      <div className="fs-fields fs-pair">
        <ForgeNumber label="强化费基数" value={tables.costBase} step={50} min={0} onChange={costBase => setTables({ costBase })} />
        <ForgeNumber label="强化费指数" value={tables.costPow} step={0.05} min={1} onChange={costPow => setTables({ costPow })} />
        <ForgeNumber label="保护石基数" value={tables.protectBase} step={100} min={0} onChange={protectBase => setTables({ protectBase })} />
        <ForgeNumber label="保护石指数" value={tables.protectPow} step={0.05} min={1} onChange={protectPow => setTables({ protectPow })} />
        <ForgeNumber label="强化符基数" value={tables.amuletBase} step={100} min={0} onChange={amuletBase => setTables({ amuletBase })} />
        <ForgeNumber label="强化符指数" value={tables.amuletPow} step={0.05} min={1} onChange={amuletPow => setTables({ amuletPow })} />
        <ForgeNumber label="强化符成功率加成" value={percent(tables.amuletRateAdd)} unit="%" min={0} max={100} step={0.1}
          onChange={v => setTables({ amuletRateAdd: v / 100 })} />
      </div>
    </details>
  </section>;
}

export default function EnhanceManager() {
  const settings = useEnhance(s => s.settings);
  const { setSettings, upsertBoss, resetBosses, setPity } = useEnhance.getState();
  const pity = useEnhance(s => s.pity);
  const [editId, setEditId] = useState(settings.selectedBossId);
  const boss = settings.bosses.find(b => b.id === editId) ?? settings.bosses[0];
  useEffect(() => { void hydrateEnhancePortraits(); }, []);

  function addBoss() {
    const id = 'boss_' + Date.now();
    upsertBoss({ id, name: '新强化师', gender: '', persona: '', costMul: 1, rateAdd: 0, displayLie: 0, critJump: 0 });
    setEditId(id);
  }

  return <div className="forge-settings">
    <ForgeHead id="enhance" title="装备强化" action={
      <ForgeSwitch label="启用装备强化" checked={settings.enabled} onChange={() => setSettings({ enabled: !settings.enabled })} />
    }>乐园内可用，最高强化至 +{MAX_ENHANCE}。关闭后仍可查看装备。</ForgeHead>
    <SharedFeatureApi group="forge" />
    <section className="fs-body">
      <div className="fs-line">
        <h3>强化保底 <small>{pity} / {PITY_THRESHOLD}</small></h3>
        <button type="button" className="fs-btn" disabled={!pity} onClick={() => setPity(0)}>清零</button>
      </div>
      <div className="fs-meter" aria-hidden="true">
        {Array.from({ length: PITY_THRESHOLD }, (_, i) => <i key={i} data-on={i < pity}/>)}
      </div>
      <div className="fs-line">
        <p>每次强化失败并分解装备后增加 1 点。累计 {PITY_THRESHOLD} 点后，下次强化必成并清零。所有存档共用。</p>
        <ForgeNumber label="校准计数" value={pity} min={0} max={PITY_THRESHOLD} onChange={setPity} />
      </div>
    </section>
    <section className="fs-body">
      <div className="fs-line">
        <h3>强化师 <small>{settings.bosses.length} 位</small></h3>
        <div className="fs-actions">
          <button className="fs-btn fs-accent" type="button" onClick={addBoss}>新增强化师</button>
          <button className="fs-btn" type="button" onClick={() => {
            if (window.confirm('恢复默认强化师将移除自建强化师，并重置已有强化师的设置。继续吗？')) {
              resetBosses(); setEditId(DEFAULT_BOSSES[0].id);
            }
          }}>恢复默认</button>
        </div>
      </div>
      <label className="fs-field">选择要编辑和试算的强化师
        <select value={boss?.id || ''} onChange={e => setEditId(e.target.value)}>
          {settings.bosses.map(b => <option key={b.id} value={b.id}>{b.name || '未命名'}{settings.selectedBossId === b.id ? ' · 使用中' : ''}</option>)}
        </select>
      </label>
      {boss && <BossCard key={boss.id} boss={boss} />}
    </section>
    {boss && <OddsPreview boss={boss} />}
    <EnhancementTables />
  </div>;
}
