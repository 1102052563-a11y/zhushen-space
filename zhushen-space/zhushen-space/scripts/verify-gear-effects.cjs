'use strict';
// 每项使用隔离的浏览器存储。游戏、预设及模拟正文全部由 verify-domain-common 提供。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const preview = resolve(__dirname, '../../预览');
const grades = ['', '白色', '绿色', '蓝色', '紫色', '暗紫色', '淡金', '金色', '暗金',
  '传说级', '史诗级', '圣灵级', '不朽级', '起源', '永恒', '创世'];
const tones = ['', '#e2e8f0', '#6ee7b7', '#7dd3fc', '#d8b4fe', '#a78bfa', '#fde68a', '#fde047',
  '#f59e0b', '#fdba74', '#fb7185', '#99f6e4', '#a5b4fc', '#f0abfc', '#67e8f9', '#fda4af'];
const fields = ['astral', 'dragon', 'crystal', 'eclipse'];
const weapon = ['weapon:off2', 'weapon:off3'];
const sequence = (kind, n) => Array.from({length:n}, (_, i) => kind+':#'+(i+1));
const auxiliary = [...weapon, 'vehicle:#1'];
const accessories = sequence('accessory',6);
const body = [
  ['weapon:main','破晓',9], ['weapon:off1','影刃',4],
  ['armor:head','执夜盔',7], ['armor:upper','星辉甲',11], ['armor:inner','蛟鳞衣',3],
  ['armor:lower','铁胫',5], ['armor:feet','逐风靴',2], ['armor:arms','银鳞腕',1],
  ['armor:shoulder','星霜肩',8], ['armor:belt','星砂带',6],
];
// 每件分别覆盖一个品级。同件数时最高品级在载具槽，背包的创世手甲只有穿上后才影响场景。
const worn = [...body, ['weapon:off2','弧光弩',10], ['accessory:#6','海月环',12],
  ['weapon:off3','永燃重炮',13], ['vehicle:#1','白夜飞舟',14]];
const category = { weapon:'武器', armor:'防具', accessory:'饰品', vehicle:'载具' };
const glove = '创世手甲';
const fixtures = [...worn, ['',glove,15]].map(([slot,name,grade],i) => ({
  id:'I_B1_'+(i+1), name, gradeDesc:grades[grade], category:category[slot.split(':')[0]] || '防具',
  quantity:1, equipped:!!slot, equipSlot:slot||undefined, updatedAt:1, effect:'命中时回复 5 点生命值。',
}));

