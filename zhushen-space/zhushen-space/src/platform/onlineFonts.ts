import onlineFonts from './onlineFonts.css?url';

// 跨域字体服务不可用时，Vite 会把带 @import 的主样式表判为加载失败，
// 触发版本刷新并中断读档。让可选字体独立加载，失败时继续使用本机字体。
export function activateOnlineFonts() {
  if (document.getElementById('lunhui-online-fonts')) return;
  const link = document.createElement('link');
  link.id = 'lunhui-online-fonts';
  link.rel = 'stylesheet';
  link.href = onlineFonts;
  document.head.appendChild(link);
}
