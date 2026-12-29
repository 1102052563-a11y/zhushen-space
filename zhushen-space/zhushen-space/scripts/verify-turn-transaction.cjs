'use strict';
// 从项目目录运行 node scripts/verify-turn-transaction.cjs。需要本机 Chrome 和 playwright-core。
// 使用新的浏览器上下文，所有模型响应均来自本地桩，禁止连接外网。
// 单独验证演化失败恢复可选 --evolution、--evolution-draft 或 --evolution-stale。
// --evolution-vitals 不调用额外模型，正文末尾的 HP/EP 面板会立即触发同步写入。
// --evolution-stop 让已停止的旧正文配图在下一轮才返回，同时校验新一轮仍能正常配图。
// --evolution-restart 清空对话后在同一页面新开一局，验证复用楼层编号时旧配图不会写进新局。
// 让副职业或宇宙最后返回可选 --evolution-subprof或 --evolution-cosmos。
// --long 单独运行 200 回合连续发送和最旧滚动备份回退测试。
// --reprocess 单独验证按楼层重算的取消、全部变量更新及回退。
// --review 单独验证回退点写入失败、再次提交和回退。
// --replay 核对带图片、正则和检定的行动在重算、重新生成和回退时的内容。
// --interrupt-save 在固定档、滚动档事务提交前分别刷新，检查补存和回退。
// --actors 验证 NPC 与势力两种调度策略、两类自动档和回退，以及停止后才返回的旧回复。
const { resolve, sep } = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { rerollInPlace } = require('./verify-reroll-ui.cjs');
const { decompressFromUTF16 } = require('lz-string');
const dist = resolve(__dirname, '../dist');
const bundle = process.env.ZS_TEST_BUNDLE ? resolve(process.env.ZS_TEST_BUNDLE) : dist;
const origin = 'https://local.test';
assert.ok(fs.existsSync(resolve(bundle, 'index.html')), '请先构建网页版本。');
const wait = ms => new Promise(r => setTimeout(r, ms));
const unpack = value => {
  if (!value)
    return {};
  const json = JSON.parse(value.startsWith('LZ') ? decompressFromUTF16(value.slice(2)) : value);
  return json.state ?? json;
};
function stats(stores) {
  const items = unpack(stores['drpg-items']), misc = unpack(stores['drpg-misc']);
  const player = unpack(stores['zhushen-save-v1']).player;
  const variables = unpack(stores['drpg-variables']).variables;
  const team = unpack(stores['drpg-team']), territory = unpack(stores['drpg-territory']);
  const professions = unpack(stores['drpg-characters']).characters?.B1?.subProfessions ?? [];
  const recipe = professions.find(p => p.name === '营地烹饪')?.recipes?.find(r => r.name === '冻原浓汤');
  const entities = unpack(stores['drpg-cosmos']).entities ?? [];
  const npc = unpack(stores['drpg-npc']).npcs?.C1;
  const faction = unpack(stores['drpg-faction']).factions?.F1;
  return { turn: misc.turnCount, hp: player?.hp, ep: player?.mp, coin: items.currency?.['乐园币'], probe: variables?.find(v => v.key === 'txnProbe')?.value,
    team: team.established ? team.name : '', territory: territory.name || '',
    actors: {
      npc: npc ? [npc.name, npc.status, ...(npc.items ?? []).map(item => item.name)] : [],
      faction: faction ? [faction.name, faction.goal] : [],
    },
    records: {
      subproftree: recipe?.progress,
      cosmos: entities.filter(e => e.name === '霜谷守望者' && e.lastEvolvedTurn === 2).length,
    } };
}
// 读取浏览器实际落盘的实时数据、对话、存档和回退点。
async function snapshot(page) {
  const data = await page.evaluate(async () => {
    async function rows(name, store) {
      if (!(await indexedDB.databases()).some(db => db.name === name))
        return [];
      return await new Promise((ok, fail) => {
        const request = indexedDB.open(name);
        request.onerror = () => fail(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(store)) {
            db.close();
            ok([]);
            return;
          }
          const q = db.transaction(store).objectStore(store).getAll();
          q.onsuccess = () => { db.close(); ok(q.result); };
          q.onerror = () => { db.close(); fail(q.error); };
        };
      });
    }
    const keys = ['drpg-items', 'drpg-misc', 'zhushen-save-v1', 'drpg-variables', 'drpg-team', 'drpg-territory'];
    if (window.__tx.records) keys.push('drpg-characters', 'drpg-cosmos');
    if (window.__tx.actors) keys.push('drpg-npc', 'drpg-faction');
    const read = stores => Object.fromEntries(keys.map(k => [k, stores[k]]));
    const messages = await rows('drpg-chat', 'messages');
    const chat = messages.map(m => [m.role, m.content?.slice(0, 12)]);
    const assistants = window.__tx.imageCalls && messages.filter(m => m.role === 'assistant');
    const images = assistants?.map(m => (m.images ?? []).map(img => img.prompt));
    const imageFloors = assistants?.map(m => m.id);
    const slots = (await rows('drpg-archive', 'slots')).map(slot => ({ id: slot.id, n: (slot.data?.history?.count ?? 0) + (slot.data?.messages?.length ?? 0), stores: read(slot.data?.stores || {}) }));
    const pending = JSON.parse(localStorage.getItem('drpg-unfinished-turn-v1') || 'null');
    return { stores: read(localStorage), chat, images, imageFloors, slots, pending, probe: window.__tx };
  });
  const slots = data.slots.map(({ id, n, stores }) => ({ id, n, ...stats(stores) }));
  return { ...stats(data.stores), chat: data.chat, images: data.images, imageFloors: data.imageFloors, pending: data.pending, probeTrace: data.probe,
    auto: slots.find(s => s.id === 'autosave'), undo: slots.find(s => s.id === 'undo-point'),
    rolls: slots.filter(s => s.id.startsWith('autosnap_')), others: slots.filter(s => !s.id.startsWith('autosnap_') && !['autosave', 'undo-point'].includes(s.id)).length };
}
function brief(s) {
  return { turn: s.turn, hp: s.hp, coin: s.coin, probe: s.probe, chat: s.chat.length, pending: s.pending?.phase || '-',
    records: s.probeTrace?.records ? s.records : undefined,
    actors: s.probeTrace?.actors ? s.actors : undefined,
    auto: s.auto?.turn, backup: s.rolls.map(x => x.turn), undo: s.undo?.turn, hit: s.probeTrace?.hits?.length };
}
async function until(page, test, ms = 18000) {
  const end = Date.now() + ms;
  let s;
  do {
    s = await snapshot(page);
    if (test(s))
      return s;
    await wait(170);
  } while (Date.now() < end);
  throw new Error('timeout ' + JSON.stringify(brief(s)));
}
const debit = 'currency.乐园币 -= 37\nhp.B1 -= 13\ntxnProbe = 73';
const action = '穿越积雪岗哨';
const nextDraft = '等队友回来再检查补给';
const newStory = '晨雾岗哨';

