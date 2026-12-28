'use strict';
// 两个独立临时浏览器，真实本机 Worker。模型只返回预置测试正文。
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const output = name => resolve(__dirname, '../../../联机工具/验证记录/' + name + '.png');
const room = p => p.locator('[data-sheet="Multiplayer"]');
const label = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' }).first();
const composer = p => p.getByPlaceholder(/^在此输入你的行动/);
const errors = [];
const contexts = [];
const ai = [];
const privateMode = process.argv.includes('--private');
const dungeonMode = process.argv.includes('--dungeon');
const raidMode = process.argv.includes('--raid') || dungeonMode;
const resumeMode = process.argv.includes('--resume');
const exchange = process.argv.includes('--exchange') && require('./verify-exchange.cjs');
let gateway;
const pov = privateMode || process.argv.includes('--pov');
const target = '辨认信标的真伪';
const clue = '灯绳系着蓝结';
async function enter(browser, port, name) {
  const origin = 'http://127.0.0.1:' + port;
  const ctx = await browser.newContext({ locale: 'zh-CN', reducedMotion:'reduce', serviceWorkers:'block', viewport:{width:1360,height:880} });
  contexts.push(ctx);
  await ctx.addInitScript(({ origin, privateMode, raidMode }) => {
    if (location.origin !== origin || window !== top) return;
    if (location.port === '15751') Object.defineProperty(crypto, 'randomUUID', { value:undefined, writable:true });
    const api = { id:'text', name:'text', modelId:'text', enabled:true, apiKey:'local-test', baseUrl:origin+'/offline/v1', temperature:0.2, maxTokens:4096 };
    if (!localStorage.getItem('drpg-settings')) {
      localStorage.setItem('drpg-settings', JSON.stringify({version:2,state:{ apiRoutes:{text:['text']}, apiLibrary:[api],
        navGrouped:false, textStream:false, autoSaveEnabled:true, autoSaveEvery:1, smartEvolution:false, forceNarrativeThinking:false }}));
      localStorage.setItem('drpg-dice', JSON.stringify({ version:0,state:{settings:{autoMode:false}} }));
    }
    const WebSocketBase = WebSocket;
    window.WebSocket = class extends WebSocketBase {
      constructor(url, ...args) {
        if (!String(url).startsWith(location.port === '15751' ? 'ws://127.0.0.1:15751/' : 'ws://127.0.0.1:15750/')) throw Error('测试不允许外部连接');
        super(url,...args);
        if (String(url).includes('/api/multiplayer/rooms/')) {
          window.roomLink = this;
          this.addEventListener('message', ev => {
            if (ev.data === 'pong') return;
            const packet = JSON.parse(ev.data);
            if (packet.type === 'room_state') window.restoredRoom = packet.room.resumedFrom;
            if (raidMode && packet.type === 'combat_snapshot') window.raidBattle = packet.payload.battle;
            if (packet.type === 'world_snapshot') {
              if (!packet.replay) window.publishedTurn = packet.payload.turnId;
              else if (window.publishedTurn === packet.payload.turnId) window.refreshedTurn = packet.payload.turnId;
            }
            if (privateMode) {
              if (packet.type === 'room_state') {
                window.isPrivateRoom = packet.room.privatePov;
                window.lastCheck = packet.room.lastCheck;
              }
              if (packet.type === 'turn_updated') window.check = packet.turn?.check;
              if (packet.type === 'narrative_log') window.publicLog = packet.entries.map(row => row.content).join('\n');
              if (packet.type === 'pov_delivery') window.ownStory = packet.payload.text;
            }
            if (packet.type === 'pov_delivery') {
              if (packet.replay) window.restoredCount = (window.restoredCount || 0) + 1;
              else if (window.dropFinal) {
                window.dropFinal = false;
                ev.stopImmediatePropagation();
                this.close();
              }
            }
          });
        }
      }
    };
  }, {origin, privateMode, raidMode});
  let gen = 0;
  await ctx.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin && url.origin !== 'http://127.0.0.1:15750') return route.abort();
    if (req.method() === 'POST' && url.pathname.endsWith('/chat/completions')) {
      const {model, messages} = req.postDataJSON();
      const prompt = messages.map(m=>m.content).join('\n');
      let content = ++gen === 1 ? '风从海边吹来，你站在塔楼门口，灯塔逐渐亮起。' : '队伍在灯塔下会合，桥面浮起了蓝色的信标。';
      if (pov && prompt.includes('"outlines"')) {
        const seat = prompt.match(/· (S\w+)（沈舟）本回合行动/);
        assert.ok(seat,'分头名单应含来宾席');
        content = JSON.stringify({ outlines:{ HOST:'你在灯塔举起火把。', [seat[1]]:'你独自在桥上搜索。' } });
      } else if (pov && prompt.includes('需要你校对的正文')) {
        content = prompt.includes('需要你校对的正文（沈舟') ? '你在桥上找到一枚刻着飞鸟的银币，决定留给队友。' : '你在灯塔顶端举起火把，火光照亮桥面上的每一道刻痕。';
      }
      ai.push({name, prompt});
      return route.fulfill({ json:{model,choices:[{message:{role:'assistant',content},finish_reason:'stop'}]} });
    }
    return route.continue();
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(16000);
  p.on('pageerror', e => errors.push(e.message));
  p.on('dialog', d => d.accept());
  await p.goto(origin, { waitUntil:'domcontentloaded' });
  if (port === 15751) {
    await p.getByLabel('访问码').fill(gateway.pass);
    await label(p,'进入游戏').click();
    console.log('PASS 通过同源网关验证访问码，模拟非安全上下文');
  }
  await label(p,'开始游戏').click();
  const input = p.getByPlaceholder('主角姓名');
  try { await input.waitFor({timeout:3600}); } catch {await label(p,'开始游戏').click();}
  await input.fill(name);
  for (const stat of ['力量','敏捷','体质','智力']) await p.getByText(stat,{exact:true}).first().locator('..').locator('input').fill('10');
  await label(p,/下一步.*确认设定/).click();
  await label(p,/确认.*进入/).click();
  await p.getByText(/灯塔逐渐亮起/).first().waitFor();
  await composer(p).waitFor();
  await openRoom(p);
  await p.getByLabel('你的称呼').fill(name);
  return p;
}
async function openRoom(p) {
  await label(p,/联机/).click();
  await room(p).waitFor();
}
async function closePanel(p) { await room(p).locator('[data-sheet-close]').click(); await room(p).waitFor({state:'hidden'}); }
const formula = async p => (await room(p).locator('.mp-check-result').first().innerText()).replace(/\s+/g, '');
async function checkAndShare(host, guest) {
  for (const p of [host, guest]) assert.equal(await p.evaluate(() => window.isPrivateRoom), true);
  await label(room(host), '发起检定').click();
  const lead = room(host).getByLabel('主判角色');
  await lead.selectOption({index: 1});
  assert.match(await lead.locator('option:checked').innerText(), /沈舟/);
  await room(host).getByLabel('检定目标').fill(target);
  await host.setViewportSize({width:390,height:844});
  const fields = room(host).locator('.mp-check-fields');
  await fields.scrollIntoViewIfNeeded();
  assert.equal(await fields.evaluate(el=>el.scrollWidth>el.clientWidth+2),false);
  await host.screenshot({path:output('独立见闻-手机检定')});
  await host.setViewportSize({width:1360,height:880});
  await label(room(host), '邀请队友').click();
  await label(room(guest), '接受主判').click();
  await host.waitForFunction(() => window.check?.choices[window.check.lead] === 'lead');
  await label(room(host), '协助').click();
  await host.waitForFunction(() => window.check?.choices.HOST === 'help');
  await label(room(host), '掷骰').click();
  const [hostFormula, guestFormula] = await Promise.all([formula(host), formula(guest)]);
  assert.equal(guestFormula, hostFormula, '两端显示的联合检定公式不一致');
  const check = await host.evaluate(() => window.check);
  assert.deepEqual(check, await guest.evaluate(() => window.check));
  assert.equal(check.action, target);
  assert.equal(check.leadName, '沈舟');
  const { dice, chosen, total, helpers, success, edge } = check.result;
  assert.deepEqual(helpers, ['林远']);
  assert.equal(edge, 'adv');
  assert.equal(dice.length, 2);
  assert.equal(chosen, Math.max(...dice));
  assert.equal(total, chosen + check.modifier);
  assert.equal(success, chosen === 20 || (chosen !== 1 && total >= check.dc));
  assert.ok(hostFormula.includes(String(total)), '检定卡应显示服务器结算的总值');
  await room(guest).getByLabel('共享线索').fill(clue);
  await label(room(guest), '公开线索').click();
  await room(host).getByText(clue, {exact:false}).first().waitFor();
  await host.screenshot({ path:output('独立见闻-联合检定') });
  console.log('PASS 双端联合检定公式、来宾主判、房主协助和公开线索');
  return check;
}

