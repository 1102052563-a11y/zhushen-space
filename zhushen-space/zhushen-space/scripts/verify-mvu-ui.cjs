'use strict';
// 首次进入、结算重放和正常刷新时，末楼的结算详情均可能收起。
async function openSettlement(page) {
  const toggle = page.getByRole('button', { name: /^(展开|收起) MVU 结算$/ }).last();
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await page.getByRole('button', { name: /MVU 代码/ }).last().waitFor();
}
module.exports = { openSettlement };
