import { create } from 'zustand';
import { requestModels } from '../systems/requestModels';
import { persist } from '../platform/persist';
import type { ApiConfig } from './settingsStore';
import { useSettings } from './settingsStore';

export interface NpcPresetEntry {
  identifier: string;
  name: string;
  content: string;
  enabled: boolean;
  role: string;
  source?: string;
}

/* 调度设置（策略B）：对应"触发频率"+"NPC调度预算"两个面板 */
export interface NpcScheduling {
  defaultFreqMode: 'turn' | 'date';  // 全局默认频率模式
  defaultFreqInterval: number;        // 全局默认间隔 ≥1
  offSceneQuota: number;              // 离场活跃名额，默认 5
  cleanupEnabled: boolean;            // 长期不出场清理提醒
  cleanupCycle: number;               // 清理建议周期，默认 5
  concurrency: number;                // 策略B 逐NPC演化并发数（每批同时请求数），默认 2
  modelPerTurnLimit: number;          // 每回合最多演化几个 NPC（0=不限），默认 0
  requestTimeout: number;             // 单次 NPC 请求超时（秒），默认 90
  retryCount: number;                 // 单条请求失败后的额外重试次数，默认 2
  targetMode: 'auto' | 'manual';      // auto=系统自动调度 / manual=只推进手动重点列表
  skipDead: boolean;                  // 自动调度候选先过滤已死亡角色，默认 true
  manualFocusIds: string[];           // 手动重点列表（manual 模式生效）
  friendsPerTurn?: number;            // 好友栏每回合参与演化的人数（与在场/离场配额独立，按最久未演化轮换），默认 3
  autoPurgeDead?: boolean;            // 死亡 NPC 自动硬删除（延迟扫描，默认关；护栏：跳过羁绊/保留，延迟若干回合给复活纠偏留窗口）
  deadPurgeDelay?: number;            // 死亡后延迟几回合再硬删，默认 3
  /* 演化预筛 Gate（借鉴 SoulLink·systems/rosterGate.ts）：只过滤「在场·非新建」目标，
     离场驱动力闸门/好友轮换不受影响；Gate 失败一律 fail-open 全跑。默认 off=完全现状。 */
  evoGateMode?: 'off' | 'local' | 'ai';   // off=不预筛 / local=正文名扫描(零API) / ai=廉价Gate判定(可配独立接口 npcGate)
  evoGateForceFullEvery?: number;         // 每 N 回合强制全量一轮防漏累积，默认 4；0=永不强制
}

export interface NpcPresetSettings {
  enabled: boolean;
  strategy: 'A' | 'B';   // A=单次合并调用 / B=重点人物调度，同步处理登退场
  frequency: number;     // 策略A全局频率
  scheduling: NpcScheduling;
  entries: NpcPresetEntry[];
  presetName: string;
  presetVersion?: number;
}

interface NpcEvoState {
  settings: NpcPresetSettings;
  npcApi: ApiConfig;
  npcUseSharedApi: boolean;
  npcAvailableModels: string[];
  npcModelsLoading: boolean;
  npcModelsError: string;

  setSettings: (patch: Partial<Omit<NpcPresetSettings, 'entries' | 'scheduling'>>) => void;
  setScheduling: (patch: Partial<NpcScheduling>) => void;
  setPresetEntries: (entries: NpcPresetEntry[], name: string, version?: number) => void;
  togglePresetEntry: (identifier: string) => void;
  updatePresetEntry: (identifier: string, patch: Partial<Pick<NpcPresetEntry, 'name' | 'content' | 'role'>>) => void;
  clearPreset: () => void;
  deleteDisabledEntries: () => number;
  smartFilterEntries: () => number;
  setNpcApi: (patch: Partial<ApiConfig>) => void;
  setNpcUseSharedApi: (v: boolean) => void;
  fetchNpcModels: () => Promise<void>;
}

