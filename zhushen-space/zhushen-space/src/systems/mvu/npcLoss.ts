// 只有明确移除动作通知补档逻辑。读档、撤销、切换存档不会触发，也无需让两个仓库相互导入。
type Loss = (id: string, group: 'gear' | 'skills' | 'traits') => void;
let recordLoss: Loss | undefined;
export function onNpcLoadoutLoss(handler: Loss) { recordLoss = handler; }
export function noteNpcLoadoutLoss(...args: Parameters<Loss>) { recordLoss?.(...args); }