async function checkPrivateStories(host, guest, check) {
  await Promise.all([
    host.getByText(/火光照亮桥面上的每一道刻痕/).first().waitFor(),
    guest.getByText(/飞鸟的银币/).first().waitFor(),
  ]);
  assert.equal(await host.getByText(/飞鸟的银币/).count(), 0, '房主正文不应展示来宾见闻');
  assert.equal(await guest.getByText(/火光照亮桥面上的每一道刻痕/).count(), 0, '来宾正文不应展示房主见闻');
  const delivery = await guest.evaluate(() => window.ownStory);
  assert.match(delivery, /飞鸟的银币/);
  assert.doesNotMatch(delivery, /火光照亮桥面上的每一道刻痕/);
  const { dice, total, success } = check.result;
  const request = ai.find(x => x.name === '林远' && x.prompt.includes('"outlines"'));
  assert.ok(request, '没有找到主控推演请求');
  for (const text of [target, clue, 'D20 [' + dice.join('、') + ']', '= ' + total, success ? '成功' : '失败']) {
    assert.ok(request.prompt.includes(text), '主控推演缺少本轮事实 ' + text);
  }
  await host.screenshot({ path:output('独立见闻-房主正文') });
  await guest.screenshot({ path:output('独立见闻-来宾正文') });
  console.log('PASS 主控大纲包含线索和实际裁决，双方各自只显示本人的终稿');
  await guest.waitForFunction(() => window.refreshedTurn === 1);
  assert.equal(await guest.getByText(/队伍纪要/).count(), 1);
  assert.equal(await guest.getByText(/飞鸟的银币/).count(), 1);
  console.log('PASS 结算后收到同回合的世界更新，纪要和个人正文均未重复');

  await guest.evaluate(() => window.roomLink.close());
  await guest.waitForFunction(() => window.lastCheck && window.publicLog && window.restoredCount === 1);
  const replay = await guest.evaluate(() => ({ check:window.lastCheck, log:window.publicLog }));
  assert.equal(replay.check.id, check.id);
  assert.deepEqual(replay.check.result, check.result);
  assert.match(replay.log, /队伍纪要/);
  assert.doesNotMatch(replay.log, /火光照亮桥面上的每一道刻痕|飞鸟的银币|沿桥面向东侦察|举起火把接应队友/);
  await guest.getByText(/队伍纪要/).first().waitFor();
  assert.equal(await guest.getByText(/飞鸟的银币/).count(), 1, '重连不得追加相同终稿');
  await openRoom(guest);
  await room(guest).getByText(/上轮检定/).first().waitFor();
  await guest.screenshot({ path:output('独立见闻-重连检定') });
  console.log('PASS 重连后保留上轮检定与队伍纪要，公开日志没有个人行动和见闻');
}

