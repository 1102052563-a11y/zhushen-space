'use strict';
// 每个入口由真实功能菜单打开。临时会话禁用外部网络，不操作玩家已有存档。
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const main = readFileSync(join(__dirname, '../src/systems/panelNavigation.ts'), 'utf8').split('const shortcuts')[0];
const entries = [...main.matchAll(/label: '([^']+)', panel: '(\w+)'/g)].map(([,label,id]) => ({label,id}));
const roots = '[data-sheet], .bp-window,.sv-panel,.sm-shell,.pref-frame,.nr-frame,.npc-sheet';
const close = '[data-sheet-close], .bp-close, .sv-x, .sm-close, .pref-exit, .nr-close, [aria-label="关闭装备栏"],[aria-label="关闭乐园设施"]';

// 从设置总览进入，再按面包屑逐级返回，避免绕过手机端实际可见的按钮。
async function verifySettings(view) {
  const nav = view.locator('.pref-nav section button');
  const current = view.locator('.pref-page');
  const back = () => view.locator('.pref-crumb button').click({ timeout: 2500 });
  const checked = new Set();
  async function fit() {
    await current.waitFor({ timeout: 2500 });
    const name = await current.getAttribute('data-page');
    await current.getByText('正在加载设置…', { exact: true }).waitFor({ state: 'hidden', timeout: 3500 });
    const overflow = await current.evaluate(box => {
      const outside = [];
      for (const el of box.querySelectorAll('h1,h2,h3,summary,button,select,input,textarea')) {
        const rect = el.getBoundingClientRect();
        if (!rect.width || (rect.right <= innerWidth + 2 && rect.left >= -2) || getComputedStyle(el).position === 'absolute') continue;
        let parent = el.parentElement;
        while (parent && parent !== box && !['auto', 'scroll'].includes(getComputedStyle(parent).overflowX)) parent = parent.parentElement;
        if (parent === box) outside.push(el.tagName + ' ' + el.innerText?.slice(0, 14));
      }
      return outside.slice(0, 5);
    });
    assert.deepEqual(overflow, [], name + ' 设置控件越界 ' + overflow.join(', '));
    assert.ok(!checked.has(name), '重复进入 ' + name);
    checked.add(name);
  }
  const labels = await nav.allTextContents();
  assert.ok(labels.includes('变量管理'), '找不到变量管理');
  for (const [index, label] of labels.entries()) {
    if (label.includes('存档')) continue; // 独立窗口由主菜单的存档入口覆盖。
    await nav.nth(index).click({ timeout: 2200 });
    await fit();
    if (label === '变量管理') {
      const links = current.locator('.vm-entry');
      await links.first().waitFor({ timeout: 2700 });
      const total = await links.count();
      for (let i = 0; i < total; i++) {
        await links.nth(i).click({ timeout: 2500 });
        await current.locator('.pc-manager').waitFor({ timeout: 3500 });
        await fit();
        await back();
        await links.first().waitFor({ timeout: 2500 });
      }
    }
    await back();
  }
  console.log('SETTINGS interiors', checked.size);
}

async function checkCentered(picker){
  await picker.waitFor({timeout:2200});
  const delta=await picker.evaluate(el=>{
    const rect=el.getBoundingClientRect();
    return Math.max(Math.abs(rect.x+rect.width/2-innerWidth/2),Math.abs(rect.y+rect.height/2-innerHeight/2));
  });
  assert.ok(delta<=2,'装备选择框未居中，偏差 '+delta);
}

