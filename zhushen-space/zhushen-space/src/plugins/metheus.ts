import { drawMetheus, startMetheus } from './host';
import { metheusStatus } from './metheusBridge';

const versionKey = 'lunhui.plugins.v1.metheusVersion';
const countKey = 'lunhui.plugins.v1.metheusRules';
export function metheusVersion() {
  try { return localStorage.getItem(versionKey) || ''; }
  catch { return ''; }
}
export function metheusRuleCount() {
  try { return Number(localStorage.getItem(countKey)) || 0; }
  catch { return 0; }
}

export async function showMetheus() {
  await startMetheus(true);
}

export async function connectMetheus() {
  if (!metheusVersion()) await startMetheus(false);
  const status = await metheusStatus();
  await startMetheus(false);
  const { applyMetheusImageServices } = await import('../store/imageGenStore');
  applyMetheusImageServices();
  return '已连接 ' + status.app + ' ' + status.version + '，肖像、装备和正文配图已切换。' +
    (status.busy ? '当前设备正在生图，请稍后重试。' : '');
}

function scriptVersion(script: Record<string, unknown>) {
  const version = typeof script?.name === 'string' && script.name.match(/手机本地生图\s*v(\d+\.\d+\.\d+)\s*$/)?.[1];
  if (!version || script.id !== '61c3a6ac-76f7-42ba-bfad-acd3ee20885d' || script.type !== 'script' ||
      typeof script.content !== 'string' || !['function createUI()', 'async function executeGeneration(',
        'function saveImageToDB(', 'function hashPrompt('].every(marker => (script.content as string).includes(marker))) {
    throw Error('请选择手机本地生图脚本 JSON 或配套正则 JSON。');
  }
  if (metheusVersion() && version.localeCompare(metheusVersion(), 'en', { numeric: true }) < 0)
    throw Error('所选脚本比当前版本旧，已保留现有版本。');
  return version;
}

function validateRules(rules: unknown[]) {
  const ids = new Set<string>();
  if (!rules.length || rules.length > 32) throw Error('配套正则数量不正确。');
  for (const value of rules) {
    const rule = value as Record<string, unknown>;
    if (typeof rule?.id !== 'string' || !/^[\da-f-]{36}$/i.test(rule.id) || ids.has(rule.id) ||
        typeof rule.scriptName !== 'string' || typeof rule.findRegex !== 'string' ||
        !/local_img|ld-solidified|data-ld-hash/.test(rule.findRegex) ||
        typeof rule.replaceString !== 'string' || !Array.isArray(rule.placement) || !rule.placement.includes(2)) {
      throw Error('请选择手机本地生图插件配套的酒馆正则 JSON。');
    }
    ids.add(rule.id);
  }
}

// 先检查整批文件，避免误选其他脚本后只导入一半。文件保存在本机的酒馆助手库。
export async function updateMetheus(input: File[] | File) {
  const files = Array.isArray(input) ? input : [input];
  if (!files.length || files.length > 2) throw Error('请选择一份脚本、一份正则，或同时选择这两个 JSON。');
  let script: Record<string, unknown> | undefined, version = '';
  let rules: unknown[] = [];
  for (const file of files) {
    if (file.size > 2 * 1024 * 1024) throw Error('请导入不超过 2 MB 的 JSON 文件。');
    let data;
    try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
    catch { throw Error('无法读取 ' + file.name + '，请选择有效的 JSON 文件。'); }
    if (Array.isArray(data)) {
      if (rules.length) throw Error('请只选择一份配套正则。');
      validateRules(data);
      rules = data;
    } else {
      if (script) throw Error('请只选择一份脚本。');
      version = scriptVersion(data);
      script = data;
    }
  }
  const previous = metheusVersion();
  await startMetheus(false, script, rules);
  if (version) localStorage.setItem(versionKey, version);
  if (rules.length) localStorage.setItem(countKey, String(rules.length));
  return [
    version && (previous ? '脚本已更新至 v' : '已导入手机本地生图 v') + version,
    rules.length ? '已导入 ' + rules.length + ' 条正则' : '',
    !version && !previous ? '请继续导入脚本' : '',
  ].filter(Boolean).join('，') + '。';
}

export async function generateMetheusImage(prompt: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const blob = await drawMetheus(prompt, signal);
  signal?.throwIfAborted();
  const data = await new Promise<string>((resolve, reject) => {
    const read = new FileReader();
    read.onerror = () => reject(read.error);
    read.onload = () => resolve(String(read.result));
    read.readAsDataURL(blob);
  });
  signal?.throwIfAborted();
  return data;
}
