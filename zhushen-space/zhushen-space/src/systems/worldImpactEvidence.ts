// “你已经行动，守卫没有认出你”只否定辨认结果。保留原句供身份核验，不删除前半句的行动。
const noWitness = /[，,]\s*(?:但|不过|而|可)?(?:守卫|目击者|证人|卫兵|监控|巡卫|警卫|守军|执法者|当局)(?:却|也|始终|并)?(?:没有|未能|没能|未曾)(?:认出|看清|指认|拍到|拍下|目击|发现)/g;
const denied = /并未|没能|未曾|并非|无法|(?:未|没|不曾|不能)(?:推翻|颠覆|瓦解|净化|清除|清理|肃清|消灭|摧毁|恢复|重建|封印|修复|拯救|改变|改写)/;
export function unconfirmedImpact(text: string, doubtful: RegExp) {
  const action = text.replace(noWitness, '');
  return denied.test(action) || doubtful.test(action);
}

// 区分“你目睹叛军推翻王朝”和“你推翻王朝，卫兵亲眼目睹”。仅看变故发生前的叙述。
export function observedImpact(text: string) {
  const before = text.split(/推翻|颠覆|瓦解|摧毁|覆灭|终结|改写|改变|扭转|阻止|拯救|挽救|净化|肃清|清除|清理|恢复|修复|重建|封印|释放|散播|引爆/, 1)[0];
  return /目睹|发现.{0,4}(?:他人|敌方)|听闻|看见|看到|旁观|围观|亲眼见|阻拦未果/.test(before);
}
