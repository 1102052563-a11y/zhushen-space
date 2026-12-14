import { stripKeys } from '../systems/portableSecrets';
import type { WbBlob } from '../systems/wbDb';

export const libraryLabels = { worldBooks: '普通世界书', textWorldBooks: '正文世界书', textPresets: '文本预设' };
export type LibraryKind = keyof WbBlob;

/** 这里只处理本地资料库的独立文件。通用 ST 格式由原世界书和预设编辑器解析。 */
export function parseLibraryItem(kind: LibraryKind, raw: string, id?: string) {
  let item;
  try { item = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw new Error('JSON 格式无效，请检查括号、逗号和引号。'); }
  if (typeof item?.name !== 'string' || !item.name.trim() || !Array.isArray(item.entries)) {
    throw new Error('请选择资料库导出的独立 JSON 文件。其他格式请用原有编辑器导入。');
  }
  const preset = kind === 'textPresets';
  if (preset ? !Array.isArray(item.regexScripts) : item.regexScripts != null) {
    throw new Error('文件与所选分类不符，请检查是否选对了世界书或文本预设。');
  }
  for (const entry of item.entries) {
    if (typeof entry?.content !== 'string' ||
        (preset ? typeof entry.role !== 'string' || entry.identifier == null : !Array.isArray(entry.key))) {
      throw new Error('条目格式不正确，请检查 entries 中的内容。');
    }
  }
  if (id && item.id !== id) throw new Error('编辑时请保留原 id。若要创建副本，可导出后再导入。');
  if (!id) {
    item.id = crypto.randomUUID();
    delete item.builtinKey;
    delete item.removedBuiltinUids;
    if (!preset) item.createdAt = Date.now();
  }
  item.builtin = false;
  return stripKeys(item);
}

/** 副本不继承内置身份，也不与用户或内置项同名，防止后续按名称去重。 */
export function uniqueLibraryName(name: string, items: { name: string }[]) {
  const names = new Set(items.map((item) => item.name));
  let next = name;
  for (let i = 2; names.has(next); i++) next = `${name}（${i}）`;
  return next;
}
