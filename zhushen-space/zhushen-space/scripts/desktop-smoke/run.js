/* global __SMOKE_ID__, __ENTRY__ */
import { invoke } from '@tauri-apps/api/core';
import { sqlite } from '../../src/platform/sqlite';
import { browserFailureStore, saveFingerprint } from '../../src/systems/turnSaveFailure';
import { PENDING_ROLLBACK_KEY, PENDING_STARTED_KEY, stageReplay, setResumeFlag } from '../../src/systems/resumeFlag';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (ok, label) => { if (!ok) throw Error(label); };
const checkpoints = [];
async function until(label, find) {
  const end = performance.now() + 16000;
  while (performance.now() < end) {
    const value = await find();
    if (value) return value;
    await wait(60);
  }
  throw Error('等待超时 ' + label);
}
function button(name, root = document) {
  return [...root.querySelectorAll('button')].find(el => !el.disabled && el.getClientRects().length &&
    [el.title, el.getAttribute('aria-label'), el.textContent.trim(), el.querySelector('img')?.alt].includes(name));
}
async function click(name, root) {
  const el = await until(name, () => button(name, root));
  el.click();
  await wait(40);
}

const history = ['踏入车站', '雾正散去', '走上站台', '列车进站'].map((content, i) => ({
  id: i + 1, role: i % 2 ? 'assistant' : 'user', content,
}));

