// 仅临时互借物品使用这个编号后缀。普通锁定物品仍可正常入库和转交。
export const LOAN_MARK = '__mp_loan_';
export const isLoanItem = (item: { id: string }) => String(item?.id).includes(LOAN_MARK);