async function raidRescue(host, guest) {
  await label(room(host), /生成 BOSS/).click();
  await label(room(host), /开战/).click();
  const combat = p => p.locator('[data-sheet="Combat"]');
  const players = [host, guest];
  const names = await Promise.all(players.map(p => combat(p).locator('.cb-raid-warning b').innerText()));
  assert.equal(names[0], names[1], '两端重击预警不一致');
  assert.match(names[0], /林远|沈舟/);
  console.log('PASS 两端在第 1 轮同步点名', names[0]);
  const guard = names[0].includes('林远') ? guest : host;
  await Promise.all(players.map(async p => {
    const panel = combat(p);
    await panel.locator('.cb-go').waitFor();
    if (p === guard) {
      await label(panel, '选择代挡').click();
      await panel.locator('.cb-actions [data-kind="protect"][aria-pressed="true"]').waitFor();
      await p.screenshot({path:output('点名救援-选择代挡')});
    } else {
      const quick = label(panel, '选择防御');
      if (await quick.isVisible()) await quick.click();
      else await panel.locator('.cb-actions [data-kind="defend"]').click();
      await panel.locator('.cb-actions [data-kind="defend"][aria-pressed="true"]').waitFor();
    }
    await panel.locator('.cb-go').click();
  }));
  console.log('PASS 两个新角色分别确认防御和保护');
  const logs = await Promise.all(players.map(async p => {
    await p.waitForFunction(() => window.raidBattle?.log.some(e => e.text?.includes('挡下点名重击')));
    const strikes = await p.evaluate(() => window.raidBattle.log.filter(e => e.text?.includes('挡下点名重击')).map(e=>e.text));
    assert.equal(strikes.length,1);
    assert.match(strikes[0], /替 .* 挡下点名重击，防御减半，护盾吸收 \d+ 点，实际损失 \d+ 点生命/);
    return strikes[0];
  }));
  assert.equal(logs[0], logs[1]);
  assert.ok(logs[0].includes('替 ' + names[0]));
  await guest.screenshot({path:output('点名救援-战报')});
  assert.deepEqual(errors,[]);
  console.log('PASS 第 2 轮双端一致且仅扣血一次', logs[0]);
}