function typeText(field, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set;
  setter.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

// 测试入口与被测页面分开打包，两个 SQLite 队列可能交错。状态写入会让整库游标失效。
// 只允许在对话版本不变时从头重读，不能把不同版本的楼层拼在一起。
async function readEditedHistory() {
  const head = await sqlite({ op: 'messageWindow', limit: 1 });
  for (let attempt = 0; ; attempt++) {
    let rows;
    try {
      rows = await sqlite({ op: 'messages' });
    } catch (error) {
      if (attempt >= 2 || !String(error).includes('读取期间数据库发生变化')) throw error;
      await wait(60);
      continue;
    }
    const end = await sqlite({ op: 'messageWindow', limit: 1, expected: head.version });
    check(end.version === head.version && rows.length === head.total, '核对期间对话版本或数量变化');
    return rows;
  }
}

async function editWithTail() {
  const field = await until('分页搜索框', () => document.querySelector('input[aria-label="搜索正文或跳到楼层"]'));
  typeText(field, '#4');
  await click('跳转');
  const floor = '[data-msg-id="4"]';
  const edit = await until('第 4 楼编辑', () => document.querySelector(floor + ' button[title^="编辑这"]'));
  edit.click();
  const draft = await until('第 4 楼草稿', () => document.querySelector(floor + ' textarea'));
  const revised = '钟声响起，列车到站。';
  typeText(draft, revised);
  const save = await until('保存按钮', () => button('✓ 保存'));
  // 在同一个事件循环中先更新末页，再提交历史编辑，覆盖最容易争用末页版本的顺序。
  window.dispatchEvent(new CustomEvent('zs-comic-insert', { detail: {
    msgId: 300, source: '车站记录300', pages: [{ url: '/test-comic.png', prompt: '进站列车' }],
  } }));
  check(draft.isConnected && draft.value === revised, '末页更新打断了编辑');
  save.click();
  await until('已编辑楼层', () => !document.querySelector(floor + ' textarea') &&
    document.querySelector(floor)?.innerText.includes(revised));
  const rows = await readEditedHistory();
  check(rows.length === 300 && rows.every((row, i) =>
    row.id === i + 1 && row.content === (i === 3 ? revised : '车站记录' + (i + 1))), '楼层正文或数量错误');
  check(rows[299].images?.length === 1 && rows[299].images[0].prompt === '进站列车', '末页漫画丢失或重复');
  checkpoints.push('300 楼档同帧保存第 4 楼正文与第 300 楼漫画');
  const previous = await sqlite({ op: 'slotKeys' });
  await click('清空对话');
  const dialog = await until('分页清空确认', () => document.querySelector('dialog[open]'));
  check(dialog.querySelector('strong')?.innerText === '300', '分页清空只计入了末页');
  await click('确认清空', dialog);
  await until('分页清空提交', async () => !dialog.open && (await sqlite({ op: 'info' })).messages === 0);
  const created = (await sqlite({ op: 'slotKeys' })).filter(id => !previous.includes(id));
  check(created.length === 1, '分页清空恢复档数量错误');
  const backup = await sqlite({ op: 'slotGet', id: created[0] });
  const saved = backup.data.messages;
  check(saved.length === rows.length && saved.every((row, i) =>
    row.id === rows[i].id && row.content === rows[i].content), '分页清空未完整备份 300 楼');
  check(saved[299].images?.[0]?.prompt === '进站列车', '分页清空恢复档漏存配图');
  checkpoints.push('分页清空只新增一份完整的 300 楼恢复档，包含修改和配图');
}

const snapshot = 'autosnap_1700000000123';
const oversized = '末楼原文'.repeat(100000);
async function seedRetry() {
  // 原文字节数超过窗口上限。可见正文保持简短，以免把渲染大段文字的耗时混入启动检查。
  const last = { ...history[3], raw: oversized };
  await sqlite({ op: 'messagesReplace', messages: [...history.slice(0, 3), last] });
  await sqlite({ op: 'statePatch', changes: {
    'drpg-misc': JSON.stringify({ version: 0, state: { turnCount: 2 } }),
  } });
  const tail = await sqlite({ op: 'messageWindow', limit: 96 });
  check(tail.start === 3 && tail.rows.length === 1 && tail.rows[0].id === 4, '超长末楼未独占一页');
  const marker = saveFingerprint(2, last, snapshot, history[2]);
  check(marker?.action, '未记录行动指纹');
  browserFailureStore.write(JSON.stringify(marker));
  setResumeFlag(PENDING_STARTED_KEY);
}
async function retryOversized() {
  await click('重试存档');
  await until('自动存档重试提交', () => !browserFailureStore.read() && !button('重试存档'));
  const keys = await sqlite({ op: 'slotKeys' });
  check(keys.filter(id => id.startsWith('autosnap_')).length === 1 && keys.includes(snapshot), '重试重复创建或替换了滚动档');
  for (const id of ['autosave', snapshot]) {
    const saved = await sqlite({ op: 'slotGet', id });
    const rows = saved?.data.messages;
    check(rows?.length === 4 && rows.every((row, i) => row.id === history[i].id && row.content === history[i].content)
      && rows[3].raw === oversized, '重试存档丢失正文、历史楼或原文 ' + id);
  }
  checkpoints.push('超长末楼单独分页，恢复重试并核对固定档及原编号滚动档');
  sessionStorage.setItem(__SMOKE_ID__, JSON.stringify(checkpoints));
  sessionStorage.setItem(__SMOKE_ID__ + '-paged', '1');
  location.reload();
  await wait(20000);
  throw Error('分页测试未重载');
}

async function exercise() {
  const phase = sessionStorage.getItem(__SMOKE_ID__);
  const paged = sessionStorage.getItem(__SMOKE_ID__ + '-paged');
  if (!phase) {
    const info = await sqlite({ op: 'info' });
    check(!info.migrated && !info.messages && !info.states && !info.archive && !info.slots, '需要空测试库');
    await sqlite({ op: 'migrationBegin' });
    await sqlite({ op: 'migrationCommit', slots: 0, archive: [], messages: history, states: {
      'drpg-misc': JSON.stringify({ version: 0, state: { turnCount: 2 } }),
    } });
  }
  const action = '核对车票再上车';
  if (paged === 'retry') await seedRetry();
  else if (paged) {
    const messages = Array.from({ length: 300 }, (_, i) => ({
      id: i + 1, role: i % 2 ? 'assistant' : 'user', content: '车站记录' + (i + 1),
    }));
    await sqlite({ op: 'messagesReplace', messages });
    await sqlite({ op: 'statePatch', changes: {
      'drpg-misc': JSON.stringify({ version: 0, state: { turnCount: 150 } }),
    } });
    setResumeFlag(PENDING_STARTED_KEY);
  } else if (phase) stageReplay(PENDING_ROLLBACK_KEY, JSON.stringify({ turn: 3, input: action }))();
  const entry = new URL(__ENTRY__, location.href).href;
  await import(/* @vite-ignore */ entry);
  if (!phase) {
    await click('系统设置');
    const nav = await until('设置总览', () => document.querySelector('nav[aria-label="设置栏目"]'));
    for (const name of ['AI 任务中心', '资源管理中心', '版本与更新']) {
      check(button(name, nav), '客户端设置入口缺失 ' + name);
    }
    await click('版本与更新', nav);
    await until('已读取安装包与游戏内容状态', () =>
      document.body.innerText.includes('当前客户端版本') && document.body.innerText.includes('内置版'));
    const status = await invoke('content_update', { action: 'status', revision: 0 });
    check(status.shell && status.active === 0, '首次启动内容版本异常');
    checkpoints.push('版本与更新可读取安装包及内容修订号');
    await click('后台继续生成', nav);
    const toggle = await until('后台开关', () => document.querySelector('[role="switch"][aria-label="后台继续生成"]'));
    check(toggle.getAttribute('aria-checked') === 'false', '后台开关应默认关闭');
    toggle.click();
    await until('本机已记住开关', () => localStorage.getItem('lunhui-background-generation-v1') === '1');
    await invoke('set_background_generation', { active: true, notify: false });
    await wait(200);
    await invoke('set_background_generation', { active: false, notify: false });
    toggle.click();
    await until('已释放后台设置', () => localStorage.getItem('lunhui-background-generation-v1') === '0');
    checkpoints.push('后台继续生成开关、本机偏好和 Windows 防休眠');
    await click('综合设置', nav);
    await click('演化调度');
    await until('演化频率', () => document.querySelector('input[aria-label="物品演化调用间隔"]'));
    await click('← 系统设置');
    await click('← 返回主界面');
    checkpoints.push('客户端设置目录、演化调度与返回');
    await click('开始游戏');
    const creation = await until('创角', () => document.querySelector('dialog[open] input[placeholder="主角姓名"]')?.closest('dialog'));
    const score = () => creation.querySelector('[aria-label="力量点数"]')?.value;
    await click('增加力量', creation);
    check(score() === '1', '力量没有加到 1');
    const scenes = new Set();
    for (const title of ['轮回乐园', '死亡乐园', '圣域乐园', '天启乐园', '圣光乐园', '曙光乐园', '守望乐园']) {
      await click(title, creation);
      const banner = await until(title, () => creation.querySelector('.realm-banner h2')?.textContent === title
        && creation.querySelector('.realm-banner'));
      const art = getComputedStyle(banner).getPropertyValue('--realm-art');
      const url = art.match(/url\(["']?(.+?)["']?\)/)?.[1];
      check(url && getComputedStyle(banner).backgroundImage.includes(url), title + ' 场景未应用');
      const image = new Image();
      image.src = url;
      await image.decode();
      scenes.add(image.src);
      check(score() === '1', title + ' 切换丢失配点');
    }
    check(scenes.size === 7, '乐园场景重复');
    checkpoints.push('七座乐园切换、离线场景解码与配点保留');
    await click('减少力量', creation);
    check(score() === '0', '减点没有返还');
    await click('取消', creation);
    checkpoints.push('创角 0 → 1 → 0');
  } else {
    checkpoints.push(...JSON.parse(phase));
  }
  const input = () => document.querySelector('textarea[placeholder^="在此输入你的行动"]');
  const resume = await until('返回游戏', () => input() || button('返回当前对话'));
  if (!input()) resume.click();
  await until('输入区', input);
  if (paged === 'retry') return retryOversized();
  if (paged) return editWithTail();
  await until('恢复两轮', () => document.body.innerText.includes('列车进站'));
  if (phase) {
    await until('取回原行动', () => input()?.value === action);
    check(localStorage.getItem(PENDING_ROLLBACK_KEY) === null, '已归还的行动仍可被重复取回');
    const saved = await sqlite({ op: 'messages' });
    check(saved.length === 4 && saved.every((row, i) => row.content === history[i].content), '读回正文不一致');
    checkpoints.push('重载后还原四条消息');
    checkpoints.push('第三回合行动只回填输入框，不追加楼层');
    sessionStorage.setItem(__SMOKE_ID__, JSON.stringify(checkpoints));
    sessionStorage.setItem(__SMOKE_ID__ + '-paged', 'retry');
    location.reload();
    await wait(20000);
    throw Error('重试测试未重载');
  }
  checkpoints.push('启动恢复两轮');
  await click('清空对话');
  const dialog = await until('清空确认', () => document.querySelector('dialog[open]'));
  check(dialog.querySelector('strong')?.innerText === '4', '清空数量不正确');
  await click('取消', dialog);
  check((await sqlite({ op: 'info' })).messages === 4, '取消后对话丢失');
  await click('清空对话');
  await click('确认清空', dialog);
  await until('清空并备份', async () => {
    const info = await sqlite({ op: 'info' });
    return info.messages === 0 && info.slots === 1 && !dialog.open;
  });
  checkpoints.push('取消不删除，确认生成一份恢复档');
  const save = await until('存档入口', () => [...document.querySelectorAll('header button')].find(el =>
    el.getClientRects().length && /存档/.test([el.innerText, el.title, el.getAttribute('aria-label')].join(' '))));
  save.click();
  const load = await until('读取恢复档', () => document.body.innerText.includes('清空对话前') && button('读取'));
  load.click();
  const confirm = await until('确认读取', () => button('确认读取'));
  sessionStorage.setItem(__SMOKE_ID__, JSON.stringify(checkpoints));
  confirm.click();
  await wait(20000);
  throw Error('读取未重载');
}

async function main() {
  let verified = false;
  let report;
  try {
    const info = await sqlite({ op: 'info', startup: true });
    check(/^app\.zhushen\.lunhui\.soak[a-f0-9]{16}$/.test(__SMOKE_ID__) &&
      info.path.replaceAll('\\', '/').endsWith('/' + __SMOKE_ID__ + '/game.sqlite3'), '测试库路径不正确');
    verified = true;
    await exercise();
    report = { passed: true, checkpoints };
  } catch (error) {
    report = { passed: false, checkpoints, reason: String(error).slice(0, 200), screen: document.body.innerText.slice(0, 240) };
  }
  try {
    if (verified) await sqlite({ op: 'slotPut', slot: { id: 'test-report', preview: report, data: { stores: {} } } });
  } finally { await invoke('finish_close'); }
}
void main();