async function scenario(browser, width) {
  const size = +width;
  const game = await openGame(browser, {
    keys:['drpg-misc'], models:['text'], settings:{ uiTheme: size === 390 ? 'paradise-light' : 'paradise-watch' },
    progress: s => ({turn:read(s,'drpg-misc').turnCount}), respond: () => '石桥尽头，钟楼隐在雾中。',
  });
  const {page,start,button,composer,errors}=game;
  const menu = page.getByRole('navigation', {name:'游戏功能'});
  const issues = [];
  const resume = async () => {
    await page.reload({waitUntil:'domcontentloaded'});
    await button('返回当前对话').click();
    await composer.waitFor();
  };
  const capture = async id => {
    if(process.env.ZS_CAPTURE) await page.screenshot({path:join(process.env.ZS_CAPTURE,id+'-'+width+'.png')});
  };
  try {
    await start('守夜人');
    await page.evaluate(()=>{
      const npcs=Object.fromEntries([
        ['C1','林疏影','契约者',72,'女','寡言，擅长追踪。曾在雨夜钟楼与主角并肩作战。'],
        ['C2','白塔守卫','土著',12,'男','负责北门与军械库的守备。'],
        ['C3','银辉商会的见习炼金术师','土著',-26,'女','她记得每一笔交易。'],
        ['G1','月影','宠物',85,'','守夜的白狼。'],
      ].map(([id,name,npcTag,favor,gender,personality])=>[id,{id,name,npcTag,favor,gender,personality,onScene:id!=='C3',realm:'三阶|Lv.23',status:'正常',items:[],extra:{},updatedAt:1}]));
      localStorage.setItem('drpg-npc', JSON.stringify({version:0,state:{npcs}}));
    });
    await page.setViewportSize({width:size,height:size===320?640:size===390?844:900});
    await resume();
    const list=entries.filter(e=>!process.env.ZS_ONLY||process.env.ZS_ONLY.split(',').includes(e.id));
    assert.ok(list.length, '没有找到要检查的功能入口');
    for(const {id,label} of list){
      try {
        if(size<1024) await button('功能菜单').click({timeout:2500});
        await menu.getByText(label,{exact:true}).click({timeout:3000});
        const view=page.locator(roots).first();
        await view.waitFor({timeout:3400});
        await page.waitForTimeout(140);
        const bad=await view.evaluate(el=>{
          const found=[];
          for (const item of [el,...el.querySelectorAll('button,h1,h2,h3,input,select,textarea,[data-sheet-head],.flex,.grid')]){
            const r=item.getBoundingClientRect(), style=getComputedStyle(item);
            if(!r.width||!r.height||style.position==='absolute'||style.display==='none') continue;
            let inside=item!==el && item.parentElement;
            while(inside && inside!==el && getComputedStyle(inside).overflowX!=='auto') inside=inside.parentElement;
            const scroll=inside && getComputedStyle(inside).overflowX==='auto' && inside.scrollWidth>inside.clientWidth;
            if((!scroll && (r.left< -2||r.right>innerWidth+2)) ||
              (!item.matches('input,select,textarea') && style.textOverflow!=='ellipsis' && !['auto','scroll'].includes(style.overflowX) && item.scrollWidth>item.clientWidth+4))
              found.push(item.tagName+'.'+String(item.className).slice(0,16)+' '+item.innerText?.trim().slice(0,14).replace(/\n/g,' ')+' '+Math.round(r.width)+'/'+item.scrollWidth);
          }
          return found.slice(0,5);
        });
        if(bad.length) issues.push([id,bad]);
        await capture(id);
        if(id==='settings') await verifySettings(view);
        if(id==='npc'){
          await view.getByText('林疏影',{exact:true}).first().click({timeout:2200});
          const detail=page.getByRole('dialog',{name:'林疏影的档案'});
          await detail.waitFor({timeout:2800});
          await detail.getByText(/擅长追踪/).first().waitFor({timeout:2500});
          await capture('npcDetail');
          const tabs=detail.locator('.nd-nav button');
          for(let t=0;t<await tabs.count();t++){
            await tabs.nth(t).click({timeout:2000});
            if((await tabs.nth(t).textContent()).trim()==='装备'){
              const empty = detail.locator('button.border-dashed:enabled').first();
              await empty.click({timeout:2400});
              const picker = page.getByRole('dialog',{name:'选择人物装备'});
              await checkCentered(picker);
              await capture('npcPick');
              await picker.locator('[data-sheet-close]').click();
            }
            const bad=await detail.evaluate(e=>e.scrollWidth>e.clientWidth+3);
            if(bad)issues.push([id,'详情栏目超出可视宽度 '+t]);
          }
          await resume();
          continue;
        }
        if(id==='equip') {
          await view.locator('button[title^="点击装备"]').first().click();
          const picker = page.getByRole('dialog',{name:'选择装备',exact:true});
          await checkCentered(picker);
          await capture('equipPick');
          await picker.locator('[data-sheet-close]').click();
        }
        if(id==='skillTree' || id==='subProf'){
          const choices = view.locator('.forge-tree-view');
          const nodes = view.locator('.path-node');
          await nodes.first().waitFor({timeout:2300});
          const visible = await nodes.count();
          assert.ok(visible > 1, '缺失树节点');
          const layout = await nodes.evaluateAll(items => {
            const boxes=items.map(el=>el.getBoundingClientRect());
            return boxes.every((r,i)=> r.width>=48 && r.height>=44 &&
              boxes.slice(i+1).every(b => r.bottom <= b.top || b.bottom <= r.top || b.left >= r.right || r.left >= b.right));
          });
          assert.ok(layout, '星图的节点有重叠或过小');
          await nodes.nth(1).click({timeout:2200});
          await view.locator('.path-prereq button').first().click({timeout:2200});
          await view.locator('.path-detail').waitFor();
          await capture(id+'Node');
          await view.getByLabel('收起节点详情').click();
          await view.locator('.path-tabs button').last().click();
          await capture(id+'Branch');
          await view.locator('.path-tabs button').first().click();
          assert.ok(await nodes.count()>=visible);
          await choices.getByText('全景',{exact:true}).click();
          await view.getByLabel('放大',{exact:true}).click();
          await view.getByLabel('重置缩放').click();
          await choices.getByText('列表',{exact:true}).click();
          const search=view.getByLabel('搜索节点');
          await search.fill('不存在的测试节点');
          await view.getByText('没有匹配的节点').waitFor({timeout:2000});
          await search.fill('');
          await view.locator('.forge-node-entry').first().click();
          await capture(id+'List');
          await choices.getByText('星图',{exact:true}).click({timeout:1800});
          await view.getByLabel('收起节点详情').click();
          await view.getByText('管理',{exact:true}).click();
          await view.locator('.path-settings').waitFor({timeout:2000});
          await capture(id+'Manage');
          await view.getByText('管理',{exact:true}).click();
          if(id==='subProf'){
            await view.getByText(/已学配方/).first().click();
            await view.locator('.path-book').waitFor();
            await choices.getByText('星图',{exact:true}).click();
          } else {
            await view.getByText('星座奖励',{exact:true}).click();
            await view.locator('.path-rewards button').first().click();
            await view.locator('.path-node[data-highlight=true]').first().waitFor({timeout:1700});
          }
        }
        if(id==='audit'){
          for(const title of ['字段趋势','变量回滚','改动账本']) await view.getByRole('button',{name:title,exact:true}).click();
        }
        const exit=view.locator(close).first();
        if(await exit.isVisible()){
          await exit.click({timeout:1800});
          await view.waitFor({state:'hidden',timeout:1300});
        } else await resume();
      } catch(error){
        issues.push([id,error.message.slice(0,136)]);
        await capture('failure-'+id);
        await resume();
      }
    }
    console.log('INTERIORS',width,list.length,'panels',JSON.stringify(issues),JSON.stringify(errors.slice(0,5)));
    assert.deepEqual(issues,[]);
    assert.deepEqual(errors,[]);
  } finally {await game.close()}
}
run(scenario,['320','390','1280']).catch(e=>{ console.error(e.message.slice(0,210));process.exitCode=1 });