/* NPC演化智能筛选名单（策略A：排除单角色约束条目）*/
const NPC_KEEP_NAMES = new Set([
  // 角色上下文注入
  '技能品级与等级系统',
  '生物强度生成框架(T0-T9属性预算)',
  '技能天赋称号固定格式',
  '限时状态系统',
  'NPC属性更新与正文一致',
  '同人作品联网检索',
  '身份定义',
  '角色档案',
  '角色ID列表',
  '本轮正文',
  '用户行为',
  '关系一致性与好感度锚点',
  '共享技能字段与层级规则',
  '防全知协议',
  '时间粒度法则',
  // NPC 列模型定义
  'NPC状态字段认知边界',
  'NPC基础信息列',
  'NPC心理与社交列',
  'NPC经济与目标列',
  '备注列详解',
  'JSON语法铁则',
  '品阶显示规则',
  // 指令与规则（策略A下排除 Standalone NPC Target Scope 和并发演化输出约束）
  '可用指令',
  '推演法则',
  '死亡逻辑',
  '绝对禁令',
  '输出格式',
  'NPC新建规则',
  'NPC重新上场规则',
  '加强的NPC生成原则',
  'NPC情景指令示例集',
  '最终审查协议',
  '人际关系参考',
  // Standalone 规范（保留兼容多角色的）
  'Standalone 角色短指令格式',
  'Standalone 词条属性格式',
  'Standalone 最终属性写入边界',
  'Standalone 境界字段规范',
  'Standalone 角色坐标归属',
  'Standalone 肖像刷新标记',
  // User 类推理步骤
  'COT开始',
  '第一步：扫描与状态',
  '第二步：行为演化',
  '第三步：资源流转',
  '第四步：反差纠错',
  '第四点五步：第16列动作审查',
  '第五步：最终审查',
  // 其他
  '物价和金融系统',
]);

/* 策略B专属：单角色作用域约束条目（A下禁用，B下启用）*/
export const NPC_SINGLE_TARGET_RULES = new Set([
  'Standalone NPC Target Scope',
  '并发演化输出约束',
  'Standalone NPC 世界因子 COT 审视',
]);

