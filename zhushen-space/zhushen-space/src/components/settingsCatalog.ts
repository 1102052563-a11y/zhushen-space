import { isDesktop } from '../platform';
import { backgroundPlatform } from '../platform/backgroundGeneration';
import { isManagerPage, managerKeywords, managerPages, type ManagerPage } from './SettingsManagerPage';
import type { SettingsIconName } from './SettingsIcon';

type Page = ManagerPage | 'home' | 'general' | 'appearance' | 'audio' | 'world-detail' | 'textgen-detail' |
  'prompt-center' | 'regex-detail' | 'variables' | 'story-memory' |
  'model-tasks' | 'background-generation' | 'desktop-updates' | 'web-updates' | 'resource-packs' | 'plugins';
export type GeneralTab = 'chat' | 'api' | 'schedule' | 'advance' | 'opening';
export type StyleTab = 'theme' | 'reading' | 'layout' | 'language' | 'advanced';
type Tab = GeneralTab | StyleTab | 'worldbook' | 'api' | 'prompt' | 'preset' | 'global-regex' | 'preset-regex';
export type SettingsRoute = { page: Page; tab?: Tab };
export type SettingLink = { page: Page | 'save'; name: string; icon: SettingsIconName; keywords?: string; tab?: Tab };
type Group = { name: string; links: SettingLink[] };
export const groups: Group[] = [
  { name: '游戏偏好', links: [
    { page: 'general', icon: 'general', name: '综合设置', keywords: '常规 行为' },
    { page: 'appearance', icon: 'look', name: '界面外观美化', keywords: '主题 颜色 护眼 配色 深色 浅色' },
    { page: 'audio', icon: 'sound', name: '音效设置', keywords: '背景音乐 BGM 音量 环境音 随机播放' },
    { page: 'save', icon: 'save', name: '存档管理', keywords: '自动存档 备份 恢复 导出 导入 读档' },
    { page: 'plugins', icon: 'plugins', name: '插件', keywords: '插件更新 检查更新 扩展设置 酒馆助手 外部脚本 双马尾 双马尾插件 手机本地生图插件 Metheus LocalDream 一键连接 导入脚本 正则 版本更新 口令 提示词助手 提示词模板 脚本库 EJS JS-Slash-Runner ST-Prompt-Template TavernHelper SillyTavern Plugins Extensions 重新加载' },
  ] },
  { name: '内容生成', links: [
    { page: 'textgen-detail', icon: 'pen', name: '正文生成', keywords: '正文世界书 对话' },
    { page: 'world-detail', icon: 'world', name: '世界选择', keywords: '世界生成 世界书' },
    { page: 'image-gen', icon: 'image', name: '生图设置', keywords: '图片 绘画 插图 肖像 配图 模型 角色 DNA 锁定 补图 NAI ComfyUI Gemini OpenAI Metheus 手机本地生图' },
    { page: 'prompt-center', icon: 'preset', name: '预设中心', keywords: '提示词 恢复默认 注入 片段库 模型适配 Gemini DeepSeek Flash' },
    { page: 'regex-detail', icon: 'regex', name: '正则', keywords: '全局正则 脚本' },
  ] },
  { name: '演化与记忆', links: [
    { page: 'variables', icon: 'vars', name: '变量管理', keywords: '演化 配置备份 导出 导入 自定义变量' },
    { page: 'story-memory', icon: 'memory', name: '剧情记忆', keywords: '总结 周期 小总结 大总结 记忆小项 索引 伏笔设置 跟进 提醒 长期 角色 物品 资料 模型' },
  ] },
];
if (isDesktop()) groups.push({ name: '客户端', links: [
  { page: 'model-tasks', icon: 'tasks', name: 'AI 任务中心', keywords: '队列 优先级 日志 请求' },
  { page: 'resource-packs', icon: 'box', name: '资源管理中心', keywords: '资源包 下载 立绘 百科' },
  { page: 'desktop-updates', icon: 'update', name: '版本与更新', keywords: '检查更新 安装' },
] });
else groups.push({ name: '客户端', links: [
  { page: 'web-updates', icon: 'update', name: '版本与更新', keywords: import.meta.env.MODE === 'mobile'
    ? '检查更新 下载安装包 手机 安卓 苹果 iPhone iOS Android APK IPA GitHub'
    : '检查更新 安装 添加到主屏幕 手机 安卓 苹果 iPhone iOS Android PWA' },
] });
if (backgroundPlatform()) groups[groups.length - 1].links.unshift({
  page: 'background-generation', icon: 'tasks', name: '后台继续生成',
  keywords: '后台运行 后台生成 挂起 息屏 锁屏 最小化 防休眠 切换应用 任务栏 通知',
});
export const menuLinks = groups.flatMap(g => g.links);
export const homeLink: SettingLink = { page: 'home', name: '设置总览', icon: 'home' };
type TabItem = { id: Tab; name: string; icon: SettingsIconName; keywords?: string };
export const sections: Partial<Record<Page, TabItem[]>> = {
  general: [
    { id: 'chat', name: '对话与输入', icon: 'key', keywords: '历史楼层限制 轻装长跑模式 禁用回车发送 显示换行键 天气特效' },
    { id: 'api', name: 'API 接口', icon: 'api', keywords: 'API接口库 接口库 模型 密钥 路由 网关 key Vertex AI 直连 服务账号 JSON Gemini 节流 并发 429 提示词后处理 自动适配 原始格式 合并连续消息 半严格 单条用户消息' },
    { id: 'schedule', name: '演化调度', icon: 'time', keywords:
      '变量模式 变量系统 常规演化 频率 回合 读取 智能 按本轮剧情安排演化 每回合自动演化上限 预算 额度 调用次数 宠物 NPC 登退场 ' +
      'MVU设置与接口 MVU接口 MVUAPI接口 MVU模型 MVU代码 MVU变量 更新规则 MVU同步更新 独立接口 密钥 路由 单独更新 JSONPatch ' +
      'MVU细化预设 MVU细化提示词 MVU变量细化 细化变量 丰富技能描述 ' +
      'MVU上下文 MVU动态上下文 智能压缩 动态规则 按需发送更新规则 建档示例 变量预算 字符上限 变量用量 休眠 唤醒 发送预览 ' +
      '按场景调整规则详略 场景规则 日常场景 ' +
      'NPC分级建档 非战斗精简NPC装备与技能 NPC装备 NPC技能 装备与技能摘要 ' +
      '精简NPC空字段与重复内容 空白字段 在场宠物 ' +
      '精简主角档案与物品字段 主角装备 主角背包 主角技能 重复数值 重复描述 精简MVU更新协议 结构说明 路径说明 更新示例 ' +
      '变量纠错 AI自动纠错 变量温度 结构化输出 JSON模式 截断续写 MVU本地校验模式 本地拦截 原生模式 无本地审核与拦截 原生宽松 自动放行 人工修正 错误定位 自动夹取 ' +
      'MVU破甲 MVU破限方案 内置破限 额外模型 变量更新预设 随机头部 世界书分流 mvu_plot mvu_update' },
    { id: 'advance', name: '自动推进', icon: 'play', keywords: '推进语预设 循环 次数 间隔' },
    { id: 'opening', name: '开场白', icon: 'book', keywords: '自定义开场白 角色创建' },
  ],
  'textgen-detail': [
    { id: 'worldbook', name: '世界书', icon: 'book' },
    { id: 'api', name: 'API 配置', icon: 'api', keywords: '正文模型 温度 流式 同人增强 事实增强 小剧场' },
    { id: 'preset', name: '预设', icon: 'preset', keywords: '正文预设 导入 SillyTavern' },
  ],
  'world-detail': [
    { id: 'worldbook', name: '世界书', icon: 'book' },
    { id: 'api', name: 'API 配置', icon: 'api', keywords: '世界模型' },
    { id: 'prompt', name: '提示词', icon: 'pen' },
  ],
  'regex-detail': [
    { id: 'global-regex', name: '全局正则', icon: 'world' },
    { id: 'preset-regex', name: '预设正则', icon: 'preset' },
  ],
};

