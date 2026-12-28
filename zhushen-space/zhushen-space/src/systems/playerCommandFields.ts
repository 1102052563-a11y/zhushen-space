/** 档案写入和演化预检使用同一组字段，避免模型输出看似正确的未知路径。 */
export const identityFields: Record<string, string> = {
  title: 'title', profession: 'profession', arenaRank: 'arenaRank',
  role: 'identity', identity: 'identity', brandLevel: 'brandLevel', contractorId: 'contractorId',
};
export const profileStrings = [
  'appearance', 'baseAppearance', 'location', 'bioStrength', 'homeParadise',
  'preParadiseJob', 'imageTags', 'gender', 'race', 'raceDetail',
] as const;

export function profileTextField(key: string) {
  const field = /^character\.B1\.(identity\.)?(\w+)$/.exec(key);
  if (!field) return;
  const [, identity, name] = field;
  if (identity) return name === 'tier' ? name : Object.hasOwn(identityFields, name) ? identityFields[name] : undefined;
  if (name === 'status' || profileStrings.some(k => k === name)) return name;
}