// 只替换隔离测试库里的回退点编号。对话、楼层和回合号仍完全匹配，用以验证跨分支保护。
async function replaceUndoId(page, restoreId) {
  return page.evaluate(restoreId => new Promise((ok, fail) => {
    const open = indexedDB.open('drpg-archive');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('slots', 'readwrite');
      let original;
      tx.oncomplete = () => { db.close(); ok(original); };
      tx.onabort = () => { db.close(); fail(tx.error || Error('无法更换回退点编号')); };
      const slots = tx.objectStore('slots');
      const request = slots.get('undo-point');
      request.onsuccess = () => {
        const slot = request.result;
        const point = JSON.parse(slot?.data?.stores?.__turnPointV1 || 'null');
        if (!point?.id || point.before !== 1) return tx.abort();
        original = point.id;
        slot.data.stores.__turnPointV1 = JSON.stringify({ ...point, id: restoreId ?? point.id + '-other' });
        slots.put(slot);
      };
    };
  }), restoreId);
}
const slowPhases = { 'evolution-subprof': 'subproftree', 'evolution-cosmos': 'cosmos' };
const recordReplies = {
  subproftree: '<upstore>\nbumpRecipe("B1",{"prof":"营地烹饪","name":"冻原浓汤","delta":7})\n</upstore>',
  cosmos: JSON.stringify({ entities: [{ name: '霜谷守望者', category: '文明', status: '稳固' }], eras: [] }),
};
const completedRecords = { subproftree: 7, cosmos: 1 };
function reply(n, opening, evolution) {
  // 演化场景的 HP 由主角阶段或正文面板提取负责，故障不会提前命中 <state>。
  const update = evolution ? 'currency.乐园币 -= 37\ntxnProbe = 73' : debit;
  const cooking = slowPhases[evolution] && n === 2 ? '我练习营地烹饪，为队友制作了冻原浓汤。' : '';
  return '积雪岗哨测试第' + n + '轮。侦察队记录了深夜的风向，随后一起沿小路撤回营地。' + cooking + '\n<state>\n' +
    (n === 1 ? 'currency.乐园币 += 500' + (opening ? '\n' + debit : '') : update) + '\n</state>';
}
async function main(browser, { opening = false, stream = false, manual = false, refresh = false, hp = false, keep = false, evolution = '', long = false, reprocess = false, review = false, replay = false, interruptedSave = false, actors = '' }) {
  const ctx = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block', viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  let step = 1, replies = 0, blocked = 0;
  const calls = { item: 0, player: 0 };
  const accepted = [];
  let releasePlayer;
  const playerGate = new Promise(resolve => { releasePlayer = resolve; });
  const lastPhase = slowPhases[evolution];
  const vitals = evolution === 'evolution-vitals';
  const restart = evolution === 'evolution-restart';
  const stopImages = evolution === 'evolution-stop' || restart;
  let panel = '';
  const recordCalls = { subproftree: 0, cosmos: 0 };
  let releaseLast, teamCalls = 0;
  const lastGate = new Promise(resolve => { releaseLast = resolve; });
  const actorCalls = [];
  const errors = [];
  if (long) await ctx.addInitScript(() => {
    if (window !== top) return;
    const commits = window.__committedTurns = { fixed: [], rolling: [] };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (slot, ...args) {
      const request = put.call(this, slot, ...args);
      if (this.name !== 'slots' || this.transaction.db.name !== 'drpg-archive') return request;
      const group = slot.id === 'autosave' ? commits.fixed : slot.id.startsWith('autosnap_') ? commits.rolling : undefined;
      if (group) {
        const last = slot.data.messages.at(-1);
        const record = [slot.preview.turn, last?.role, last?.content?.slice(0, 12)];
        this.transaction.addEventListener('complete', () => group.push(record), { once: true });
      }
      return request;
    };
  });
  // 所有外部请求均被拦截，联网字体不可用时仍应一次启动、一次读档。
  await ctx.addInitScript(() => {
    if (window === top) window.addEventListener('vite:preloadError', () => sessionStorage.setItem('test-preload-failure', '1'));
  });
  await ctx.addInitScript(({ origin, stream, evolution, records, stopImages, replay, actors }) => {
    if (location.origin !== origin || window.top !== window.self)
      return;
    if (!localStorage.getItem('drpg-settings')) {
      const ep = { id: 'mock', enabled: true, name: '本机测试', modelId: 'txn-offline', temperature: 0.2, topP: 1, maxTokens: 4096, baseUrl: origin + '/offline/openai/v1', apiKey: 'mock-only' };
      const apiLibrary = [ep], apiRoutes = { text: ['mock'] };
      if (actors) {
        for (const id of ['npc', 'faction']) {
          apiLibrary.push({ ...ep, id, modelId: 'txn-' + id });
          apiRoutes[id] = [id];
          const entries = [{ identifier: id, name: id, enabled: true, content: '核实岗哨记录' }];
          const settings = { enabled: true, frequency: 2, strategy: actors === 'B' ? 'B' : 'A', entries };
          localStorage.setItem('drpg-' + id + '-evo', JSON.stringify({ version: 0, state: { settings } }));
        }
      }
      if (stopImages) {
        apiLibrary.push({ ...ep, id: 'story', modelId: 'txn-story' });
        apiRoutes.image_story_llm = ['story'];
        localStorage.setItem('drpg-image-gen', JSON.stringify({ version: 0, state: {
          autoStory: true, storyImageCount: 2, storyService: 'openai',
          openai: { baseUrl: ep.baseUrl, apiKey: ep.apiKey, corsProxy: '' },
        } }));
      } else if (evolution && evolution !== 'evolution-vitals') {
        const phases = [['item', 'drpg-items'], ['player', 'drpg-player-evo']];
        if (evolution === 'evolution') phases.push(['team', 'drpg-team'], ['territory', 'drpg-territory']);
        if (records) phases.push(['cosmos', 'drpg-cosmos'], ['subproftree']);
        for (const [id, key] of phases) {
          apiLibrary.push({ ...ep, id, modelId: 'txn-' + id });
          apiRoutes[id] = [id];
          if (!key) continue;
          const entries = [{ identifier: id, name: id, enabled: true, content: '按本轮正文结算' }];
          const settings = { enabled: true, frequency: records && id === 'player' ? 1 : 2, entries };
          localStorage.setItem(key, JSON.stringify({ version: 0, state: { settings } }));
        }
      }
      const globalRegexScripts = [];
      const dice = replay ? { enabled: true, autoMode: true, diceReview: false, mode: 'd20',
        tabletop: true, tableManual: false, judgeMode: 'frontend' } : { autoMode: false };
      localStorage.setItem('drpg-dice', JSON.stringify({ version: 0, state: { settings: dice } }));
      if (replay) {
        for (const stage of ['markdownOnly', 'promptOnly']) {
          globalRegexScripts.push({ id: stage, scriptName: stage, findRegex: '探查山门', flags: 'g',
            replaceString: stage === 'promptOnly' ? '探查山门【提示】' : '探查山门【显示】',
            trimStrings: [], placement: [0], disabled: false, [stage]: true });
        }
      }
      // 这里按正文调用数验证重发与回退，自动索引与小总结另由 verify-memory-turn 计数。
      localStorage.setItem('drpg-settings', JSON.stringify({ version: 2, state: { apiLibrary, apiRoutes, storyConfig: { mode: 'local', autoSummary: false }, textStream: stream, forceNarrativeThinking: false, autoSaveEnabled: true, autoSaveEvery: 1, smartEvolution: false, ...(replay && { globalRegexScripts }) } }));
      localStorage.setItem('drpg-variables', JSON.stringify({ version: 0, state: { variables: [{ key: 'txnProbe', label: '测试探针', type: 'number', value: 0, min: 0, max: 100, showInStatusBar: true }] } }));
    }
    // 仅在指定数值第一次写入时失败，后续允许正常补偿与重试。
    const trace = window.__tx = { armed: false, hits: [], writes: [], records, actors };
    if (actors === 'stop') {
      // 只让这两个测试接口忽略中止信号，确认旧回复真正到达后仍不能写入。
      trace.actorRequests = [];
      const send = window.fetch.bind(window);
      window.fetch = async (url, init) => {
        if (url !== origin + '/offline/openai/v1/chat/completions') return send(url, init);
        const model = JSON.parse(init.body).model;
        if (!['txn-npc', 'txn-faction'].includes(model)) return send(url, init);
        const call = { model, aborted: false, returned: false };
        trace.actorRequests.push(call);
        init.signal?.addEventListener('abort', () => { call.aborted = true; }, { once: true });
        const response = await send(url, { ...init, signal: undefined });
        call.returned = true;
        return response;
      };
    }
    if (stopImages) {
      // 只对测试图片接口模拟无视中止的在途响应。第二张图及下一轮均立即正常返回。
      trace.imageCalls = [];
      const fetch = window.fetch.bind(window);
      window.fetch = async (url, init) => {
        if (url !== origin + '/offline/openai/v1/images/generations') return fetch(url, init);
        const call = { prompt: JSON.parse(init.body).prompt, aborted: false, returned: false };
        trace.imageCalls.push(call);
        if (trace.imageCalls.length === 1) {
          init.signal.addEventListener('abort', () => { call.aborted = true; }, { once: true });
          await new Promise(resolve => { window.__releaseImage = resolve; });
        }
        call.returned = true;
        return Response.json({ data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }] });
      };
    }
    const set = Storage.prototype.setItem;
    if (evolution === 'evolution-vitals') {
      // 只观察真实提交顺序，不延迟响应或写库。回退清表前应已呈现并提交过本轮助手消息。
      const isChat = store => store.name === 'messages' && store.transaction.db.name === 'drpg-chat';
      const marker = '积雪岗哨测试第2轮';
      const { put, clear } = IDBObjectStore.prototype;
      let committed = false;
      IDBObjectStore.prototype.put = function (row, ...rest) {
        if (isChat(this) && row.role === 'assistant' && row.content?.includes(marker))
          this.transaction.addEventListener('complete', () => { committed = true; }, { once: true });
        return put.call(this, row, ...rest);
      };
      IDBObjectStore.prototype.clear = function () {
        if (isChat(this) && trace.hits.length) {
          const visible = document.body.textContent.includes(marker);
          set.call(sessionStorage, 'test-before-restore', JSON.stringify({ visible, committed }));
        }
        return clear.call(this);
      };
    }
    Storage.prototype.setItem = function (k, value) {
      if (this === localStorage && (k === 'zhushen-save-v1' || k === 'drpg-variables')) {
        const o = JSON.parse(value);
        const n = k === 'zhushen-save-v1' ? o.player?.hp : o.state?.variables?.find(v => v.key === 'txnProbe')?.value;
        trace.writes.push([k === 'zhushen-save-v1' ? 'hp' : 'probe', n]);
        if (trace.writes.length > 30)
          trace.writes.shift();
        const match = trace.targetHp == null ? k === 'drpg-variables' && n === 73 : k === 'zhushen-save-v1' && n === trace.targetHp;
        if (trace.armed && match) {
          trace.armed = false;
          trace.hits.push({ key: k, value: n, hp: JSON.parse(localStorage.getItem('zhushen-save-v1') || '{}').player?.hp });
          if (evolution === 'evolution-vitals') {
            const vars = JSON.parse(localStorage.getItem('drpg-variables')).state.variables;
            trace.hits[0].probe = vars.find(v => v.key === 'txnProbe')?.value;
          }
          if (evolution) set.call(sessionStorage, 'test-evolution-hits', JSON.stringify(trace.hits));
          throw new DOMException('tx-test-one-write', 'QuotaExceededError');
        }
      }
      return set.call(this, k, value);
    };
  }, { origin, stream, evolution, records: !!lastPhase, stopImages, replay, actors });
  await ctx.routeWebSocket(/.*/, socket => socket.close());
  await ctx.route('**/*', async (route) => {
    const req = route.request(), u = new URL(req.url());
    if (u.origin !== origin) {
      blocked++;
      return route.abort('blockedbyclient');
    }
    if (req.method() === 'POST' && u.pathname.endsWith('/chat/completions')) {
      const reqBody = req.postDataJSON();
      const main = reqBody.model === 'txn-offline', n = step;
      if (main) {
        replies++;
        if (Boolean(reqBody.stream) !== stream)
          errors.push('stream mismatch');
      }
      let content = main ? reply(n, opening, evolution) : '[]';
      if (replay && main && replies === 3) {
        content = content.replace('积雪岗哨', newStory);
        await lastGate;
      }
      if (actors && main && n === 2) content = '霜谷斥候林榆浑身疲倦，带着雪地水壶赶到岗哨。白崖哨团下令守住山口。' + content;
      if (actors && ['txn-npc', 'txn-faction'].includes(reqBody.model)) {
        const prompt = reqBody.messages.map(m => m.content).join('\n');
        const which = reqBody.model === 'txn-npc' ? (prompt.includes('NPC 初始物资') ? 'kit' : 'npc') :
          actors === 'B' && prompt.includes('已知势力:') ? 'world' : 'faction';
        if (n === 2 && !prompt.includes(which === 'kit' ? '林榆' : '霜谷斥候林榆')) errors.push(which + ' 请求缺少本轮内容');
        actorCalls.push([n, which]);
        if (n === 2 && (actors === 'stop' || which === (actors === 'A' ? 'kit' : 'faction'))) await lastGate;
        if (which === 'world') {
          const actor = { id: 'F1', type: 'new', name: '白崖哨团' };
          content = JSON.stringify({ entries: n === 2 ? [actor] : [], exits: [] });
        } else if (which === 'kit') {
          content = JSON.stringify({ kits: [{ npcId: 'C1', storage: [{ name: '雪地水壶' }] }] });
        } else if (which === 'npc') {
          content = n !== 2 ? '<state/>' : '<think>例子 <upstore>add("C1",{"1":"未登场的人"})</upstore></think>\n' +
            '<upstore>\nadd("C1",{"1":"林榆|男","2":"一阶","4":"疲倦"})\n</upstore>';
        } else {
          content = '<upstore>\naddFaction("F1",{"name":"白崖哨团","goal":"守住山口"})\n</upstore>';
        }
      }
      if ((review || replay) && main) accepted.push(reqBody.messages);
      if (main && restart && n === 2) content = reply(1, false, evolution).replace('积雪岗哨', '新局雪山');
      if (stopImages && reqBody.model === 'txn-story') {
        const prompts = n === 1 ? ['旧岗哨', '旧营地'] : ['新岗哨'];
        content = prompts.map(prompt => `<image><anchor>积雪岗哨</anchor><prompt>${prompt}</prompt></image>`).join('\n');
      }
      if ((long || reprocess) && main && n > 1) content = `守望记录第${n}轮。队伍沿着山脊继续侦察，并记录本轮的天气与风向。`;
      if (main && n === 2 && vitals) content += panel;
      if (evolution && reqBody.model === 'txn-item') {
        calls.item++;
        content = '<state>\ncurrency.乐园币 -= 11\n</state>';
      }
      if (lastPhase && n === 1 && reqBody.model === 'txn-player') {
        // 首轮通过正常主角演化建立配方，次轮正文点名配方才触发副职业预筛。
        content = '<upstore>\naddRecipe("B1",{"prof":"营地烹饪","name":"冻原浓汤","progress":0})\n</upstore>';
      } else if (evolution && reqBody.model === 'txn-player') {
        calls.player++;
        if (calls.player === 1) await playerGate;
        content = '<state>\nhp.B1 -= 13\n</state>';
      }
      if (reqBody.model === 'txn-team') {
        if (++teamCalls === 2) await lastGate;
        content = '<upstore>\nestablishTeam({"name":"雪线"})\n</upstore>';
      }
      if (lastPhase) {
        const phase = Object.keys(recordReplies).find(id => reqBody.model === 'txn-' + id);
        if (phase) {
          if (++recordCalls[phase] === 2 && phase === lastPhase) await lastGate;
          content = recordReplies[phase];
        }
      }
      if (reqBody.model === 'txn-territory') content = '<upstore>\nunlockTerritory({"name":"山城"})\n</upstore>';
      const payload = { id: 'txn' + n, model: reqBody.model, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] };
      if (reqBody.stream)
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'data: ' + JSON.stringify({ ...payload, choices: [{ index: 0, delta: { content }, finish_reason: null }] }) + '\n\ndata: [DONE]\n\n' });
      return route.fulfill({ status: 200, json: payload });
    }
    const relative = '.' + decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname);
    if (req.method() === 'GET') {
      const dir = relative === './index.html' || relative.startsWith('./assets/') || relative.startsWith('./presets/') ? bundle : dist;
      const file = resolve(dir, relative);
      if (file.startsWith(dir + sep) && fs.existsSync(file) && fs.statSync(file).isFile())
        return route.fulfill({ path: file });
    }
    return route.fulfill({ status: 404, body: 'missing' });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12500);
  page.on('pageerror', e => errors.push(e.message.slice(0, 100)));
  page.on('dialog', d => d.accept());
  const button = name => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const composer = page.getByPlaceholder(/^在此输入你的行动/);
  const send = async () => { await composer.fill(action); await composer.press('Enter'); };
  const reload = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    const resume = button('返回当前对话');
    await resume.or(composer).first().waitFor({ state: 'visible' });
    if (await resume.isVisible())
      await resume.click();
    await composer.waitFor();
    await wait(800);
  };
  const settled = async (t) => until(page, s => s.turn === t && s.auto?.turn === t && s.rolls.some(r => r.turn === t) && s.chat.length === 2 * t, 24000);
  const condensed = s => [s.hp, s.coin, s.probe];
  const createCharacter = async name => {
    await button('开始游戏').click();
    try {
      await page.getByPlaceholder('主角姓名').waitFor({ timeout: 2400 });
    }
    catch {
      await button('开始游戏').evaluate(el => el.click());
    }
    await page.getByPlaceholder('主角姓名').fill(name);
    for (const label of ['力量', '敏捷', '体质', '智力'])
      await page.getByText(label, { exact: true }).first().locator('..').locator('input').fill('10');
    await button(/下一步.*确认设定/).click();
    if (opening)
      await page.evaluate(() => { window.__tx.armed = true; window.__tx.writes = []; });
    await button(/确认.*进入/).click();
  };
  try {
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    await button('开始游戏').waitFor();
    await wait(1100);
    await createCharacter('岗哨演练');
    if (opening) {
      await page.waitForFunction(() => window.__tx.hits.length === 1, null, { timeout: 14000 });
      await wait(1300);
      const fault = await snapshot(page), retry = button('重试开局');
      console.log('OPENING FAULT', JSON.stringify(brief(fault)), JSON.stringify(fault.probeTrace.hits));
      assert.deepEqual(fault.probeTrace.hits, [{ key: 'drpg-variables', value: 73, hp: 187 }]);
      const verifyEmpty = s => {
        assert.equal(s.turn, 1);
        assert.deepEqual(condensed(s), [200, 0, 0], 'opening HP, grant, debit and probe rolled back together');
        assert.equal(s.pending?.turn, 1);
        assert.equal(s.pending?.phase, 'generation');
        assert.equal(s.auto, undefined);
        assert.equal(s.undo, undefined);
        assert.equal(s.rolls.length, 0);
        assert.equal(s.chat.filter(r => r[0] === 'user').length, 1, 'one opening action');
        assert.equal(replies, 1);
      };
      verifyEmpty(fault);
      await retry.waitFor();
      if (refresh) {
        await reload();
        await retry.waitFor();
        const reloaded = await snapshot(page);
        verifyEmpty(reloaded);
        console.log('OPENING RELOAD', JSON.stringify(brief(reloaded)));
      }
      await retry.click();
      const ok = await settled(1);
      assert.deepEqual(condensed(ok), [187, 463, 73], 'opening grant and debit both applied exactly once');
      assert.deepEqual(condensed(ok.auto), condensed(ok));
      assert.deepEqual(ok.rolls.map(x => x.turn), [1]);
      assert.deepEqual(condensed(ok.rolls[0]), condensed(ok));
      assert.equal(ok.undo, undefined);
      assert.deepEqual(ok.chat.map(r => r[0]), ['user', 'assistant']);
      assert.deepEqual(ok.chat[0], fault.chat[0]);
      assert.ok(!ok.pending);
      assert.equal(replies, 2);
      await retry.waitFor({ state: 'hidden' });
      console.log('OPENING RETRY', JSON.stringify(brief(ok)));
      assert.deepEqual(errors, []);
      return;
    }
    const first = await settled(1);
    console.log('T1', JSON.stringify(brief(first)));
    assert.ok(first.hp > 20 && first.coin >= 500, 'round 1 funding');
    assert.deepEqual(condensed(first.auto), condensed(first));
    assert.equal(first.probe, 0);
    assert.equal(replies, 1);
    if (actors) {
      const target = { npc: ['林榆', '疲倦', '雪地水壶'], faction: ['白崖哨团', '守住山口'] };
      assert.deepEqual(first.actors, { npc: [], faction: [] });
      const callsFor = turn => actorCalls.filter(([t]) => t === turn).map(([, phase]) => phase);
      assert.deepEqual(callsFor(1).sort(), actors === 'B' ? ['npc', 'world'] : []);
      step = 2;
      await send();
      if (actors === 'stop') {
        try {
          await until(page, () => callsFor(2).length >= 2);
          assert.deepEqual(callsFor(2).sort(), ['faction', 'npc']);
          await page.locator('button[title^="停止正在进行的全部变量"]').click();
          await page.waitForFunction(() => window.__tx.actorRequests.length === 2 &&
            window.__tx.actorRequests.every(r => r.aborted && !r.returned));
        } finally { releaseLast(); }
        const cancel = button('撤销本次行动');
        await cancel.waitFor();
        const stopped = await until(page, s => s.probeTrace.actorRequests.every(r => r.returned));
        assert.deepEqual(stopped.actors, first.actors);
        assert.deepEqual(stopped.auto, first.auto);
        assert.deepEqual(stopped.rolls, first.rolls);
        assert.equal(stopped.pending?.turn, 2);
        assert.deepEqual(callsFor(2).sort(), ['faction', 'npc'], '迟到的 NPC 回复不能触发后续物资请求');
        await cancel.click();
      } else {
        const held = actors === 'A' ? 'kit' : 'faction';
        try {
          const waiting = await until(page, s => callsFor(2).includes(held) &&
            (actors === 'A' ? s.actors.faction[1] === target.faction[1] : s.actors.npc[2] === target.npc[2]));
          assert.deepEqual(waiting.auto, first.auto);
          assert.deepEqual(waiting.rolls, first.rolls);
          assert.deepEqual(waiting.undo.actors, first.actors);
          assert.notDeepEqual(waiting.actors, target);
        } finally { releaseLast(); }
        const second = await settled(2);
        const phases = callsFor(2);
        assert.deepEqual([...phases].sort(), actors === 'B' ? ['faction', 'kit', 'npc', 'world'] : ['faction', 'kit', 'npc']);
        assert.ok(phases.indexOf('npc') < phases.indexOf('kit'));
        if (actors === 'B') {
          assert.ok(phases.indexOf('world') < phases.indexOf('faction'));
        }
        assert.deepEqual(second.actors, target);
        assert.deepEqual(second.auto.actors, target);
        assert.deepEqual(second.rolls.find(r => r.turn === 2).actors, target);
        assert.deepEqual(second.undo.actors, first.actors);
        assert.equal(second.undo.turn, 1);
        await button(/回退上一回合/).click();
      }
      await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button('确定').click()]);
      await composer.waitFor();
      const back = await until(page, s => s.turn === 1 && s.chat.length === 2);
      assert.deepEqual(back.actors, first.actors);
      assert.deepEqual(back.chat, first.chat);
      assert.deepEqual(condensed(back), condensed(first));
      assert.equal(replies, 2);
      assert.deepEqual(errors, []);
      console.log('ACTORS', actors, JSON.stringify(actorCalls), '2 → 1');
      return;
    }
    if (interruptedSave) {
      // 把真实的第 2 回合存档停在 put 已成功、事务尚未提交的窗口。刷新前不读 slots，避免被写锁阻塞。
      const key = 'drpg-turn-save-failure-v1';
      const marker = () => page.evaluate(k => JSON.parse(localStorage.getItem(k) || sessionStorage.getItem(k)), key);
      await page.evaluate(target => {
        const put = IDBObjectStore.prototype.put;
        const trace = window.__saveInterrupt = { attempts: [], committed: [] };
        IDBObjectStore.prototype.put = function (slot, ...args) {
          const req = put.call(this, slot, ...args);
          if (this.name !== 'slots' || this.transaction.db.name !== 'drpg-archive' || slot?.preview?.turn !== 2) return req;
          const id = slot.id;
          const rolling = id.startsWith('autosnap_');
          if (!rolling && id !== 'autosave') return req;
          trace.attempts.push(id);
          const tx = this.transaction;
          tx.addEventListener('complete', () => trace.committed.push(id), { once: true });
          if (target === (rolling ? 'autosnap' : 'autosave')) {
            // 页面离开才中止，不能让自动补偿在刷新前先完成。
            window.addEventListener('pagehide', () => tx.abort(), { once: true });
            const hold = () => { trace.held = id; this.getKey(id).onsuccess = hold; };
            req.addEventListener('success', hold, { once: true });
          }
          return req;
        };
      }, interruptedSave);
      step = 2;
      await send();
      let trace, before;
      try {
        await page.waitForFunction(() => window.__saveInterrupt.held && window.__saveInterrupt.attempts.length >= 2);
        trace = await page.evaluate(() => window.__saveInterrupt);
        before = await marker();
      } finally {
        await reload();
      }
      const id = trace.attempts.find(x => x.startsWith('autosnap_'));
      assert.match(id, /^autosnap_\d+$/);
      assert.equal(trace.held, interruptedSave === 'autosnap' ? id : 'autosave');
      assert.equal(trace.attempts.length, 2);
      assert.ok(!trace.committed.includes(trace.held));
      assert.equal(before?.turn, 2, '事务提交前应已有第 2 回合的恢复记录');
      assert.equal(before.snapshotId, id, '恢复记录应使用实际尝试的滚动档编号');
      assert.deepEqual(await marker(), before);
      const retry = button('重试存档');
      await retry.waitFor();
      const partial = await snapshot(page);
      assert.equal(partial.turn, 2);
      assert.equal(partial.chat.length, 4);
      assert.deepEqual(partial.chat.slice(0, 2), first.chat);
      assert.deepEqual(partial.chat[2], ['user', action]);
      assert.deepEqual(condensed(partial), [first.hp - 13, first.coin - 37, 73]);
      assert.equal(partial.undo?.turn, 1);
      assert.deepEqual(condensed(partial.undo), condensed(first));
      assert.ok(!partial.pending);
      assert.equal(replies, 2, '刷新不能重发正文');
      if (interruptedSave === 'autosnap') assert.deepEqual(partial.rolls, first.rolls);
      else assert.deepEqual(partial.auto, first.auto);
      // 先提交的槽可能已成功。重试必须覆盖同一编号，不能多生成一份备份。
      if (trace.committed.includes('autosave')) assert.equal(partial.auto?.turn, 2);
      if (trace.committed.includes(id)) assert.equal(partial.rolls.find(r => r.id === id)?.turn, 2);
      if (await composer.isEditable()) {
        await composer.fill(nextDraft);
        await composer.press('Enter');
        await wait(350);
        assert.equal(await composer.inputValue(), nextDraft);
        assert.deepEqual((await snapshot(page)).undo, partial.undo);
        assert.equal(replies, 2, '待补存时不能跳过第 2 回合');
      }
      await retry.click();
      await retry.waitFor({ state: 'hidden' });
      const second = await settled(2);
      assert.equal(await marker(), null);
      assert.deepEqual(second.chat, partial.chat);
      assert.deepEqual(second.undo, partial.undo);
      assert.deepEqual(second.rolls.map(r => r.turn), [1, 2]);
      assert.equal(second.rolls[1].id, id);
      for (const slot of [second.auto, second.rolls[1]]) {
        assert.equal(slot.n, 4);
        assert.deepEqual(condensed(slot), condensed(partial));
      }
      assert.equal(replies, 2);
      step = 3;
      await composer.fill(nextDraft);
      await composer.press('Enter');
      const third = await settled(3);
      assert.deepEqual(third.rolls.map(r => r.turn), [1, 2, 3]);
      assert.equal(third.rolls[1].id, id);
      assert.equal(third.undo?.turn, 2);
      assert.equal(third.undo.n, 4);
      assert.deepEqual(condensed(third.undo), condensed(partial));
      await button(/回退上一回合/).click();
      await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button('确定').click()]);
      await composer.waitFor();
      const back = await until(page, s => s.turn === 2 && s.chat.length === 4);
      assert.deepEqual(back.chat, partial.chat);
      assert.deepEqual(condensed(back), condensed(partial));
      assert.equal(await marker(), null);
      assert.equal(replies, 3);
      assert.deepEqual(errors, []);
      console.log('INTERRUPTED', interruptedSave, JSON.stringify(brief(partial)), '→', id, '→ 3 → 2');
      return;
    }
    if (replay) {
      const text = '探查山门 🎲[力量:普通]';
      // 通过输入框实际粘贴图片，检查压缩后的附件在对话和请求中保持一致。
      await composer.evaluate(async el => {
        const canvas = document.createElement('canvas');
        canvas.width = 12;
        canvas.height = 8;
        canvas.getContext('2d').fillRect(0, 0, 6, 4);
        const blob = await new Promise(resolve => canvas.toBlob(resolve));
        const data = new DataTransfer();
        data.items.add(new File([blob], 'gate.png', { type: 'image/png' }));
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await page.locator('button[title="移除这张图片"]').waitFor();
      const player = () => page.evaluate(async () => {
        const read = req => new Promise((ok, fail) => {
          req.onsuccess = () => ok(req.result);
          req.onerror = () => fail(req.error);
        });
        const db = await read(indexedDB.open('drpg-chat'));
        try {
          const tx = db.transaction(['messages', 'messageImages']);
          const rows = await read(tx.objectStore('messages').getAll());
          const user = rows.filter(row => row.role === 'user').at(-1);
          const files = await read(tx.objectStore('messageImages').get(user.id));
          // 重放经 JSON 暂存，可选属性中的 undefined 不属于持久化内容。
          return JSON.parse(JSON.stringify({ content: user.content, raw: user.raw, dice: user.dice, diceBlock: user.diceBlock, files }));
        } finally { db.close(); }
      });
      const checkRequest = row => {
        assert.equal(row.raw, text);
        assert.equal(row.content, text.replace('山门', '山门【显示】'));
        assert.equal(row.dice?.length, 1, '本轮应有一张检定卡');
        const { result, draws } = row.dice[0].table;
        assert.equal(result.skill, '调查');
        assert.equal(draws.length, 1);
        assert.equal(draws[0].sides, 20);
        assert.deepEqual(result.dice, [draws[0].value]);
        assert.ok(row.diceBlock.includes(draws[0].label + '=' + draws[0].value + '\n'));
        const parts = accepted.at(-1).findLast(m => m.role === 'user').content;
        assert.ok(Array.isArray(parts), '模型应收到图片');
        const prompt = parts.find(p => p.type === 'text').text;
        assert.ok(prompt.includes('探查山门【提示】'));
        assert.ok(!prompt.includes('【显示】') && !prompt.includes('【提示】【提示】'));
        assert.equal(prompt.split('<检定结果>').length - 1, 1);
        assert.ok(prompt.includes(row.diceBlock), '注入内容与楼层保存的判定一致');
        const images = parts.filter(p => p.type === 'image_url');
        assert.equal(images.length, 1);
        assert.deepEqual(row.files, [['inputImages', 0, images[0].image_url.url]]);
      };
      step = 2;
      await composer.fill(text);
      await composer.press('Enter');
      const second = await settled(2);
      const original = await player();
      checkRequest(original);
      await composer.fill(nextDraft);
      await button(/重算变量$/).click();
      await button(/全部变量/).click();
      await rerollInPlace(composer, button('确定'), () => until(page, s => s.rolls.length > second.rolls.length &&
        s.turn === 2 && s.chat.length === 4 && !s.pending && s.auto?.turn === 2));
      assert.equal(replies, 2, '仅重算变量不能重新生成正文');
      assert.equal(await composer.inputValue(), nextDraft, '重算变量时保留未发送的草稿');
      assert.deepEqual(await player(), original, '仅重算变量应原样保留展示、原文、检定和附件');
      await button('⟳ 重新生成正文').click();
      const request = page.waitForRequest(r => r.method() === 'POST' && r.postDataJSON().model === 'txn-offline');
      await rerollInPlace(composer, button('确定'), async () => {
        await request;
        const latest = page.locator('.last_mes .narrative-content');
        assert.match(await latest.innerText(), /积雪岗哨测试第2轮/, '等待新回复时应保留原正文');
        releaseLast();
        await until(page, s => replies === 3 && s.turn === 2 && !s.pending && s.chat.length === 4 &&
          s.chat[3][1].includes(newStory) && s.auto?.turn === 2);
        assert.ok((await latest.innerText()).includes(newStory), '末楼应原位显示新正文');
      }, newStory);
      const replayed = await player();
      checkRequest(replayed);
      assert.equal(await composer.inputValue(), nextDraft, '重新生成正文时保留未发送的草稿');
      assert.deepEqual(replayed, original, '重新生成正文复用原检定、骰点、显示、原文和附件');
      const point = await replaceUndoId(page);
      await button(/回退上一回合/).click();
      await button('确定').click();
      await page.getByText(/回退点已变化或不属于上一回合/).first().waitFor();
      assert.deepEqual(await player(), replayed, '同轮另一分支不能替换原对话');
      assert.equal((await snapshot(page)).turn, 2);
      await replaceUndoId(page, point);
      await button(/回退上一回合/).click();
      await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button('确定').click()]);
      await composer.waitFor();
      const back = await until(page, s => s.turn === 1 && s.chat.length === 2);
      assert.deepEqual(back.chat, first.chat);
      assert.deepEqual(condensed(back), condensed(first));
      assert.equal(replies, 3);
      assert.deepEqual(errors, []);
      console.log('REPLAY OK', 'T2 重算 → 原行动重发 → T1', replies);
      return;
    }
    if (review) {
      const submit = async text => {
        await composer.fill(text);
        await composer.press('Enter');
      };
      step = 2;
      await submit(action);
      const second = await settled(2);
      assert.equal(second.undo?.turn, 1);
      assert.equal(second.undo.n, 2);
      const unchanged = async () => {
        const saved = await snapshot(page);
        assert.equal(saved.turn, 2);
        assert.deepEqual(saved.chat, second.chat);
        assert.deepEqual(saved.undo, second.undo);
        assert.deepEqual(saved.rolls, second.rolls);
        assert.deepEqual(saved.auto, second.auto);
        assert.ok(!saved.pending);
        assert.equal(replies, 2);
      };
      step = 3;
      // 仅让隔离测试档里下一次保存回退点失败，验证提交失败不会丢失草稿或误发正文。
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, ...args) {
          if (this.name === 'slots' && value?.id === 'undo-point') {
            IDBObjectStore.prototype.put = put;
            throw new DOMException('模拟回退点空间不足', 'QuotaExceededError');
          }
          return put.call(this, value, ...args);
        };
      });
      await submit(nextDraft);
      await page.getByText(/未能保存回退点/).first().waitFor();
      assert.equal(await composer.inputValue(), nextDraft);
      await unchanged();

      // 在真实 IndexedDB 事务中重复排队只读请求，直到测试放行，确保检查的是实际写入窗口。
      const stopAll = page.locator('button[title^="停止正在进行的全部变量"]');
      await button('⟳ 重新生成正文').waitFor();
      await stopAll.waitFor({ state: 'detached' });
      assert.equal(await stopAll.count(), 0, '闲置时不提供停止后台更新按钮');
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, ...args) {
          const result = put.call(this, value, ...args);
          if (this.name === 'slots' && value?.id === 'undo-point') {
            IDBObjectStore.prototype.put = put;
            let waiting = true;
            window.__releasePoint = () => { waiting = false; };
            const hold = () => {
              if (waiting) this.getKey('undo-point').onsuccess = hold;
            };
            hold();
          }
          return result;
        };
      });
      await submit(nextDraft);
      try {
        await page.waitForFunction(() => !!window.__releasePoint);
        await page.getByText('保存回退点中…', { exact: true }).waitFor();
        assert.equal(await stopAll.count(), 0, '写入回退点期间不能在操作栏停止提交');
        assert.equal(replies, 2, '回退点未完成时不能提前发送');
      } finally {
        await page.evaluate(() => window.__releasePoint?.());
      }
      const third = await settled(3);
      await button('⟳ 重新生成正文').waitFor();
      await stopAll.waitFor({ state: 'detached' });
      assert.equal(await stopAll.count(), 0, '闲置时不提供停止后台更新按钮');
      assert.equal(replies, 3);
      assert.equal(JSON.stringify(accepted.at(-1)).split(nextDraft).length - 1, 1, '本轮输入只出现一次');
      assert.deepEqual(third.chat.slice(0, 4), second.chat);
      assert.deepEqual(third.chat[4], ['user', nextDraft]);
      assert.equal(third.undo?.turn, 2);
      assert.equal(third.undo.n, 4);
      await button(/回退上一回合/).click();
      await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button('确定').click()]);
      await composer.waitFor();
      const back = await until(page, s => s.turn === 2 && s.chat.length === 4);
      assert.deepEqual(back.chat, second.chat);
      assert.deepEqual(condensed(back), condensed(second));
      assert.equal(replies, 3);
      assert.deepEqual(errors, []);
      console.log('REVIEW', JSON.stringify({ replies, before: second.undo.turn, after: third.undo.turn }), '3 → 2');
      return;
    }
    if (stopImages) {
      // 正文已入自动档，后台配图仍在请求中。确认停止信号确实到达旧任务。
      const running = await until(page, s => s.probeTrace.imageCalls.length > 0);
      assert.deepEqual(running.images, [[]]);
      assert.deepEqual(running.probeTrace.imageCalls, [{ prompt: '旧岗哨', aborted: false, returned: false }]);
      step = 2;
      if (restart) {
        // 清空只删对话，同页新开一局才会让楼层编号从头开始。不要刷新或手动停止任务。
        await button('清空对话').click();
        await button('确认清空').click();
        await until(page, s => !s.chat.length && s.others > first.others);
        await button(/主界面/).click();
        await createCharacter('雪山演练');
      } else {
        await page.locator('button[title^="停止正在进行的全部变量"]').click();
        await page.getByText('已停止所有变量生成').first().waitFor();
        const stopped = await snapshot(page);
        assert.deepEqual(stopped.probeTrace.imageCalls, [{ prompt: '旧岗哨', aborted: true, returned: false }]);
        await send();
      }
      // 先发新回合再放行旧响应，防止仅靠全局“已停止”布尔值误放过迟到的旧任务。
      const done = await settled(restart ? 1 : 2);
      if (restart) {
        assert.match(done.chat[1][1], /^新局雪山测试第1轮/);
        assert.deepEqual(done.imageFloors, first.imageFloors, '新旧两局应实际复用同一个助手消息编号');
      }
      await page.evaluate(async () => {
        window.__releaseImage();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const resumed = await until(page, s => s.probeTrace.imageCalls[0].returned && s.images.at(-1)?.includes('新岗哨'));
      await reload();
      const stable = await snapshot(page);
      console.log('BACKGROUND', JSON.stringify(resumed.probeTrace.imageCalls), stable.imageFloors, JSON.stringify(stable.images));
      assert.deepEqual(stable.images, restart ? [['新岗哨']] : [[], ['新岗哨']], '旧任务不能写入配图，新任务应正常入库');
      assert.deepEqual(resumed.probeTrace.imageCalls.map(call => call.prompt), ['旧岗哨', '新岗哨'], '不能继续生成旧批次的第二张图');
      assert.deepEqual(stable.chat, done.chat);
      assert.deepEqual(stable.auto, done.auto);
      assert.deepEqual(stable.rolls, done.rolls);
      assert.ok(!stable.pending);
      assert.equal(replies, 2);
      assert.deepEqual(errors, []);
      return;
    }
    if (long || reprocess) {
      const rounds = reprocess ? 4 : 200;
      // 正文显示后立即发下一条。逐回合核对实际写入的历史，不人为等待自动存档。
      for (step = 2; step <= rounds; step++) {
        await composer.fill('行动记录' + step);
        await composer.press('Enter');
        await page.getByText(new RegExp('守望记录第' + step + '轮')).first().waitFor();
        // 流式占位楼已占用末楼编号，等正式内容写回对话库。此处仍不等待自动存档。
        const state = await until(page, s => s.turn === step && s.chat.length === step * 2 &&
          s.chat.at(-1)[1]?.startsWith('守望记录第' + step + '轮'));
        assert.deepEqual(state.chat.at(-2), ['user', '行动记录' + step]);
        assert.ok(state.chat.at(-1)[1].startsWith('守望记录第' + step + '轮'));
      }
      const final = await settled(rounds);
      if (long) {
        const commits = await page.evaluate(() => window.__committedTurns);
        for (const [name, saved] of Object.entries(commits)) {
          assert.deepEqual(saved.map(entry => entry[0]), Array.from({ length: rounds }, (_, i) => i + 1),
            name + ' 所有回合必须逐个提交，不能跳过、倒序或重复');
          for (const [turn, role, content] of saved) {
            assert.equal(role, 'assistant');
            if (turn > 1) assert.ok(content.startsWith('守望记录第' + turn + '轮'), name + ' 收到未完成正文 ' + turn);
          }
        }
        console.log('COMMITTED', commits.fixed.length, commits.rolling.length);
      }
      const kept = Math.min(rounds, 15);
      assert.deepEqual(final.rolls.map(s => s.turn).sort((a, b) => a - b), Array.from({ length: kept }, (_, i) => rounds - kept + 1 + i));
      for (const slot of final.rolls) assert.equal(slot.n, slot.turn * 2);
      const restore = async label => {
        await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button(label).click()]);
        await composer.waitFor();
      };
      if (reprocess) {
        await button(/重算变量$/).click();
        await button(/主角属性/).click();
        const dialog = page.getByRole('dialog', { name: /按楼层更新.*主角属性/ });
        assert.equal(await dialog.getByLabel('起始正文楼层').inputValue(), '4');
        assert.equal(await dialog.getByLabel('结束正文楼层').inputValue(), '4');
        await dialog.getByRole('button', { name: '全部楼层' }).click();
        await dialog.getByLabel('每批楼层数').fill('2');
        await dialog.getByText('本次更新 2 次').waitFor();
        await dialog.getByLabel('额外提示词').fill('核对本次范围');
        await dialog.getByRole('button', { name: '取消' }).click();
        await dialog.waitFor({ state: 'hidden' });
        const cancelled = await snapshot(page);
        assert.deepEqual(cancelled.rolls, final.rolls);
        assert.deepEqual(cancelled.chat, final.chat);
        await button(/全部变量/).click();
        const updated = await rerollInPlace(composer, button('确定'),
          () => until(page, s => s.turn === 4 && s.rolls.length === 5 && !s.pending));
        assert.deepEqual(updated.chat, final.chat);
        assert.equal(updated.undo?.turn, 3);
        assert.equal(updated.undo.n, 6);
        await button(/回退上一回合/).click();
        await restore('确定');
        const back = await until(page, s => s.turn === 3 && s.chat.length === 6);
        assert.deepEqual(back.chat, final.chat.slice(0, 6));
        assert.equal(await button(/回退上一回合/).isDisabled(), true);
        assert.equal(replies, rounds);
        assert.deepEqual(errors, []);
        console.log('REPROCESS', JSON.stringify(brief(updated)), '4 → 3');
        return;
      }
      await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
      await button(/🛟.*自动备份|🛟.*快照/).click();
      const row = page.getByText(/^回合 186 /).filter({ visible: true }).locator('../..')
        .filter({ has: page.getByRole('button', { name: '回滚', exact: true }) }).first();
      await row.getByRole('button', { name: '回滚', exact: true }).click();
      await restore('确认');
      const oldest = await until(page, s => s.turn === 186 && s.chat.length === 372);
      assert.deepEqual(oldest.chat, final.chat.slice(0, 372));
      assert.equal(oldest.undo.turn, 185);
      await button(/回退上一回合/).click();
      await restore('确定');
      const back = await until(page, s => s.turn === 185 && s.chat.length === 370);
      assert.deepEqual(back.chat, final.chat.slice(0, 370));
      assert.equal(replies, 200);
      assert.equal(await page.evaluate(() => sessionStorage.getItem('test-preload-failure')), null);
      assert.deepEqual(errors, []);
      console.log('LONG', JSON.stringify(brief(final)), '186 → 185');
      return;
    }
    step = 2;
    const groups = evolution === 'evolution';
    let partial;
    if (vitals) {
      // 没有并发模型等待。发出行动前就设好故障点和重载监听，覆盖 React 尚未提交正文时的恢复。
      assert.ok(first.ep > 7);
      panel = `\n主角：当前HP：${first.hp - 13}/${first.hp}，当前EP：${first.ep - 7}/${first.ep}`;
      await page.evaluate(targetHp => { window.__tx.targetHp = targetHp; window.__tx.armed = true; }, first.hp - 13);
      await Promise.all([page.waitForEvent('domcontentloaded', { timeout: 16000 }), send()]);
    } else if (evolution) {
      assert.deepEqual(calls, { item: 0, player: 0 }, '首轮不执行次轮的扣费与扣血');
      if (lastPhase) {
        assert.deepEqual(first.records, { subproftree: 0, cosmos: 0 });
        assert.deepEqual(first.auto.records, first.records);
      }
      await send();
      // 等到正文和物品两次扣费都已写入，才放行并发的主角请求，避免依赖响应速度。
      partial = await until(page, s => s.chat.length === 4 && s.coin === first.coin - 48 &&
        s.probe === 73 && calls.player === 1 && calls.item === 1 &&
        (!groups || (s.team === '雪线' && s.territory === '山城')) &&
        (!lastPhase || Object.keys(completedRecords).every(key => s.records[key] === completedRecords[key])));
      assert.deepEqual(condensed(partial), [first.hp, first.coin - 48, 73]);
      assert.match(partial.chat[3][1], /积雪岗哨测试第2轮/);
      assert.deepEqual(partial.auto, first.auto);
      assert.deepEqual(partial.rolls, first.rolls);
      assert.deepEqual(condensed(partial.undo), condensed(first));
      console.log('EVOLUTION PARTIAL', JSON.stringify(brief(partial)));
      if (evolution === 'evolution-draft') await composer.fill(nextDraft);
      if (evolution === 'evolution-stale') await replaceUndoId(page);
      await page.evaluate(targetHp => { window.__tx.targetHp = targetHp; window.__tx.armed = true; }, first.hp - 13);
      if (evolution === 'evolution-stale') {
        releasePlayer();
        await page.getByText(/自动恢复未完成.*回退点或当前回合已经变化/).first().waitFor();
        const refused = await snapshot(page);
        assert.deepEqual(refused.probeTrace.hits, [{ key: 'zhushen-save-v1', value: first.hp - 13, hp: first.hp }]);
        assert.ok(await page.evaluate(() => !localStorage.getItem('drpg-pending-rollback') && !sessionStorage.getItem('drpg-pending-rollback')));
        await reload();
        for (const s of [refused, await snapshot(page)]) {
          assert.equal(s.turn, 2, '错误的回退点不得覆盖当前进度');
          assert.deepEqual(s.chat, partial.chat);
          assert.deepEqual(condensed(s), condensed(partial));
          assert.deepEqual(s.auto, first.auto);
          assert.deepEqual(s.rolls, first.rolls);
          assert.equal(s.pending?.phase, 'settlement');
        }
        assert.equal(replies, 2);
        assert.deepEqual(calls, { item: 1, player: 1 });
        assert.deepEqual(errors, []);
        console.log('EVOLUTION STALE REFUSED', JSON.stringify(brief(refused)));
        return;
      }
      const reloaded = page.waitForEvent('domcontentloaded', { timeout: 16000 });
      releasePlayer();
      await reloaded;
    }
    if (evolution) {
      await page.getByText('第 2 回合结算失败，已恢复到第 1 回合。').first().waitFor();
      await composer.waitFor();
      const restored = await until(page, s => s.turn === 1 && s.chat.length === 2);
      const hits = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-evolution-hits') || '[]'));
      const expectedHit = { key: 'zhushen-save-v1', value: first.hp - 13, hp: first.hp };
      if (vitals) expectedHit.probe = 73; // 正文状态指令已经提交，面板才报错。
      assert.deepEqual(hits, [expectedHit]);
      assert.deepEqual(condensed(restored), condensed(first));
      if (vitals) {
        const beforeRestore = await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-before-restore') || 'null'));
        assert.deepEqual(beforeRestore, { visible: true, committed: true }, '回退前正文已显示且对话已入库');
        assert.equal(restored.ep, first.ep);
      }
      if (groups) assert.deepEqual([restored.team, restored.territory], [first.team, first.territory], '撤销本轮建团及解锁领地');
      if (lastPhase) assert.deepEqual(restored.records, first.records, '一并撤销配方熟练度和宇宙实体');
      assert.deepEqual(restored.chat, first.chat);
      assert.deepEqual(restored.auto, first.auto);
      assert.deepEqual(restored.rolls, first.rolls);
      assert.ok(!restored.pending);
      if (evolution === 'evolution-draft') {
        assert.equal(await composer.inputValue(), nextDraft, '不可覆盖等待结算时输入的新草稿');
        const details = page.getByText('查看已撤销的行动', { exact: true });
        await details.click();
        await page.locator('details').getByText(action, { exact: true }).waitFor();
        await button('追加到当前草稿').click();
        assert.equal(await composer.inputValue(), nextDraft + '\n' + action, '保留新草稿并仅追加一次原行动');
        await details.waitFor({ state: 'hidden' });
        await composer.fill(action);
      }
      assert.equal(await composer.inputValue(), action, '恢复行动草稿');
      assert.equal(replies, 2, '恢复后不自动重发');
      assert.deepEqual(calls, vitals ? { item: 0, player: 0 } : { item: 1, player: 1 });
      console.log('EVOLUTION RESTORED', JSON.stringify(brief(restored)), JSON.stringify(hits));
      await composer.press('Enter');
      if (groups) {
        // 重发时刻意让建团回复最后到达，不能把半个回合写入自动档。
        const waiting = await until(page, s => s.hp === first.hp - 13 && s.coin === first.coin - 48 &&
          s.territory === '山城' && teamCalls === 2);
        assert.equal(waiting.team, first.team);
        assert.deepEqual(waiting.auto, first.auto);
        assert.deepEqual(waiting.rolls, first.rolls);
        releaseLast();
      }
      if (lastPhase) {
        const waiting = await until(page, s => s.hp === first.hp - 13 && s.coin === first.coin - 48 &&
          recordCalls[lastPhase] === 2 &&
          Object.keys(completedRecords).every(key => key === lastPhase || s.records[key] === completedRecords[key]));
        console.log('EVOLUTION WAIT', lastPhase, JSON.stringify(brief(waiting)));
        assert.equal(waiting.records[lastPhase], first.records[lastPhase]);
        assert.deepEqual(waiting.auto, first.auto, '最后一个演化响应尚未返回，不可覆盖上一轮的自动档');
        assert.deepEqual(waiting.rolls, first.rolls);
        assert.equal(waiting.pending?.phase, 'settlement');
        releaseLast();
      }
      const done = await settled(2);
      if (groups) {
        for (const s of [done, done.auto, done.rolls.find(r => r.turn === 2)]) {
          assert.deepEqual([s.team, s.territory], ['雪线', '山城'], '等冒险团和领地结算后再存档');
        }
      }
      if (lastPhase) {
        assert.deepEqual(recordCalls, { subproftree: 2, cosmos: 2 });
        for (const s of [done, done.auto, done.rolls.find(r => r.turn === 2)])
          assert.deepEqual(s.records, completedRecords, '实时进度、自动档和滚动档均完整且只结算一次');
      }
      if (vitals) {
        assert.deepEqual(done.chat.slice(0, 3), [...first.chat, ['user', action]]);
        assert.match(done.chat[3][1], /积雪岗哨测试第2轮/);
        for (const s of [done, done.auto, done.rolls.find(r => r.turn === 2)])
          assert.equal(s.ep, first.ep - 7, '主角面板的 EP 和 HP 同时进入存档');
      } else assert.deepEqual(done.chat, partial.chat);
      assert.deepEqual(condensed(done), [first.hp - 13, first.coin - (vitals ? 37 : 48), 73]);
      assert.deepEqual(condensed(done.auto), condensed(done));
      assert.deepEqual(done.rolls.map(r => r.turn).sort(), [1, 2]);
      assert.deepEqual(done.rolls.find(r => r.turn === 1), first.rolls[0]);
      assert.deepEqual(condensed(done.rolls.find(r => r.turn === 2)), condensed(done));
      assert.ok(!done.pending);
      // 再次刷新不能消费同一份恢复指令，也不能重复触发正文或演化。
      await reload();
      const stable = await snapshot(page);
      assert.deepEqual(stable.chat, done.chat);
      assert.deepEqual(condensed(stable), condensed(done));
      if (vitals) assert.equal(stable.ep, done.ep);
      assert.deepEqual(stable.auto, done.auto);
      if (lastPhase) assert.deepEqual(stable.records, completedRecords);
      assert.deepEqual(stable.rolls, done.rolls);
      assert.ok(!stable.pending);
      assert.equal(replies, 3);
      assert.deepEqual(calls, vitals ? { item: 0, player: 0 } : { item: 2, player: 2 });
      assert.deepEqual(errors, []);
      console.log('EVOLUTION RESENT', JSON.stringify(brief(done)));
      return;
    }
    await page.evaluate(targetHp => { window.__tx.targetHp = targetHp; window.__tx.armed = true; window.__tx.writes = []; }, hp ? first.hp - 13 : null);
    await send();
    await page.waitForFunction(() => window.__tx.hits.length > 0, null, { timeout: 14000 });
    await wait(1800);
    const fault = await snapshot(page);
    console.log('FAULT', JSON.stringify(brief(fault)), JSON.stringify(fault.probeTrace.hits));
    assert.equal(fault.probeTrace.hits.length, 1);
    const hit = fault.probeTrace.hits[0];
    if (hp) {
      assert.equal(hit.key, 'zhushen-save-v1');
      assert.equal(hit.value, first.hp - 13, 'exact decreased HP targeted');
    }
    else
      assert.equal(hit.hp, first.hp - 13, 'HP already written before synchronous variable error');
    assert.equal(replies, 2);
    // 连续检查报错、尝试新行动、刷新及手动保存后的完整状态。
    function checkFailed(s) {
      assert.deepEqual(condensed(s), condensed(first), 'live hp, wallet and variable rolled back');
      assert.deepEqual(s.chat.slice(0, 2), first.chat, 'first turn dialogue unchanged');
      assert.deepEqual(s.chat[2], ['user', action], 'player input remains available');
      assert.deepEqual(s.auto, first.auto, 'fixed autosave intact');
      assert.deepEqual(s.rolls, first.rolls, 'rolling saves intact');
      assert.equal(s.undo?.turn, 1, 'turn 1 undo preserved');
      assert.deepEqual(condensed(s.undo), condensed(first), 'turn 1 undo values');
      assert.equal(s.pending?.turn, 2, 'unfinished marker');
      assert.equal(s.pending?.phase, 'settlement');
      assert.equal(replies, 2, 'no automatic replay');
    }
    checkFailed(fault);
    const cancel = button('撤销本次行动');
    await cancel.waitFor();
    if (await composer.isEditable()) {
      await composer.fill('禁止发送的下一回合');
      await composer.press('Enter');
      await wait(450);
      assert.equal(await composer.inputValue(), '禁止发送的下一回合', 'new input preserved');
      checkFailed(await snapshot(page));
    }
    if (keep) {
      await button('保留现状并继续').click();
      await cancel.waitFor({ state: 'hidden' });
      step = 3;
      await send();
      const kept = await until(page, s => s.turn === 3 && s.auto?.turn === 3 && s.rolls.some(r => r.turn === 3));
      assert.deepEqual(condensed(kept), [first.hp - 13, first.coin - 37, 73], 'no duplicate amount after continuing in same session');
      assert.deepEqual(condensed(kept.auto), condensed(kept));
      assert.deepEqual(kept.rolls.map(x => x.turn).sort(), [1, 3]);
      assert.ok(!kept.pending);
      assert.equal(replies, 3);
      console.log('KEEP', JSON.stringify(brief(kept)));
      assert.deepEqual(errors, []);
      return;
    }
    await reload();
    const after = await snapshot(page);
    checkFailed(after);
    console.log('RELOAD', JSON.stringify(brief(after)));
    if (manual) {
      await page.locator('header').getByRole('button', { name: /存档/ }).first().click();
      const newSave = button('+ 新建存档');
      await newSave.waitFor();
      if (await newSave.isEnabled()) {
        await newSave.click();
        await page.getByText(/本回合未完成.*撤销本次行动|本回合未完成.*创建分支/).first().waitFor({ timeout: 3500 });
      }
      const blockedSave = await snapshot(page);
      checkFailed(blockedSave);
      assert.equal(blockedSave.others, after.others, 'no manual slot while settlement incomplete');
      await button('关闭存档管理').click();
      console.log('MANUAL blocked');
    }
    // 通过正式面板撤销并重发，原有奖励和扣款都只能生效一次。
    await cancel.click();
    await Promise.all([page.waitForEvent('domcontentloaded'), button('确定').click()]);
    await composer.waitFor();
    await wait(750);
    const reverted = await until(page, s => s.turn === 1 && s.chat.length === 2);
    assert.deepEqual(condensed(reverted), condensed(first));
    assert.deepEqual(reverted.chat, first.chat);
    assert.deepEqual(reverted.auto, first.auto);
    assert.deepEqual(reverted.rolls, first.rolls);
    assert.ok(!reverted.pending);
    assert.equal(await button(/回退上一回合/).isDisabled(), true, 'cannot undo twice');
    assert.equal(replies, 2);
    console.log('UNDO', JSON.stringify(brief(reverted)));
    await send();
    const resent = await settled(2);
    assert.deepEqual(condensed(resent), [first.hp - 13, first.coin - 37, 73], 'single charge after re-send');
    assert.deepEqual(condensed(resent.auto), condensed(resent));
    assert.deepEqual(resent.rolls.map(x => x.turn).sort(), [1, 2]);
    assert.deepEqual(condensed(resent.rolls.find(x => x.turn === 2)), condensed(resent));
    assert.ok(!resent.pending);
    assert.equal(replies, 3);
    console.log('RESEND', JSON.stringify(brief(resent)));
  }
  catch (e) {
    try {
      const s = await snapshot(page);
      if (actors) console.error('ACTORS', actors, JSON.stringify(actorCalls));
      console.error('STATE', JSON.stringify(brief(s)), JSON.stringify(s.probeTrace).slice(-420));
      console.error('UI', (await page.locator('body').innerText({ timeout: 800 })).slice(-410).replace(/\s+/g, ' '));
    }
    catch { }
    throw e;
  }
  finally {
    releasePlayer();
    releaseLast();
    console.log('mock', replies, 'external blocked', blocked, 'page errors', JSON.stringify(errors).slice(0, 220));
    await ctx.close();
  }
  assert.deepEqual(errors, []);
}
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    const interruptions = [{ interruptedSave: 'autosave' }, { interruptedSave: 'autosnap' }];
    const actorScenarios = [{ actors: 'A' }, { actors: 'B' }, { actors: 'stop' }];
    const scenarios = process.argv.includes('--long') ? [{ long: true, stream: true }] :
      process.argv.includes('--actors') ? actorScenarios :
      process.argv.includes('--interrupt-save') ? interruptions :
      process.argv.includes('--review') ? [{ review: true }] :
      process.argv.includes('--replay') ? [{ replay: true }] :
      process.argv.includes('--reprocess') ? [{ reprocess: true }] : [
      { replay: true }, ...interruptions, ...actorScenarios,
      { review: true }, { reprocess: true }, { opening: true }, { opening: true, stream: true, refresh: true }, { manual: true },
      { stream: true, manual: true }, { hp: true, manual: true }, { stream: true, keep: true },
      { evolution: 'evolution' }, { evolution: 'evolution-draft' }, { evolution: 'evolution-stale' },
      { evolution: 'evolution-vitals' }, { evolution: 'evolution-stop' }, { evolution: 'evolution-restart' },
      ...Object.keys(slowPhases).map(evolution => ({ evolution })),
    ];
    const selected = process.argv.slice(2).filter(flag => flag.startsWith('--evolution'));
    for (const flag of selected) assert.ok(scenarios.some(s => '--' + s.evolution === flag), '未知测试场景 ' + flag);
    for (const scenario of scenarios) {
      if (selected.length && !selected.includes('--' + scenario.evolution)) continue;
      console.log('验证结算', scenario);
      await main(browser, scenario);
    }
  }
  finally {
    await browser.close();
  }
})().catch(e => { console.error(String(e.stack || e).slice(0, 520)); process.exitCode = 1; });
