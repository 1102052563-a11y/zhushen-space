import { inferViewScopes, type RegexScript, type TextGenPreset, useSettings } from '../store/settingsStore';
import { usePlayer } from '../store/playerStore';
import { isAbyssLocked } from './derivedStats';
import { compileFindRegex, escapeRegexLiteral, findHasMacro, regexScriptApplies, runRegexReplace, usesRegexMacros } from './regexEngine';
import { buildRuntimeVars } from './runtimeVars';
import { makeMacroCtx, processMacros } from './stMacros';
import { collapseRunaway } from './stateApply';

type Options = Omit<Parameters<typeof regexScriptApplies>[1], 'stage'> & { quiet?: boolean };
type Stage = 'display' | 'prompt';

function validScript(s: RegexScript) {
  return s && typeof s.findRegex === 'string' && !!s.findRegex && typeof s.replaceString === 'string'
    && Array.isArray(s.placement) && (!s.trimStrings || Array.isArray(s.trimStrings));
}

/** 旧存档可能混有缺少 placement、查找式或替换模板的条目。只跳过坏条目。 */
export function narrativeScripts(preset?: TextGenPreset) {
  const global = useSettings.getState().globalRegexScripts;
  const local = preset?.regexScripts;
  const scripts = inferViewScopes([
    ...(Array.isArray(global) ? global.filter(validScript) : []),
    ...(Array.isArray(local) ? local.filter(validScript) : []),
  ]);
  return { global, preset: local, scripts };
}

function macroSeed() {
  const name = usePlayer.getState().profile?.name || '主角';
  try { return { name, variables: buildRuntimeVars() }; }
  catch { return { name, variables: {} }; }
}

function macros(seed: ReturnType<typeof macroSeed>, lastUserMessage: string, escaped: boolean) {
  const literal = escaped ? escapeRegexLiteral : (s: string) => s;
  const user = literal(seed.name);
  const context = makeMacroCtx({
    user, char: user, lastUserMessage: literal(lastUserMessage),
    runtimeVars: escaped
      ? Object.fromEntries(Object.entries(seed.variables).map(([k, v]) => [k, literal(String(v))]))
      : seed.variables,
  });
  return (s: string) => processMacros(s, context);
}

function cleanOutput(text: string) {
  // 先剥已闭合的推理块，避免预设中匹配到末尾的脚本误删后面的正文。
  const visible = text.replace(/<(thinking|think|reasoning|reason|plan|analysis|scratchpad|settle_cot|cot|[a-z_]*opinion|[a-z_]*interception|viewpoint)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  return collapseRunaway(visible);
}

/** 单次请求固定角色、变量和阶位，预设或角色变化不会污染尚未读取的历史分页。 */
export function createNarrativeRenderer(scripts: RegexScript[], lastUserMessage: string, history = false) {
  const locked = isAbyssLocked(usePlayer.getState().profile);
  const seed = scripts.some(s => !s.disabled && (!history || !s.markdownOnly) && usesRegexMacros(s))
    ? macroSeed() : undefined;

  function render(text: string, stage: Stage, opts: Options = {}) {
    const { target = 'ai', depth, bakedPromptOnly } = opts;
    const output = target === 'ai' && !bakedPromptOnly;
    let result = output ? cleanOutput(text) : text;
    // 输入正则早于正文请求执行。当前楼层的输入宏不能引用上一条行动。
    const input = target === 'user' ? text : lastUserMessage;
    let expand: ReturnType<typeof macros> | undefined;
    let escaped: ReturnType<typeof macros> | undefined;
    for (const s of scripts) {
      if (!regexScriptApplies(s, { stage, target, depth, bakedPromptOnly })) continue;
      try {
        let find = s.findRegex;
        if (seed && usesRegexMacros(s)) {
          expand ??= macros(seed, input, false);
          if (findHasMacro(s)) {
            const replace = s.substituteRegex === 2 ? (escaped ??= macros(seed, input, true)) : expand;
            find = replace(find);
          }
        }
        const compiled = compileFindRegex(find, s.flags);
        if (!compiled) continue;
        const { re, flags, pattern } = compiled;
        const before = result;
        result = runRegexReplace(result, re, s, expand);
        // 旧预设常忘记 dotAll。只在未命中时补 s，命中后不再重抽随机宏。
        if (result === before && pattern.includes('.') && !flags.includes('s') && !re.test(before)) {
          result = runRegexReplace(before, new RegExp(pattern, flags + 's'), s, expand);
        }
        if (!opts.quiet && result !== before) console.log('[正则]', stage, s.scriptName, '命中');
      } catch (error) { console.warn('[正则] 执行失败', s.scriptName, error); }
    }
    return output && locked ? result.replace(/深渊/g, '幽冥') : result;
  }
  return { render, locked };
}
