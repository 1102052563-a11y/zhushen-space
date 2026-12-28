import { parseWorldBook, useSettings, type WorldbookConflict } from '../store/settingsStore';
import { useItems, extractItemPresetFromJson } from '../store/itemStore';
import { usePlayer, extractPlayerPresetFromJson } from '../store/playerStore';
import { useNpcEvo, extractNpcPresetFromJson } from '../store/npcEvoStore';
import { usePetEvo } from '../store/petEvoStore';
import { useFactionEvo, extractFactionPresetFromJson } from '../store/factionEvoStore';
import { createPresetLoader, installWorldBook } from './presetStartup';
import { playerRuleContent } from './playerPresetRules';

export const { ensureBuiltins, markWbRestored } = createPresetLoader(loadBuiltinDefaults);

type Grab = (file: string) => Promise<string | null>;

async function loadBuiltinDefaults() {
  const base = import.meta.env.BASE_URL || '/';
  // 仅在本次初始化中共享下载结果。
  const downloads = new Map<string, Promise<string | null>>();
  const grab: Grab = file => {
    const hit = downloads.get(file);
    if (hit) return hit;
    const pending = fetch(base + 'presets/' + file).then(r => r.ok ? r.text() : null).catch(() => null);
    downloads.set(file, pending);
    return pending;
  };
  const manifest = grab('manifest.json');
  await loadWorldBooks(grab);
  await loadPresets(grab);
  await loadEvolution(grab, manifest);
}

async function loadWorldBooks(grab: Grab) {
  // 一次性迁移：清掉早期误放进「世界选择」(worldBooks) 的正文世界书（它们属于正文 textWorldBooks，不该出现在选择世界里）
  try {
    if (!localStorage.getItem('zs-worldsel-cleaned-v1')) {
      const bad = ['轮回乐园世界书', 'ST模块化输出·铁律', 'ST模块化输出', '轮回乐园小说'];
      const wb0 = useSettings.getState().worldBooks ?? [];
      const wb1 = wb0.filter((b) => !b.builtin || !bad.includes(b.name));
      if (wb1.length !== wb0.length) useSettings.setState({ worldBooks: wb1 });
      localStorage.setItem('zs-worldsel-cleaned-v1', '1');
    }
  } catch { /* */ }
  // 先解析再替换，避免空文件、旧文件或异常数据清掉可用的世界书。
  const apply = (raw: string | null, name: string, key: string) => {
    if (!raw) return;
    try {
      const parsed = parseWorldBook(raw, name);
      useSettings.setState(state => {
        const worldBooks = installWorldBook(state.worldBooks, key, parsed);
        return worldBooks === state.worldBooks ? state : { worldBooks };
      });
    } catch (error) { console.warn('[内置预设] 世界选择书无法读取', name, error); }
  };
  const [world, leisure] = await Promise.all([grab('worldgen.json'), grab('leisure.json')]);
  apply(world, '世界选择', 'wb-worldsel');
  apply(leisure, '休闲世界', 'wb-leisure');

  // 正文世界书沿用逐条三方合并，保留玩家的修改和删除。
  const wbConflicts: WorldbookConflict[] = [];
  const reconcile = (json: string | null, name: string, key: string) => { if (json) wbConflicts.push(...useSettings.getState().reconcileBuiltinTextWorldBook(json, name, key)); };
  const [twMod, twNovel, twPose, twBdsm, twPower, twMisc] = await Promise.all([
    grab('modular-output.json'), grab('novel.json'), grab('pose.json'), grab('bdsm.json'), grab('power-codex.json'), grab('misc-codex.json'),
  ]);
  reconcile(twMod,   'ST模块化输出·铁律', 'twb-modular');
  reconcile(twNovel, '轮回乐园小说',     'twb-novel');
  reconcile(twPose,  '性爱姿势·小鸟游六花', 'twb-pose');
  reconcile(twBdsm,  'BDSM·调教束缚·S15',   'twb-bdsm');
  // 阶位·生物强度战力图鉴：NPC 演化建档参照系；条目全为无关键词绿灯，正文默认不注入、不污染日常。
  reconcile(twPower, '阶位·生物强度战力图鉴', 'twb-power');
  // 杂项演化·任务与世界规范图鉴：杂项演化阶段专用参照系（runMiscEvolutionPhase 强制全量注入）；条目全为无关键词绿灯，正文默认不注入、不污染日常。
  reconcile(twMisc,  '杂项演化·任务与世界规范图鉴', 'twb-misc');
  useSettings.getState().setWorldbookConflicts(wbConflicts);   // 始终写（含空）→ 清掉上次残留冲突；有冲突则启动后弹窗裁决
  // （已移除世界书自动去重：玩家手动导入的世界书一律不强制删——哪怕与内置同名/重复也保留；要去重请玩家自己在设置里删。）
}