export const useNpcEvo = create<NpcEvoState>()(
  persist(
    (set) => ({
      settings: {
        enabled: false,
        strategy: 'B',
        frequency: 2,
        scheduling: {
          defaultFreqMode: 'turn',
          defaultFreqInterval: 1,
          offSceneQuota: 5,
          cleanupEnabled: true,
          cleanupCycle: 5,
          concurrency: 2,
          modelPerTurnLimit: 0,
          requestTimeout: 90,
          retryCount: 2,
          targetMode: 'auto',
          skipDead: true,
          manualFocusIds: [],
          evoGateMode: 'off',
          evoGateForceFullEvery: 4,
          friendsPerTurn: 3,
          autoPurgeDead: false,
          deadPurgeDelay: 3,
        },
        entries: [],
        presetName: '',
      },
      npcApi: {
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        modelId: 'gpt-4o',
        temperature: 0.8,
        maxTokens: 2048,
        topP: 1,
      },
      npcUseSharedApi: true,
      npcAvailableModels: [],
      npcModelsLoading: false,
      npcModelsError: '',

      setSettings: (patch) =>
        set((s) => ({ settings: { ...s.settings, ...patch } })),

      setScheduling: (patch) =>
        set((s) => ({ settings: { ...s.settings, scheduling: { ...s.settings.scheduling, ...patch } } })),

      setPresetEntries: (entries, name, version) =>
        set((s) => ({ settings: { ...s.settings, entries, presetName: name, presetVersion: version } })),

      togglePresetEntry: (identifier) =>
        set((s) => ({
          settings: {
            ...s.settings,
            entries: s.settings.entries.map((e) =>
              e.identifier === identifier ? { ...e, enabled: !e.enabled } : e
            ),
          },
        })),

      updatePresetEntry: (identifier, patch) =>
        set((s) => ({
          settings: {
            ...s.settings,
            entries: s.settings.entries.map((e) =>
              e.identifier === identifier ? { ...e, ...patch } : e
            ),
          },
        })),

      clearPreset: () =>
        set((s) => ({ settings: { ...s.settings, entries: [], presetName: '', presetVersion: undefined } })),

      deleteDisabledEntries: () => {
        let removed = 0;
        set((s) => {
          const next = s.settings.entries.filter((e) => e.enabled);
          removed = s.settings.entries.length - next.length;
          return { settings: { ...s.settings, entries: next } };
        });
        return removed;
      },

      smartFilterEntries: () => {
        let kept = 0;
        set((s) => {
          const isB = s.settings.strategy === 'B';
          const next = s.settings.entries.map((e) => {
            const enable = NPC_KEEP_NAMES.has(e.name) || (isB && NPC_SINGLE_TARGET_RULES.has(e.name));
            if (enable) kept++;
            return { ...e, enabled: enable };
          });
          return { settings: { ...s.settings, entries: next } };
        });
        return kept;
      },

      setNpcApi: (patch) =>
        set((s) => ({ npcApi: { ...s.npcApi, ...patch } })),

      setNpcUseSharedApi: (v) => set({ npcUseSharedApi: v }),

      fetchNpcModels: async () => {
        let api: ApiConfig;
        const s = useNpcEvo.getState();
        if (s.npcUseSharedApi) {
          const ss = useSettings.getState();
          api = ss.textUseSharedApi ? ss.api : ss.textApi;
        } else {
          api = s.npcApi;
        }
        if (!api.baseUrl || !api.apiKey) {
          set({ npcModelsError: '请先填写 API 地址和 Key' });
          return;
        }
        set({ npcModelsLoading: true, npcModelsError: '' });
        try {
          const res = await requestModels(api);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          const models = (json.data ?? json.models ?? [])
            .map((m: any) => m.id ?? m.name ?? '')
            .filter(Boolean)
            .sort();
          set({ npcAvailableModels: models, npcModelsLoading: false });
        } catch (e: any) {
          set({ npcModelsError: e.message ?? '请求失败', npcModelsLoading: false });
        }
      },
    }),
    {
      name: 'drpg-npc-evo',
      merge: (persisted: any, current) => ({
        ...current,
        ...persisted,
        settings: {
          ...current.settings,
          ...(persisted?.settings ?? {}),
          strategy: persisted?.settings?.strategy ?? current.settings.strategy,
          scheduling: { ...current.settings.scheduling, ...(persisted?.settings?.scheduling ?? {}) },
          entries: Array.isArray(persisted?.settings?.entries)
            ? persisted.settings.entries
              .filter((e: NpcPresetEntry) => typeof e?.content === 'string' && e.source !== 'entrySharedRules')
              .map((e: NpcPresetEntry) => ({ ...e, content: currentNpcRule(e.content) }))
            : current.settings.entries,
        },
        npcApi: { ...current.npcApi, ...(persisted?.npcApi ?? {}) },
        npcUseSharedApi: persisted?.npcUseSharedApi ?? current.npcUseSharedApi,
        npcAvailableModels: [],
        npcModelsLoading: false,
        npcModelsError: '',
      }),
    }
  )
);

// 已导入的旧预设也可能带着“仅在相关剧情时首次建档”的限制。保留字段说明及第 19 列画像规则。
export function currentNpcPrivacyRule(content: string) {
  const archiveRule = '新建时一次填全，更新时补齐全部缺项和占位项，已有内容只写变化。';
  if (content.includes('私密档案')) {
    content = content.replace(/新建时一次填全，(?:旧档补缺，)?后续只更新变化。/g, archiveRule)
      .replaceAll('首次建立私密档案时逐项填写，未知处明确标为未知。', '私密档案逐项填写具体内容，禁止用未知占位。');
  }
  if (!/性经验|性相关列|女性私密补充字段|随机的敏感部位/.test(content)) return content;
  return content
    .replace(/^\| 8 \| 性经验 \| (?:根据性别使用不同格式|按当前目标性别读取对应性别专属规则).*$/gm,
      '| 8 | 性经验 | 仅适用于女性 NPC，按女性格式写入统一私密档案。 |')
    .replace(/^第8列必须按当前目标的第1列性别使用对应性别专属规则。[^\n]*\r?\n[\s\S]*?^- 性别未知或第1列不合法时，[^\n]*/m,
      '只有女性 NPC 填写第 8 列。私密档案逐项填写具体内容，禁止用未知占位。')
    .replace('删除本规则产生的第8列内容，改用对应性别规则。', '不生成私密档案及其旧列。')
    .replace(/^\*\*仅当目标为女性 NPC、且本轮正文确有性接触[^\n]*/m,
      '女性人形 NPC 初次建档即填写以下各项，写入同一「私密档案」对象，不限制年龄。')
    .replace('①只对女性 NPC、且正文有相应剧情才写；②累积式更新', '①首次完整填写；②后续累积式更新')
    .replace(/^\| 性相关列 \| 性相关列是否初始化 \|.*$/m,
      '| 私密档案 | 仅女性人形 NPC，不限制年龄 | ' + archiveRule + ' |')
    .replace(/^\| 1\.8 \| 性经验完整性 \| 第8列为空.*$/m,
      '| 1.8 | 性经验完整性 | 女性 NPC | 核查私密档案各项及第 8 列格式，其他角色不填。 |')
    .replace('输出一个随机的敏感部位及当前的身体状态', '输出当前的身体状态');
}

