import { selectKeys, type Row } from './contextRows';

// 回放的快照可能仍有完整离场档案。仅投影召唤时核对身份所需的字段，不回写宠物存档。
export function restingPet(row: Row): Row {
  const brief = selectKeys(row, '姓名', '类别', '种类', '主人', '在场', '状态', '阶位');
  if (Array.isArray(row._锁定) && row._锁定.includes('在场')) brief._锁定 = ['在场'];
  return brief;
}
