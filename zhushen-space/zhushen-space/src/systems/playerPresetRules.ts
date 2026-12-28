import { promptSig } from './promptSignature';
import type { PlayerPresetEntry } from '../store/playerStore';

// 智能调度确认本楼不涉及能力变更时，仅省去匹配原文的建档细则。相同 ID 的自定义内容仍照常发送。
const abilityRules = new Map([
  ['skill-tier-level-system', '9jnbpx'],
  ['player-skill-talent-title-format', 'mkp6zm'],
  ['player-skill-attribute-boundary', 'v6l1ca'],
  ['player-trait-definition', '10y832j'],
  ['standalone-player-trait-write-guard', '15bc361'],
  ['standalone-player-skill-write-guard', '178gw4l'],
]);

export function withoutAbilityRules(entries: PlayerPresetEntry[]) {
  return entries.filter(({ identifier, content }) => {
    const signature = abilityRules.get(identifier);
    return !signature || promptSig(content) !== signature;
  });
}

// 只替换已知原版条目。用户导入旧版时仅在发送副本上适配，保留用户修改、开关和顺序。
const original145: Record<string, string> = {
  'player-equipment': 'da1a5b',
  'player-items': '3qifnp',
  'player-supreme-rules': 'at988u',
  'player-commands': 'jmesk8',
  'player-concurrent-guard': '161ur22',
  'player-output': '1a692bs',
  'player-columns': 'iwrkp3',
  'player-columns-male': '1ph93dc',
  'player-identity-background-audit': '1op4cn3',
  'standalone-cultivation-realm-output': '1xjjija',
};

export function playerRuleContent({ identifier, content }: Pick<PlayerPresetEntry, 'identifier' | 'content'>) {
  if (!Object.hasOwn(original145, identifier) || promptSig(content) !== original145[identifier]) return content;
  switch (identifier) {
    case 'player-columns':
    case 'player-columns-male':
      return content.replace(/第2列“技能层阶\|身份”/g, 'character.B1.identity.role')
        .replace(/第2列/g, '身份字段')
        .replace(/^\| 2 \| 阶位[^\n]*/m, '| 身份 | character.B1.identity.role | 只写已确认的身份，不附带阶位或等级 |');
    case 'player-identity-background-audit':
      return content.replace('第2列写“阶位·Lv.X|准确世界身份”。', '在 <state> 中写 character.B1.identity.role = "准确世界身份"。')
        .replace(/第2列/g, '身份字段 character.B1.identity.role')
        .replace('主角列更新只能使用', '背景列更新只能使用')
        .replace('{"2":"阶位·Lv.X|准确世界身份", "10":', '{"10":');
    case 'standalone-cultivation-realm-output':
      return content.replace('第2列"阶位|身份"格式规范', '角色身份与阶位')
        .replace(/### 写法规则[\s\S]*?(?=### 身份写法)/, '仅在 <state> 写 character.B1.identity.role = "当前世界身份"。不要在 add 中写阶位或身份。\n\n')
        .replace(/### 阶位晋级规则[\s\S]*$/, '### 阶位晋级规则\n只有正文明确升级才单独写 character.B1.level = 当前等级。身份变化和旧列中的展示值不作为升级依据。');
    case 'player-equipment':
      return content.replace(/若正文涉及主角切换穿戴[^\n]*/, '装备槽仅作外观参考。穿脱、转移与数量变化由物品阶段处理。');
    case 'player-items':
      return content.replace(/（只读，仅供参考。[^\n]*/, '只读。不要输出装备操作、背包清单、收支或物品指令。');
    case 'player-supreme-rules':
      return content.replace(/^1\. 你的唯一任务[^\n]*\n2\.[^\n]*/m, [
        '1. 仅结算 B1 已发生且尚未入账的变化。<state> 内逐行赋值，<upstore> 内逐行写角色函数。',
        '2. 限时状态、技能、天赋、称号、成就、经历、记忆和声誉等按各自指令写入。旧列 add 仅支持 B1 的 4、10、16、19 列。',
      ].join('\n'));
    case 'player-commands':
      return content.replace('指令1 指令2 ...', 'deStatus("B1","已解除的状态名")')
        .replace('- add("ID", {...})', '- add("B1", {...}) 仅用于旧版状态、背景、外观和生图标签\n- addStatus("B1", {...}) 或 deStatus("B1", "状态名")');
    case 'player-concurrent-guard':
      return [
        '# 主角演化输出约束',
        '只更新 B1。时间、任务、物品、装备、钱包和 NPC 信息由对应阶段处理，禁止跨阶段操作。',
        '同一字段只提交一次，绝对值和增量二选一。不要同时写旧列和同义的主角档案字段。',
        '在 <state> 写 character.B1.*、hp.B1、mp.B1 等赋值。角色函数置于 <upstore>，字符串和对象使用标准 JSON。',
        '禁止整表覆盖。技能用 addSkill 或 deSkill，天赋用 addTalent 或 deTalent。',
      ].join('\n');
    case 'player-output':
      return [
        '# 输出格式',
        '以下只示范语法，禁止套用示例内容。按本轮事实生成，每行一条，不要在标签中写说明、列表或小结。',
        '<state>',
        'character.B1.location = "驿站外的石桥"',
        'character.B1.appearance = "披风下摆沾泥，左袖卷起"',
        '</state>',
        '<upstore>',
        'addStatus("B1",{"name":"轻度冻伤","duration":"2小时","effect":"双手发僵","source":"涉水渡河"})',
        '</upstore>',
        '无变化的块留空。两个块都没有变化时输出 <state></state><upstore></upstore>。',
      ].join('\n');
    default: return content;
  }
}