async function scenario(browser, width) {
  const size = Number(width);
  const {page, start, composer, button, errors, close} = await openGame(browser, {
    models:['text'], keys:['drpg-misc','drpg-items'],
    settings:{uiTheme:size===390?'paradise-light':'paradise-watch',allowAutoEquip:false},
    progress:s=>({turn:read(s,'drpg-misc').turnCount}),
    respond:()=> '钟楼上最后一缕曙光透过云层，投在身前的石阶上。',
  });
  const panel = page.getByRole('dialog',{name:'装备栏'});
  const board = panel.locator('.eq-board');
  const look = board.locator('.eq-look');
  const stage = board.locator('.eq-stage');
  const light = board.locator('.eq-fx-toggle');
  const motion = board.getByRole('switch',{name:'动态光效'});
  const choose = field => board.locator('[data-field-choice="'+field+'"]');
  const slot = key => board.locator('button[data-slot="'+key+'"]');
  const target = new Map(worn.map(([key,,grade]) => [key,grade]));
  const open = async () => {
    if (size < 1024) await button('功能菜单').click();
    await page.getByRole('navigation',{name:'游戏功能'}).getByText('装备',{exact:true}).click();
    await stage.waitFor();
  };
  const checkLayout = async () => {
    const overflow = await board.evaluate(b => {
      const elements = [b,...b.querySelectorAll('.eq-look,.eq-stage,.eq-dock,.eq-auxiliary,.eq-accessories,.eq-look-bar,.eq-styles,.eq-pin,.eq-slot,.eq-lights,.eq-palette,.eq-field-buttons,.eq-field-title,.eq-fx-info,.eq-look button')];
      return elements.filter(el=>{
        const r=el.getBoundingClientRect();
        // 插槽外层伪元素为指向人体的引线，允许越过外层边界，实际按钮仍应适配自身宽度。
        return !r.width || r.left < -1 || r.right > innerWidth+1 ||
          (!el.classList.contains('eq-pin') && el.scrollWidth>el.clientWidth+1);
      }).map(el=>el.className+' '+el.clientWidth+'/'+el.scrollWidth);
    });
    assert.deepEqual(overflow,[],width+' 装备栏横向溢出');
  };
  const checkPieces = async field => {
    const data = await board.evaluate(b=>{
      const scene = b.querySelector('.eq-stage');
      const read = node => ({
        part:node.dataset.part || node.querySelector('[data-slot]').dataset.slot,
        grade:node.dataset.grade,
        tone:getComputedStyle(node).getPropertyValue('--eq-tone').trim().toLowerCase(),
        worn:node.dataset.worn,
      });
      const svg = scene.querySelector('.eq-sentinel');
      const ids = [...svg.querySelectorAll('[id]')].map(n=>n.id);
      const refs = [...svg.querySelectorAll('use')].map(n=>n.getAttribute('href')).filter(id=>id?.startsWith('#'));
      return {
        peak:scene.dataset.peak, field:scene.dataset.field,
        drawn:svg.querySelector('.eq-rank-field')?.dataset.rank,
        rank:getComputedStyle(scene).getPropertyValue('--eq-rank').trim().toLowerCase(),
        plates:[...b.querySelectorAll('.eq-plate')].map(read),
        pins:[...b.querySelectorAll('.eq-pin')].map(read),
        visible:[...b.querySelectorAll('.eq-slot')].filter(n=>n.getBoundingClientRect().width>0).length,
        count:scene.dataset.count,
        unique:ids.length===new Set(ids).size,
        missing:refs.filter(ref=>!ids.includes(ref.slice(1))),
      };
    });
    const amounts = [...target.values()].reduce((m,n)=>m.set(n,(m.get(n)||0)+1),new Map());
    const [top,count] = [...amounts].sort(([a,na],[b,nb])=>nb-na||b-a)[0];
    assert.equal(data.visible,20,'所有槽位都应当常驻');
    assert.equal(data.count,String(count),'主环件数不符');
    assert.equal(data.field,field);
    assert.equal(data.peak,String(top),'特效按穿戴件数，同数取高阶');
    assert.equal(data.drawn,data.peak,'人物背后的场景层须与当前最高品级同步');
    assert.equal(data.rank,tones[top]);
    assert.ok(data.unique,field+' 中存在重复图层编号');
    assert.deepEqual(data.missing,[],'存在悬空的 SVG 引用');
    const figureKeys = [...body.map(row=>row[0]), 'armor:hands'];
    assert.deepEqual(data.plates.map(x=>x.part).sort(),[...figureKeys].sort());
    assert.deepEqual(data.pins.map(x=>x.part).sort(),[...figureKeys,...auxiliary,...accessories].sort());
    for(const piece of [...data.plates,...data.pins]){
      const expected=target.get(piece.part)||0;
      assert.equal(piece.grade,String(expected),field+' '+piece.part+' 的品级');
      assert.equal(piece.worn,String(!!expected),piece.part+' 穿戴状态');
      if(expected) assert.equal(piece.tone,tones[expected],piece.part+' 不可被最高品级或特效色覆盖');
    }
  };
  const checkMotion = async enabled => {
    const running = await stage.evaluate(el=>el.querySelector('.eq-sentinel').getAnimations({subtree:true})
      .filter(a=>a.playState==='running' && a.effect.getTiming().iterations===Infinity).length);
    assert.equal(running>0,enabled,'动画开关与系统设置未正确联动');
  };
  const unwear = async key => {
    await slot(key).click();
    const modal=page.locator('[data-sheet="ItemDetail"]');
    await modal.getByRole('button',{name:'卸下',exact:true}).click();
    await modal.locator('[data-sheet-close]').click();
    await modal.waitFor({state:'hidden'});
    target.delete(key);
  };
  const capture = async (area, key) => {
    await page.mouse.move(1,1);
    await page.evaluate(()=>document.fonts.ready);
    await area.screenshot({path:resolve(preview,'gear-fx-'+key+'-'+width+'.png'),animations:'disabled'});
  };

  try {
    mkdirSync(preview,{recursive:true});
    await start('星火');
    await page.evaluate(items=>localStorage.setItem('drpg-items',JSON.stringify({version:0,state:{items}})), fixtures);
    await page.setViewportSize({width:size,height:size===320?660:size===390?844:980});
    await page.reload({waitUntil:'domcontentloaded'});
    await button('返回当前对话').click();
    await composer.waitFor();
    await open();
    await checkLayout();
    await checkPieces('astral');
    assert.deepEqual(await board.locator('.eq-auxiliary .eq-slot').evaluateAll(ns=>ns.map(n=>n.dataset.slot)),auxiliary);
    assert.deepEqual(await board.locator('.eq-accessories .eq-slot').evaluateAll(ns=>ns.map(n=>n.dataset.slot)),accessories);
    assert.equal(await board.locator('[data-slot^="treasure:"]').count(),0);
    await slot('armor:hands').press('Enter');
    const picker=page.getByRole('dialog',{name:'选择装备',exact:true});
    await picker.getByText(glove,{exact:true}).click();
    await picker.waitFor({state:'hidden'});
    target.set('armor:hands',15);
    await checkPieces('astral');
    await light.click();
    await checkLayout();
    assert.equal(await board.locator('[data-field-choice]').count(),4);
    assert.match(await board.locator('.eq-field-title').innerText(),/创世/);
    // 初始为系统减少动态效果。打开动画开关也不得越过系统设置。
    assert.equal(await motion.getAttribute('aria-checked'),'true');
    await checkMotion(false);
    const shapes=new Set();
    for(const field of fields){
      await choose(field).click();
      assert.equal(await board.locator('[data-field-choice][aria-pressed=true]').getAttribute('data-field-choice'),field);
      await checkPieces(field);
      const paths=await stage.locator('.eq-rank-field path').evaluateAll(list=>list.map(n=>n.getAttribute('d')).join('|'));
      assert.ok(paths,field+' 缺少场景轮廓');
      shapes.add(paths);
      if(size===1280 || (size===390 && field==='dragon')){
        if(size===390) await capture(board.locator('.eq-lights'),'controls');
        await light.click();
        await capture(look,field);
        await light.click();
      }
    }
    assert.equal(shapes.size,4,'四种特效必须具有独立结构');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await checkMotion(true);
    await motion.click();
    assert.equal(await look.getAttribute('data-motion'),'false');
    await checkMotion(false);
    await board.locator('[data-palette="jade"]').click();
    await checkPieces('eclipse');
    await light.click();
    await button('关闭装备栏').click();
    await panel.waitFor({state:'hidden'});
    await open();
    await checkPieces('eclipse');
    await light.click();
    assert.equal(await choose('eclipse').getAttribute('aria-pressed'),'true');
    assert.equal(await motion.getAttribute('aria-checked'),'false');
    assert.equal(await board.locator('[data-palette="jade"]').getAttribute('aria-pressed'),'true');
    await checkMotion(false);
    await motion.click();
    await checkMotion(true);
    await page.emulateMedia({reducedMotion:'reduce'});
    await checkMotion(false);
    await light.click();
    await unwear('armor:hands');
    await checkPieces('eclipse');
    if(size>=1024){
      // 常驻槽位逐个卸下，核对副武器、饰品和载具都能实时改变人物主环。
      for(const key of ['vehicle:#1','weapon:off3','accessory:#6','weapon:off2']){
        await unwear(key);
        await checkPieces('eclipse');
      }
    }
    await checkLayout();
    assert.deepEqual(errors,[]);
    console.log('GEAR FX',width,'OK 20 个常驻槽位、15 级、4 套特效、穿脱与场景联动、开关和复开记忆');
  } catch(error){
    console.error(width,errors,(await page.locator('body').innerText()).slice(-360));
    throw error;
  } finally { await close(); }
}
run(scenario,['1280','390','320']).catch(error=>{console.error(error);process.exitCode=1;});
