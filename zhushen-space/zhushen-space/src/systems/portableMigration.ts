import { APP_VERSION } from '../version';
import { buildGlobalConfig, preparePortableConfig, type GlobalConfig } from './configExport';
import { isRecord } from './portableSecrets';
import { importSlots, migrationSlot, type SaveSlot } from './saveManager';

const KIND = 'zhushen-migration';
const FORMAT = 1;

export interface MigrationFile {
  kind: typeof KIND;
  formatVersion: typeof FORMAT;
  appVersion: string;
  exportedAt: number;
  slots: SaveSlot[];
  config?: GlobalConfig;
}

export interface MigrationOptions {
  config: boolean;
}

/** 按槽生成 Blob，避免多份含图快照与整包 JSON 字符串同时占用内存。 */
export async function migrationBlob(ids: (string | null)[], messages: any[], options: MigrationOptions) {
  if (!ids.length && !options.config) throw new Error('请选择要导出的内容');
  const meta: Omit<MigrationFile, 'slots'> = {
    kind: KIND, formatVersion: FORMAT, appVersion: APP_VERSION, exportedAt: Date.now(),
    ...(options.config && { config: buildGlobalConfig(false) }),
  };
  const parts: BlobPart[] = [JSON.stringify(meta).slice(0, -1), ',"slots":['];
  for (const [i, id] of ids.entries()) {
    if (i) parts.push(',');
    parts.push(new Blob([JSON.stringify(await migrationSlot(id, messages))]));
  }
  parts.push(']}');
  return new Blob(parts, { type: 'application/json' });
}

/** 只读取清单供预览，选文件时不会改动本机存档或配置。 */
export function readMigration(text: string): MigrationFile {
  let file: MigrationFile;
  try { file = JSON.parse(text); } catch { throw new Error('文件不是有效的 JSON'); }
  if (file?.kind !== KIND || file.formatVersion !== FORMAT || !Array.isArray(file.slots) ||
      !file.slots.every((s) => typeof s?.name === 'string' && isRecord(s.data?.stores)) ||
      (file.config != null && !isRecord(file.config?.stores)) ||
      (!file.slots.length && !file.config)) {
    throw new Error('无法识别迁移包或版本。单个存档请用存档管理中的「导入」。');
  }
  return file;
}

/** 新槽同事务提交。额外配置只在明确同意后才会应用，不能由文件内的字段开关授权。 */
export async function importMigration(file: MigrationFile, options: MigrationOptions) {
  const applyConfig = options.config && file.config ? preparePortableConfig(file.config) : undefined;
  if (!file.slots.length && !applyConfig) throw new Error('请选择要导入的内容');
  const ids = await importSlots(file.slots, true);
  try {
    await applyConfig?.();
  } catch {
    return { ids, message: `已新增 ${ids.length} 个存档。配置只写入了一部分，请检查剩余空间。` };
  }
  const summary = [ids.length && `新增 ${ids.length} 个存档`, applyConfig && '已应用全局配置'];
  return { ids, message: summary.filter(Boolean).join('，') + '。' };
}