async function testResume(host, guest) {
  const records = async p => p.evaluate(() => JSON.parse(localStorage.getItem('drpg-mp-room-saves-v1:' + (location.port === '15751' ? location.origin : 'http://127.0.0.1:15750'))||'[]'));
  if (!await room(guest).isVisible()) await openRoom(guest);
  await label(room(host),'保存冒险').click();
  await room(host).getByText(/房间与房主进度已保存/).waitFor();
  await room(guest).getByText(/本人进度已保存/).waitFor();
  await room(host).getByText(/全队保存完成/).waitFor();
  const [book] = await records(host);
  assert.equal(book.turnId,2);
  assert.equal((await records(guest))[0].saveId,book.saveId);
  await host.screenshot({path:output('冒险存档-保存完成')});
  console.log('PASS 房间与两个本机进度均保存于第 2 回合');
  const guestRestore = guest.waitForEvent('load');
  await label(room(host),'关房').click();
  await guestRestore;
  await composer(guest).waitFor();
  await openRoom(guest);
  await label(room(guest),'续玩入队').click();
  await guest.getByText(/请让房主先恢复/).waitFor();
  await label(room(host),'恢复房间').click();
  await host.waitForFunction(id => window.restoredRoom === id, book.saveId);
  await openRoom(host);
  await room(host).getByText(/等待重连/).first().waitFor();
  await label(room(guest),'续玩入队').click();
  await guest.waitForFunction(id => window.restoredRoom === id, book.saveId);
  await openRoom(guest);
  for (const p of [host, guest]) {
    await room(p).getByText('角色卡已同步').waitFor();
    await room(p).getByText(/第 2 回合/).first().waitFor();
    assert.equal(await room(p).locator('.mp-member').count(), 2);
    if (privateMode) {
      assert.equal(await p.getByText(/飞鸟的银币/).count(),p === guest ? 1 : 0);
      assert.equal(await p.getByText(/火光照亮桥面上的每一道刻痕/).count(),p === host ? 1 : 0);
      await room(p).getByText(/上轮检定/).first().waitFor();
    } else assert.equal(await p.getByText(/桥面浮起了蓝色的信标/).count(),1);
  }
  await guest.screenshot({path:output('冒险存档-来宾归队')});
  console.log('PASS 重载页面后房主恢复原房、来宾回到原座位、同一段剧情未重复');
  await closePanel(guest);
  await composer(guest).fill('续玩后检查石桥');
  await composer(guest).press('Enter');
  await room(host).getByText('行动已确认',{exact:true}).waitFor();
  await closePanel(host);
  await composer(host).fill('续玩后举灯回应');
  await composer(host).press('Enter');
  await label(host,'查看房间和队伍进度').click();
  await room(host).getByText(/第 3 回合/).first().waitFor();
  await label(room(host),'关房').click();
  await label(room(host),'删除').click();
  await room(host).getByText('冒险续玩').waitFor({state:'hidden'});
  assert.equal((await records(host)).length,0);
  console.log('PASS 双端继续到第 3 回合，并删除测试房间存档');
}

