// 版本与「已更新」提示。
// ▶ 想通知玩家有更新时：把 APP_VERSION 改成新号（如 '1.3.0'），VERSION_NOTES 写这次更新了什么
//   （每条一行，可选 nav=点击直达的导航/⌘K 标签），然后在 GitHub Desktop 提交 + Push。
//   老玩家下次打开会看到一次性横幅提示——只提示，不会动他们的存档 / 预设 / 世界书。
//   VERSION_NOTE 是旧的单行口径，保留给外部引用兜底（= NOTES 第一条）。
export const APP_VERSION = '1.2.1';
// 同一外壳的内容更新也可单独通知，不改导出文件或崩溃报告的版本号。
export const UPDATE_HINT_ID = APP_VERSION + '-advisor-diagnostics';
export const UPDATE_TITLE = '参谋与变量诊断已更新';

/** 本次更新条目（P4·可点跳转的更新日志）：text=一句话；nav=可选，点击经 runNavAction 直达该功能。 */
export const VERSION_NOTES: { text: string; nav?: string }[] = [
  { text: '在「世界 → 参谋」定方向、排剧情，或用平行推演试走另一条路。点各页的「使用说明」查看操作和费用。', nav: '参谋' },
  { text: '展开最新回复的「MVU 结算」，可核对异常、修复变量，或在本机扫描这份存档的历史记录。' },
];

export const VERSION_NOTE = VERSION_NOTES[0].text;