async function loadPresets(grab: Grab) {
  const has = (n: string) => useSettings.getState().textPresets.some((p) => p.name === n);
  const seeds: Array<[name: string, file: string]> = [
    ['轮回乐园·Claude', 'zhushen-claude.json'],
    ['轮回乐园·Gemini', 'zhushen-gemini.json'],
    ['轮回乐园·DeepSeek', 'zhushen-deepseek.json'],
    ['轮回乐园 Alu v4.1 破晓', 'zhushen-alu.json'],   // 2026-08-09 由 Alu v2.0 升级（同槽位覆盖）；名字须与该 JSON 的 name 字段一致（importTextPreset 以 data.name 生成 builtin:<名> 稳定 id）
    ['双人成行 V7.1—长风渡', 'shuangren-changfeng.json'],
  ];
  const missing = seeds.filter(([n]) => !has(n));
  const seedTexts = await Promise.all(missing.map(([, f]) => grab(f)));
  missing.forEach(([n], i) => { const t = seedTexts[i]; if (t && !has(n)) useSettings.getState().importTextPreset(t, n, true, false); });
  // 自动去重（仅清内置补种自身的重复，绝不碰玩家的预设）：玩家导入/编辑/激活固化过的(非 builtin)一律保留；
  //   只删「多余的同名 builtin」——同名 builtin 留一个、其余删；某 builtin 若已有同名的非 builtin(玩家版) 则该 builtin 多余、删（玩家版优先）。
  try {
    // 去重「按出现顺序保留第一个」：内置预设现用稳定 id(builtin:<名>)，StrictMode 双跑会产出同 id 副本，
    // 旧版收集「要删的 id」再 filter 会把同 id 的全部删掉（含该留的那个）→ textPresets 被清空；改成重建保留首个。
    const _list = useSettings.getState().textPresets;
    const _nonBuiltinNames = new Set(_list.filter((x) => !x.builtin).map((x) => x.name));
    const _seenBuiltin = new Set<string>();
    const _kept: typeof _list = [];
    for (const x of _list) {
      if (!x.builtin) { _kept.push(x); continue; }
      if (_nonBuiltinNames.has(x.name) || _seenBuiltin.has(x.name)) continue;   // 同名有玩家版/已留过内置 → 丢弃多余
      _seenBuiltin.add(x.name);
      _kept.push(x);
    }
    if (_kept.length !== _list.length) useSettings.setState({ textPresets: _kept });
  } catch { /* */ }
}