// 旧版内置模板与已保存的编辑副本仍可能要求另一个阶段写入进出或事迹。只替换原有固定措辞。
export function currentNpcRule(content: string) {
  return currentNpcPrivacyRule(content)
    .replace('你要为单个NPC生成本轮的状态变化指令。', '按本次指定的范围更新人物。仅在要求维护场景时登记进出及新档。')
    .replace(/^\*\*是否本轮登场判断新建\*\*.*\n?/m, '')
    .replace(/### 退场\/离场删除规则（优先级高）[\s\S]*?(?=## 处理逻辑区分)/,
      '明确要求核对场景时，实际离场、重入用 scene.编号 = exit 或 enter，不因本轮未提及而删档。\n\n')
    .replace(/此协议对所有 NPC 都生效，不得只在本轮新建角色时执行。若 .*?只要发现缺失仍必须补全。/,
      '新档优先补齐属性、技能、特质、外观、关系及副职业。旧档仅补缺失项。')
    .replace(/当 .*?is_entry_created_target.*?本轮由登场判断刚新建的角色。/, '仅当本轮需要新建该 NPC 时，')
    .replace(/(?:死亡相关事迹由登场判断的 deedsUpdates 统一记录|本轮NPC事迹统一由登场判断的 deedsUpdates 写入)/g,
      '有场景核对权限时才使用 deed.编号 = 事迹')
    .replace('或登场判断阶段校准', '')
    .replace('只允许由登场判断阶段写入', '不由本任务改写')
    .replace('交给下一轮登场判断处理', '以正文明确的进出为准')
    .replace('本审计只处理当前演化目标', '本审计只处理任务明确要求的新建人物及当前演化目标');
}

/* 从 JSON 提取 NPC 预设条目 */
export function extractNpcPresetFromJson(
  raw: string
): { name: string; version?: number; entries: NpcPresetEntry[] } | null {
  try {
    const data = JSON.parse(raw);
    const name: string = data.name ?? '未命名NPC预设';
    const version: number | undefined = data.version;
    const entries: NpcPresetEntry[] = [];

    function push(rule: any, source: string) {
      if (!rule.id || !rule.content) return;
      entries.push({
        identifier: rule.id,
        name:       rule.name ?? rule.id,
        content:    currentNpcRule(rule.content),
        enabled:    rule.enabled !== false,
        role:       rule.role ?? 'system',
        source,
      });
    }

    // 老版导出的 NPC 模板仅含 entrySharedRules。完整预设同时含有 prompts 时丢弃旧单独阶段。
    if (!data.prompts && !data.sharedRules && Array.isArray(data.entrySharedRules) && !/登场判断/.test(name)) {
      for (const rule of data.entrySharedRules) push(rule, 'sharedRules');
    }
    if (data.prompts && typeof data.prompts === 'object') {
      for (const [sectionKey, section] of Object.entries(data.prompts) as [string, any][]) {
        if (section && Array.isArray(section.rules)) {
          for (const rule of section.rules) push(rule, `prompts.${sectionKey}`);
        }
      }
    }
    if (Array.isArray(data.sharedRules)) {
      for (const rule of data.sharedRules) push(rule, 'sharedRules');
    }

    if (entries.length === 0) return null;
    return { name, version, entries };
  } catch {
    return null;
  }
}
