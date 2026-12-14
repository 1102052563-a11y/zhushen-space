import { useAgentSkills, type AgentSkill, type SubAgentDef } from '../store/agentSkillStore';
import { APP_VERSION } from '../version';
import { buildGlobalConfig, preparePortableConfig, type GlobalConfig } from './configExport';
import { isRecord, stripKeys } from './portableSecrets';
import { importSlots, migrationSlot, type SaveSlot } from './saveManager';

const KIND = 'zhushen-migration';
const FORMAT = 1;

interface AgentLibrary {
  skills: AgentSkill[];
  subagents: SubAgentDef[];
  writerNotes: Record<string, string>;
}

export interface MigrationFile {
  kind: typeof KIND;
  formatVersion: typeof FORMAT;
  appVersion: string;
  exportedAt: number;
  slots: SaveSlot[];
  config?: GlobalConfig;
  agents?: AgentLibrary;
}

export interface MigrationOptions {
  config: boolean;
  agents: boolean;
}

/** 按槽生成 Blob，避免多份含图快照与整包 JSON 字符串同时占用内存。 */
export async function migrationBlob(ids: (string | null)[], messages: any[], options: MigrationOptions) {
  if (!ids.length && !options.config && !options.agents) throw new Error('请选择要导出的内容');
  const { skills, subagents, writerNotes } = useAgentSkills.getState();
  const meta: Omit<MigrationFile, 'slots'> = {
    kind: KIND, formatVersion: FORMAT, appVersion: APP_VERSION, exportedAt: Date.now(),
    ...(options.config && { config: buildGlobalConfig(false) }),
    ...(options.agents && { agents: stripKeys({ skills, subagents, writerNotes }) }),
  };
  const parts: BlobPart[] = [JSON.stringify(meta).slice(0, -1), ',"slots":['];
  for (const [i, id] of ids.entries()) {
    if (i) parts.push(',');
    parts.push(new Blob([JSON.stringify(await migrationSlot(id, messages))]));
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}

function checkAgents(agents: AgentLibrary) {
  const strings = (v: unknown) => v == null || (Array.isArray(v) && v.every((s) => typeof s === 'string'));
  if (!Array.isArray(agents.skills) || !Array.isArray(agents.subagents) || !isRecord(agents.writerNotes) ||
    !Object.values(agents.writerNotes).every((v) => typeof v === 'string') ||
    !agents.skills.every((s) => typeof s?.name === 'string' && strings(s.scopePresets) &&
      Array.isArray(s.files) && s.files.every((f) => typeof f?.path === 'string' && typeof f.content === 'string')) ||
    !agents.subagents.every((d) => typeof d?.id === 'string' && typeof d.name === 'string' &&
      typeof d.desc === 'string' && strings(d.skillsVisible) && strings(d.skillsDeny) && strings(d.scopePresets))) {
    throw new Error('Agent 技能库格式不正确');
  }
}

/** 只读取清单供预览，选文件时不会改动本机存档或配置。 */
export function readMigration(text: string): MigrationFile {
  let file: MigrationFile;
  try { file = JSON.parse(text); } catch { throw new Error('文件不是有效的 JSON'); }
  if (file?.kind !== KIND || file.formatVersion !== FORMAT || !Array.isArray(file.slots) ||
      !file.slots.every((s) => typeof s?.name === 'string' && isRecord(s.data?.stores)) ||
      (file.config != null && !isRecord(file.config?.stores)) ||
      (!file.slots.length && !file.config && !file.agents)) {
    throw new Error('无法识别迁移包或版本。单个存档请用存档管理中的「导入」。');
  }
  if (file.agents != null) checkAgents(file.agents);
  return file;
}

/** 新槽同事务提交。额外配置只在明确同意后才会应用，不能由文件内的字段开关授权。 */
export async function importMigration(file: MigrationFile, options: MigrationOptions) {
  const applyConfig = options.config && file.config ? preparePortableConfig(file.config) : undefined;
  const agents = options.agents && file.agents ? stripKeys(file.agents) : undefined;
  if (!file.slots.length && !applyConfig && !agents) throw new Error('请选择要导入的内容');
  const ids = await importSlots(file.slots, true);
  try {
    await applyConfig?.();
    if (agents) {
      const store = useAgentSkills.getState();
      for (const skill of agents.skills) store.upsertSkill(skill);
      for (const agent of agents.subagents) store.upsertSubagent(agent);
      for (const [name, notes] of Object.entries(agents.writerNotes)) store.setWriterNotes(name, notes);
    }
  } catch {
    return { ids, message: `已新增 ${ids.length} 个存档。配置或技能库只写入了一部分，请检查剩余空间。` };
  }
  const summary = [ids.length && `新增 ${ids.length} 个存档`, applyConfig && '已应用全局配置', agents && '已合并 Agent 技能库'];
  return { ids, message: summary.filter(Boolean).join('，') + '。' };
}