// 内置演化规则以资源文件为准。指纹与条目同时有效才跳过，保留各自的 API 路由配置。
async function loadEvolution(grab: Grab, manifestP: Promise<string | null>) {
  const HASH_KEY = 'drpg-builtin-hashes';
  let _manifest: Record<string, string> = {};
  let _hashes: Record<string, string> = {};
  try { const m = await manifestP; if (m) _manifest = JSON.parse(m) || {}; } catch { /* 没清单/清单坏了 → 一律全量，不缓存 */ }
  try { _hashes = JSON.parse(localStorage.getItem(HASH_KEY) || '{}') || {}; } catch { /* 同上 */ }
  // ⚠「指纹没变」只是一半条件，另一半必须是「store 里确实还有条目」：
  //   新游戏/清档会把预设清空而指纹键还在，只看指纹就会跳成空预设 → 演化阶段直接裸奔。
  const fresh = (f: string, hasEntries: boolean) => !!_manifest[f] && _manifest[f] === _hashes[f] && hasEntries;
  const stamp = (f: string) => {
    if (!_manifest[f]) return;
    _hashes[f] = _manifest[f];
    try { localStorage.setItem(HASH_KEY, JSON.stringify(_hashes)); } catch { /* 写不进去只是下次不省，无害 */ }
  };
  const evoFiles = ['player.json', 'item.json', 'npc.json', 'faction.json'];
  const evoHas = [
    (usePlayer.getState().settings.entries?.length ?? 0) > 0,
    (useItems.getState().settings.entries?.length ?? 0) > 0,
    // npc.json 一份喂两个 store，两边都还在才算数（少一个就重拉，免得宠物演化裸奔）
    (useNpcEvo.getState().settings.entries?.length ?? 0) > 0 && (usePetEvo.getState().settings.entries?.length ?? 0) > 0,
    (useFactionEvo.getState().settings.entries?.length ?? 0) > 0,
  ];
  const [tPlayer, tItem, tNpc, tFaction] = await Promise.all(
    evoFiles.map((f, i) => (fresh(f, evoHas[i]) ? Promise.resolve(null) : grab(f))),
  );
  // ⚠ stamp 只在真的 apply 成功后打：t 为 null 既可能是「跳过」也可能是「fetch 失败」，
  //   后者绝不能记指纹，否则一次断网就把旧指纹坐实、之后永远不再重拉。
  { const t = tPlayer; const p = t ? extractPlayerPresetFromJson(t) : null;
    if (p) {
      const store = usePlayer.getState();
      const { entries, presetName, presetVersion } = store.settings;
      if (!entries.length) store.setPresetEntries(p.entries, p.name, p.version);
      else if (presetName === p.name && presetVersion === 145 && p.version === 146) {
        const next = entries.map(e => {
          const content = playerRuleContent(e);
          return e.content === content ? e : { ...e, content };
        });
        store.setPresetEntries(next, p.name, p.version);
      }
      stamp('player.json');
    } }
  { const t = tItem; const p = t ? extractItemPresetFromJson(t) : null;
    if (p) {
      const store = useItems.getState();
      const { entries, presetName, presetVersion } = store.settings;
      // 145 → 146 只更新内置输出规则，保留用户的勾选、顺序、自定义条目及自导入的预设。
      if (entries.length && p.version === 146) {
        if (presetName === p.name && presetVersion === 145) {
          const next = p.entries.find(e => e.identifier === 'im-output');
          const previous = '仅在 <upstore> 与 </upstore> 间逐行写合法指令；参数使用严格 JSON，不输出分析文字。无新增变化输出 <upstore></upstore>。';
          const original = next?.content.replace(/^[\s\S]*?(?=以下两项只示范格式)/, previous);
          store.setPresetEntries(entries.map(e => next && e.identifier === next.identifier && e.content === original
            ? { ...e, content: next.content } : e), p.name, p.version);
        }
      } else store.setPresetEntries(p.entries, p.name, p.version);
      stamp('item.json');
    }
  }
  { const t = tNpc; const p = t ? extractNpcPresetFromJson(t) : null;
    if (p) {
      const evoEntries = p.entries;
      useNpcEvo.getState().setPresetEntries(evoEntries, p.name, p.version);
      // 宠物/召唤物演化「演化规则一致」：复用同一套 NPC 规则体，专属差异(不自行成长)由代码尾 PET_EVOLUTION_RULE 注入。
      usePetEvo.getState().setPresetEntries(evoEntries, p.name, p.version);
      stamp('npc.json');
    } }
  { const t = tFaction; const p = t ? extractFactionPresetFromJson(t) : null;
    if (p) { useFactionEvo.getState().setPresetEntries(p.entries, p.name, p.version); stamp('faction.json'); } }
}
