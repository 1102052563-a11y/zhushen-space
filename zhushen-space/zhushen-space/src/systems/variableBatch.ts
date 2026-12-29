import type { ApiConfig } from '../store/settingsStore';
import { evolutionObject } from './standardRepair';

export type VariableStage = '主角' | '物品' | 'MVU';
type Entry = Record<string, unknown>;
const isRow = (v: unknown): v is Entry => !!v && typeof v === 'object' && !Array.isArray(v);
const paths = new Map([
  ['/世界/地点', 'character.B1.location'], ['/主角/位置', 'character.B1.location'],
  ['/主角/状态', 'character.B1.status'], ['/主角/外观', 'character.B1.appearance'],
  ['/主角档案/头衔', 'character.B1.identity.title'], ['/主角档案/职业', 'character.B1.identity.profession'],
  ['/主角/生命值', 'hp.B1'], ['/主角/法力值', 'mp.B1'], ['/主角/理智值', 'san.B1'],
]);
const calls = {
  主角: new Set('add addStatus deStatus repute addSkill deSkill addTalent deTalent addTrait deTrait addDeed addMemory addTitle deTitle equipTitle addAchievement deAchievement'.split(' ')),
  物品: new Set('createItem consumeItem destroyItem transferSpiritStones transferCurrency equipItem unequipItem updateItem updateItemQuantity transferItem'.split(' ')),
};

export function variableFormat(stage: VariableStage) {
  const root = '【提交格式】本次以 JSON 对象 {"更新":[]} 提交完整操作列表。以下约定取代旧的输出标签和示例外壳，所有业务规则、详细字段及权限继续生效。不得复述指令或使用代码围栏。';
  if (stage === 'MVU') return root + '更新数组内逐条填写原 JSONPatch 操作，保留每个对象的所有适用字段。';
  // 常规演化的示例不直接给空数组。每次先对照当前档案与本楼事实，空列表仍是合法结果。
  const standard = '【提交格式】返回一个 JSON 对象，唯一顶层字段为“更新”，值为操作对象数组。按以下格式提交，原有业务规则、字段和权限继续生效，不输出标签、解释或代码围栏。';
  return standard + (stage === '主角'
    ? '逐项核对本楼结尾实际所在地点、外观、状态与档案。明确移动到新地点时，即使属性未变也要更新位置。不要把计划、回忆或他人的位置写入主角档案。主角赋值使用 {"op":"replace","path":"/世界/地点","value":"正文确认的地点"}。支持 ' + [...paths.keys()].join('、') +
      ' 或原有 B1 赋值键。数值增减用 delta 和有符号数字。角色函数首个参数固定 B1，repute 沿用维度、档名或变化量、依据三个参数。'
    : '仅提交物品函数。新物用 createItem，args 只放一个含 owner、acquisition 和 item 的对象，name、category、quantity 等写在 item 内。按持有人和已有编号逐项核对实物的获得、吃掉、用尽或交接。已结清的往事、他人收支、未支付的报价和约定工钱不能重新记账。') +
    '函数按原参数顺序和类型填写。仅示范结构，勿照抄示例值。' + (stage === '主角'
      ? '{"op":"call","name":"addStatus","args":["B1",{"name":"轻伤","duration":"1小时"}]}'
      : '{"op":"call","name":"consumeItem","args":[{"name":"止血药","quantity":1,"reason":"敷药"}]}') +
    '。允许 ' + [...calls[stage]].join('、') + '。核对后确实没有待处理的变化，才返回空的更新数组。';
}

export function jsonMode(api: ApiConfig) {
  return api.protocol === 'anthropic' ? {} : { response_format: { type: 'json_object' } };
}

// 仅独立变量接口可采用此协议。不从任意正文或夹杂解释的 JSON 中截取指令。
export function readVariableBatch(text: string): unknown[] {
  const value = evolutionObject(text);
  if (Object.keys(value).length !== 1 || !Array.isArray(value.更新)) throw Error('结构化变量只允许一个「更新」数组');
  return value.更新;
}

function argsText(value: unknown) {
  const text = JSON.stringify(value);
  if (!text || /<\/?(?:state|upstore|edit|think|analysis|JSONPatch|UpdateVariable)\b|(?:\bcharacter\.B\d+\.|\b(?:hp|mp|san)\.B\d+\s*[-+]?=)|\b(?:add\w*|de\w*|createItem|consumeItem|transfer\w*|updateItem\w*)\s*\(/i.test(text))
    throw Error('参数中混入了其他指令');
  return text;
}

// 转换结果仍须经过常规的完整性、字段权限、去重和事务校验，转换器本身不写存档。
export function standardBatch(text: string, stage: '主角' | '物品') {
  const body = text.trim().replace(/^\x60{3}(?:json)?\s*\n([\s\S]*?)\n\s*\x60{3}$/i, '$1').trim();
  if (!body.startsWith('{')) return text;
  const rows = readVariableBatch(body);
  const lines = rows.map((row, i) => {
    const bad = () => Error(stage + '结构化变量第 ' + (i + 1) + ' 条的操作或参数无效');
    if (!isRow(row) || Object.keys(row).length !== 3) throw bad();
    if (row.op === 'call') {
      const { name, args } = row;
      if (typeof name !== 'string' || !calls[stage].has(name) || !Array.isArray(args) ||
        (stage === '主角' ? (name === 'repute' ? args.length !== 3 : args.length !== 2 || args[0] !== 'B1') : args.length !== 1 || !isRow(args[0]))) throw bad();
      return '<upstore>' + name + '(' + args.map(argsText).join(',') + ')</upstore>';
    }
    if (stage !== '主角' || typeof row.path !== 'string' || (row.op !== 'replace' && row.op !== 'delta')) throw bad();
    const key = paths.get(row.path) ?? row.path;
    if (!/^(?:(?:hp|mp|san)\.B1|res\.(?:B1\.)?[\w-]+|rc\.B1\.[\w\p{Script=Han}-]+::[\w\p{Script=Han}-]+|character\.B1\.[a-zA-Z]+(?:\.[a-zA-Z]+)?)$/u.test(key)) throw bad();
    const v = row.value;
    const number = typeof v === 'number' && (Number.isSafeInteger(v) || (key === 'character.B1.worldSource' && Number.isFinite(v)));
    if (!number && (row.op !== 'replace' || typeof v !== 'string' || /["\\\r\n]/.test(v))) throw bad();
    const assign = number && row.op === 'delta' ? (v < 0 ? ' -= ' : ' += ') + Math.abs(v) : ' = ' + argsText(v);
    return '<state>' + key + assign + '</state>';
  });
  return lines.join('\n') || (stage === '主角' ? '<state></state>' : '<upstore></upstore>');
}