export const appearanceLinks: TabItem[] = [
  { id: 'reading', icon: 'type', name: '阅读排版', keywords: '字体大小 字号 行距 字间距 段落间距 阅读 对白高亮 图鉴' },
  { id: 'layout', icon: 'home', name: '布局', keywords: '导航 分组 楼层信息条' },
  { id: 'language', icon: 'world', name: '语言', keywords: '翻译 词库 简繁' },
  { id: 'advanced', icon: 'general', name: '进阶', keywords: '自定义 CSS 样式' },
];
export function resolveRoute(page?: string): SettingsRoute {
  if (page === 'mvu') return { page: 'general', tab: 'schedule' };
  const item = menuLinks.find(x => x.page === page);
  return { page: page && isManagerPage(page) ? page : item && item.page !== 'save' ? item.page : 'home' };
}

export function describePage(page: Page) {
  if (isManagerPage(page) && page !== 'image-gen') {
    return { name: managerPages[page].title, parent: 'variables' as const, back: '变量管理' };
  }
  return { name: menuLinks.find(item => item.page === page)?.name ?? homeLink.name,
    parent: 'home' as const, back: '系统设置' };
}

export const searchLinks: SettingLink[] = [
  ...menuLinks,
  ...menuLinks.flatMap(item => (item.page === 'appearance' ? appearanceLinks :
    item.page !== 'save' ? sections[item.page] ?? [] : []).map(t => ({
      page: item.page, name: t.name, icon: t.icon, keywords: t.keywords, tab: t.id,
    }))),
  ...Object.entries(managerPages).flatMap(([page, entry]) =>
    isManagerPage(page) && page !== 'image-gen' ? [{ page, name: entry.title, icon: 'vars' as const, keywords: managerKeywords[page] }] : []),
];
export function searchSettings(query: string) {
  const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
  const key = norm(query);
  return searchLinks.filter(item => {
    const owner = item.tab && item.page !== 'save' ? describePage(item.page).name : '';
    return norm(owner + item.name).includes(key) || (item.keywords ?? '').split(' ').some(word => norm(word).includes(key));
  });
}