async function main() {
  const browser = await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run','--disable-component-update']});
  try {
    if (resumeMode) gateway = await (await import('../../../联机工具/lan.mjs')).openGateway('127.0.0.1');
    const [host, guest] = await Promise.all([enter(browser,15748,'林远'), enter(browser,gateway ? 15751 : 15749,'沈舟')]);
    if (exchange) await exchange.seed(host,guest);
    await host.getByLabel('房间名').fill('雾港 · 灯塔守望');
    await host.getByText('仅限邀请码加入', {exact:false}).click();
    if (raidMode) await label(room(host), /组队讨伐/).click();
    if (pov && !privateMode) await host.getByText('分头三段式。', {exact:false}).click();
    if (privateMode) await room(host).getByRole('checkbox', {name:/独立见闻/}).check();
    await label(host,'建房并进入').click();
    const code = (await label(host,/复制码/).innerText()).match(/[A-Z0-9]{6}/)[0];
    await guest.getByLabel('邀请码',{exact:true}).fill(code);
    await label(room(guest),'加入').click();
    await room(host).getByText('角色卡已同步').waitFor();
    await room(guest).getByText('角色卡已同步').waitFor();
    console.log('PASS 建房、邀请码入房、未提交剧情先同步角色卡');
    if (dungeonMode || exchange) {
      await (exchange || require('./verify-dungeon.cjs'))(host,guest);
      assert.deepEqual(errors,[]);
      return;
    }
    if (raidMode) return await raidRescue(host, guest);
    if (!pov && !resumeMode) await host.screenshot({path:output('房主队伍')});
    await guest.setViewportSize({width:390,height:844});
    if (!pov && !resumeMode) await guest.screenshot({path:output('手机队伍')});
    assert.equal(await room(guest).evaluate(el=>el.scrollWidth>el.clientWidth+2),false);
    await guest.setViewportSize({width:1360,height:880});
    const check = privateMode && await checkAndShare(host, guest);
    await closePanel(guest);
    await composer(guest).fill('沿桥面向东侦察');
    await composer(guest).press('Enter');
    await room(host).getByText('行动已确认',{exact:true}).waitFor();
    await guest.waitForFunction(()=>document.querySelector('textarea[placeholder^="在此输入你的行动"]').value==='');
    await guest.evaluate(()=>window.roomLink.close());
    await room(host).getByText(/等待重连/).first().waitFor();
    if (!pov && !resumeMode) await host.screenshot({path:output('掉线保席')});
    await room(host).getByText('行动已确认',{exact:true}).waitFor();
    assert.equal(await room(host).locator('.mp-member').count(),2);
    console.log('PASS 回执清稿、掉线保席、原行动重连恢复');
    await closePanel(host);
    if (pov && !privateMode) await guest.evaluate(() => {window.dropFinal = true;});
    await composer(host).fill('举起火把接应队友');
    await composer(host).press('Enter');
    if (privateMode) {
      await checkPrivateStories(host, guest, check);
    } else if (pov) {
      await guest.waitForFunction(()=>window.restoredCount===1);
      await guest.getByText(/断线补回/).first().waitFor();
      await guest.getByText(/飞鸟的银币/).first().waitFor();
      await guest.evaluate(()=>window.roomLink.close());
      await guest.waitForFunction(()=>window.restoredCount===2);
      assert.equal(await guest.getByText(/断线补回/).count(),1);
      await guest.screenshot({path:output('分头补回')});
      console.log('PASS 分头个人终稿首次丢失后补回，再次重连不重复追加');
    } else {
      await guest.getByText(/桥面浮起了蓝色的信标/).first().waitFor();
      await guest.waitForFunction(() => window.refreshedTurn === 1);
      assert.equal(await guest.getByText(/桥面浮起了蓝色的信标/).count(),1);
      if (!resumeMode) await guest.screenshot({path:output('回合进度')});
    }
    await openRoom(host);
    await room(host).getByText(/第 2 回合/).first().waitFor();
    assert.ok(ai.some(entry=>entry.name==='林远' && entry.prompt.includes('沿桥面向东侦察') && entry.prompt.includes('举起火把接应队友')));
    console.log('PASS 房主合并行动、确认发布、来宾同步正文、自动开下一轮');
    if (resumeMode) {
      await testResume(host,guest);
      assert.deepEqual(errors,[]);
      return;
    }
    if (!pov) {
      await closePanel(host);
      await composer(host).fill('在岸边等候巡逻队');
      await composer(host).press('Enter');
      await label(host,'直接发送').waitFor();
      const before = ai.length;
      await guest.evaluate(()=>window.roomLink.close());
      await host.getByText('1 人断线保席中').waitFor();
      await host.getByText('队友已提交 0/1').waitFor();
      assert.equal(ai.length,before,'队友断线期间不能擅自开始生成');
      assert.equal(await label(host,'直接发送').isVisible(),true);
      await composer(guest).fill('用铜镜向岸边打信号');
      await composer(guest).press('Enter');
      await label(host,'查看房间和队伍进度').click();
      await room(host).getByText(/第 3 回合/).first().waitFor();
      assert.ok(ai.some(e=>e.prompt.includes('用铜镜向岸边打信号') && e.prompt.includes('在岸边等候巡逻队')));
      console.log('PASS 等待最后一位来宾时断线不跳轮，重连提交后只推进一轮');
    }
    await label(room(host),'关房').click();
    await host.getByLabel('你的称呼').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS 正常关房，无未处理浏览器异常');
  } catch (err) {
    for (const [i,ctx] of contexts.entries()) {
      const p=ctx.pages()[0];
      if (p && !p.isClosed()) {
        console.log(i, (await p.locator('body').innerText()).slice(-850));
        await p.screenshot({path:output((resumeMode ? '冒险存档-' : exchange ? '互借-' : dungeonMode ? '副本-' : raidMode ? '点名救援-' : privateMode ? '独立见闻-' : '')+'排查'+i)}).catch(()=>{});
      }
    }
    console.log('浏览器异常',errors);
    throw err;
  } finally { await browser.close(); await gateway?.close(); }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
