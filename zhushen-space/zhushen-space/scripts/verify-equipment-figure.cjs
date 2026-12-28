'use strict';
// 本地临时角色和虚构装备。只请求本地构建，所有模型响应由 verify-domain-common 模拟。
const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { openGame, read, run } = require('./verify-domain-common.cjs');

const preview = resolve(__dirname, '../../预览');
const longRing = '回响之环·晨曦长夜中的永恒誓言';
const gear = [
  ['weapon:main', '破晓', '传说级', '武器', 7],
  ['weapon:off1', '月影', '紫色', '武器'],
  ['armor:head', '执夜盔', '金色', '防具'],
  ['armor:upper', '星辉甲', '圣灵级', '防具', 4],
  ['armor:inner', '蛟鳞衣', '蓝色', '防具'],
  ['armor:lower', '寒铁胫', '蓝色', '防具'],
  ['armor:feet', '逐风靴', '紫色', '防具'],
  ['armor:shoulder', '鎏金肩', '金色', '防具'],
  ['armor:belt', '星砂带', '传说级', '防具'],
  ['armor:arms', '银鳞腕', '圣灵级', '防具'],
  ['accessory:#1', '星河坠', '金色', '饰品'],
  ['accessory:#2', '风哨', '紫色', '饰品'],
  ['weapon:off2', '长河焚星弓', '传说级', '武器'],
  ['', '霜纹手甲', '史诗级', '防具'],
  ['', longRing, '史诗级', '饰品'],
  ['', '银翼飞舟', '永恒', '载具'],
  ['', '珊瑚短剑', '蓝色', '武器'],
];
const stock = Array.from({ length: 30 }, (_, i) => ['', '黑曜石碎片 ' + (i + 1), '绿色', '材料']);
function fixtures(npc) {
  const swapped = { '蓝色': '紫色', '紫色': '蓝色', '金色': '圣灵级', '圣灵级': '传说级', '传说级': '金色' };
  return [...gear, ...(npc ? [] : stock)].map(([slot, name, grade, category, enhanceLevel], index) => ({
    id: (npc ? 'I_C1_' : 'I_B1_') + (index + 1), name, gradeDesc: npc ? swapped[grade] || grade : grade,
    category, quantity: 1, equipped: !!slot, equipSlot: slot || undefined, enhanceLevel,
    effect: '接下来的行动获得一层护盾。', appearance: '金属表面刻着细密的星纹。', updatedAt: 1,
  }));
}

async function scenario(browser, width) {
  const size = Number(width);
  const game = await openGame(browser, {
    keys: ['drpg-misc', 'drpg-items', 'drpg-npc'], models: ['text'],
    settings: { uiTheme: size === 390 ? 'paradise-light' : 'paradise-watch', allowAutoEquip: false, allowAutoEquipNpc: false },
    progress: s => ({ turn: read(s, 'drpg-misc').turnCount }), respond: () => '钟声渐远。林疏影将手中的短刃归鞘，沿着雨后的石阶走向营地。',
  });
  const { page, start, composer, button, errors, close } = game;
  const menu = page.getByRole('navigation', { name: '游戏功能' });
  const open = async label => {
    if (size < 1024) await button('功能菜单').click();
    await menu.getByText(label, { exact: true }).click();
  };
  const capture = async name => {
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(preview, name + '-' + width + '.png'), animations: 'disabled' });
  };
  async function checkShelf(total) {
    const shelf = page.locator('.quick-shelf').filter({ hasText: '物品栏' });
    const toggle = shelf.locator(':scope > button');
    const items = shelf.locator('[data-open-detail]');
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await items.count(), 0, '未展开时不应渲染物品名');
    assert.ok(!await page.getByText('黑曜石碎片 30', { exact: true }).isVisible());
    await capture('items-closed');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await items.first().waitFor();
    assert.equal(await items.count(), total);
    await capture('items-open');
    const filters = shelf.locator('select');
    await filters.first().selectOption('防具');
    await filters.last().selectOption('bag');
    assert.equal(await items.count(), 1);
    await shelf.getByText('霜纹手甲', { exact: true }).waitFor();
    await capture('items-filter');
    await filters.last().selectOption('equipped');
    assert.equal(await items.count(), 8);
    await filters.first().selectOption('all');
    await filters.last().selectOption('all');
    assert.equal(await items.count(), total);
    await shelf.getByText('黑曜石碎片 30', { exact: true }).click();
    const modal = page.locator('[data-sheet="ItemDetail"]');
    await modal.getByText('黑曜石碎片 30', { exact: true }).first().waitFor();
    await modal.locator('[data-sheet-close]').click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.click();
    await page.keyboard.press('Escape');
    assert.equal(await items.count(), 0);
  }

  async function checkLooks(board, npc, tones) {
    const subject = npc ? 'npc' : 'hero';
    const active = board.locator('.eq-look');
    const picker = board.locator('.eq-look-toggle');
    const lights = board.locator('.eq-fx-toggle');
    const next = board.locator('.eq-nav button').last();
    const previous = board.locator('.eq-nav button').first();
    const id = () => active.getAttribute('data-look');
    assert.equal(await id(), 'warrior');
    await picker.click();
    const gallery = board.locator('.eq-gallery');
    const choices = gallery.locator('button');
    const styles = await choices.evaluateAll(nodes=>nodes.map(n=>n.dataset.lookOption));
    assert.equal(new Set(styles).size, 12);
    const fits = async () => assert.ok(await board.evaluate(el => {
      const within = n => n.scrollWidth <= n.clientWidth + 1 && n.getBoundingClientRect().right <= innerWidth + 1;
      return within(el) && [...el.querySelectorAll('.eq-styles,.eq-styles button,.eq-look-bar,.eq-look-bar button,.eq-gallery,.eq-gallery button,.eq-lights,.eq-palette button')].every(within);
    }), '外观控件横向溢出 ' + width);
    await fits();
    await board.locator('.eq-look').scrollIntoViewIfNeeded();
    await capture(subject+'-looks');
    await gallery.locator('[data-look-option="'+(npc ? 'spellblade' : 'mage')+'"]').click();
    const chosen = npc ? 'spellblade' : 'mage';
    assert.equal(await id(), chosen);
    await lights.click();
    await fits();
    const colors = board.locator('.eq-palette button');
    assert.equal(await colors.count(), 7);
    for (const color of ['ember','jade','astral','rose','frost','gold','auto']) {
      await board.locator('[data-palette="'+color+'"]').click();
      assert.equal(await board.locator('.eq-palette [aria-pressed=true]').getAttribute('data-palette'), color);
      const now = await board.locator('[data-part="armor:head"]').evaluate(n=>getComputedStyle(n).getPropertyValue('--eq-tone').trim());
      assert.equal(now, tones['armor:head'], '光效影响了装备品质');
    }
    await board.getByRole('switch',{name:'动态光效'}).click();
    assert.equal(await active.getAttribute('data-motion'),'false');
    await capture(subject+'-light');
    await lights.click();
    await active.scrollIntoViewIfNeeded();
    await capture(subject+'-'+chosen);
    if (!npc) {
      await previous.click();
      assert.equal(await id(), 'warrior');
      await previous.click();
      assert.equal(await id(), styles.at(-1));
      await next.click();
      const seen = [];
      for (const style of styles) {
        assert.equal(await id(), style);
        const cards=active.locator('[data-style-option]');
        assert.equal(await cards.count(), 4);
        assert.equal(new Set(await cards.allTextContents()).size,4);
        await fits();
        for (let v=0;v<4;v++) {
          await cards.nth(v).click();
          assert.equal(await active.getAttribute('data-variant'), String(v));
          assert.equal(await active.locator('.eq-plate').count(),11);
          await active.scrollIntoViewIfNeeded();
          const { hits, parts, signature } = await board.locator('.eq-sentinel').evaluate(svg=>{
            const parts = [...svg.querySelectorAll('[data-part]')];
            const hits = new Set();
            const r=svg.getBoundingClientRect();
            const scale=Math.min(r.width/308,r.height/464);
            const startX = r.left + (r.width - 308*scale)/2;
            const startY = r.top + (r.height - 464*scale)/2;
            // 有效路径或填充才是命中区域，不能靠 SVG 包围盒判断。
            for (const el of parts) {
              const box=el.getBoundingClientRect();
              for(let i=0; i<60; i++) {
                const x=box.left+box.width*((i*37%61+.5)/61);
                const y=box.top+box.height*((i*41%67+.5)/67);
                if(document.elementFromPoint(x,y)?.closest('[data-part]')===el) {
                  hits.add(el.dataset.part);break;
                }
              }
              if(!hits.has(el.dataset.part)) {
                for(let y=0; y<464&&!hits.has(el.dataset.part); y+=4) for(let x=0; x<308; x+=4) {
                  if(document.elementFromPoint(startX+x*scale,startY+y*scale)?.closest('[data-part]')===el) {
                    hits.add(el.dataset.part);break;
                  }
                }
              }
            }
            return {
              hits:[...hits],
              parts:Object.fromEntries(parts.map(p=>[p.dataset.part,getComputedStyle(p).getPropertyValue('--eq-tone').trim()])),
              signature:[...svg.querySelectorAll('.eq-form path')].map(p=>p.getAttribute('d')).join('')
            };
          });
          assert.deepEqual(parts,tones,style+v+' 变更槽位颜色');
          assert.deepEqual(hits.sort(),Object.keys(tones).sort(),style+v+' 部位被遮挡');
          seen.push(signature);
          if (size===1280) {
            await page.mouse.move(1,1);
            await active.screenshot({ path:resolve(preview,'look-'+style+(v?'-'+v:'')+'.png'),animations:'disabled' });
          }
        }
        await next.click();
      }
      assert.equal(new Set(seen).size, 48, '每种职业具有独立的 SVG 轮廓');
      await next.click();
      assert.equal(await id(), chosen);
    }
    if(npc) await active.locator('[data-style-option="1"]').click();
    else assert.equal(await active.getAttribute('data-variant'),'3', '切换职业没有保留其风格');
    await picker.click();
    await gallery.locator('[data-look-option="warrior"]').click();
    await active.locator('[data-style-option="0"]').click();
    assert.equal(await id(), 'warrior');
    await lights.click();
    await board.getByRole('switch',{name:'动态光效'}).click();
    await lights.click();
  }

  async function checkGear(panel, npc) {
    const board = panel.locator('.eq-board');
    const figure = part => board.locator('[data-part="' + part + '"]');
    const pin = part => board.locator('button[data-slot="' + part + '"]');
    const file = npc ? 'npc-gear' : 'hero-gear';
    await board.waitFor();
    await board.locator('.eq-stage').scrollIntoViewIfNeeded();
    await capture(file);
    const fit = await board.evaluate(el => {
      const nodes = [...el.querySelectorAll('.eq-stage, .eq-slot, .eq-dock, .eq-auxiliary, .eq-accessories')];
      return el.scrollWidth <= el.clientWidth + 1 && nodes.every(e => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.right <= innerWidth + 1 && e.scrollWidth <= e.clientWidth + 1;
      });
    });
    assert.ok(fit, file + ' 槽位或按钮横向溢出');
    assert.equal(await board.locator('.eq-plate').count(), 11);
    assert.equal(await board.locator('.eq-plate[data-worn=true]').count(), 10);
    const tones = await board.locator('.eq-plate').evaluateAll(parts => Object.fromEntries(parts.map(part =>
      [part.dataset.part, getComputedStyle(part).getPropertyValue('--eq-tone').trim()])));
    assert.equal(tones['armor:head'], tones['armor:shoulder']);
    assert.notEqual(tones['armor:head'], tones['armor:upper']);
    assert.notEqual(tones['armor:upper'], tones['armor:lower']);
    assert.notEqual(tones['weapon:main'], tones['weapon:off1']);
    assert.equal(tones['armor:head'], npc ? '#99f6e4' : '#fde047');
    await checkLooks(board, npc, tones);
    await pin('armor:upper').focus();
    assert.equal(await figure('armor:upper').getAttribute('data-lit'), 'true');
    await figure('armor:head').click();
    const dismiss = npc ? panel.getByRole('button', { name: '卸下到储存空间' })
      : page.locator('[data-sheet="ItemDetail"]').getByRole('button', { name: '卸下', exact: true });
    await dismiss.waitFor();
    if (npc) await panel.locator('.nd-gear [data-sheet-close]').click();
    else await page.locator('[data-sheet="ItemDetail"] [data-sheet-close]').click();
    await pin('armor:hands').press('Enter');
    const picker = page.getByRole('dialog', { name: npc ? '选择人物装备' : '选择装备', exact: true });
    await picker.waitFor();
    const deviation = await picker.evaluate(el => {
      const b = el.getBoundingClientRect();
      return Math.max(Math.abs(b.left + b.width / 2 - innerWidth / 2), Math.abs(b.top + b.height / 2 - innerHeight / 2));
    });
    assert.ok(deviation < 2, '装备选择器未居中');
    await capture(file+'-pick');
    await picker.getByText('霜纹手甲', { exact: true }).click();
    await picker.waitFor({ state: 'hidden' });
    assert.equal(await figure('armor:hands').getAttribute('data-worn'), 'true');
    assert.equal(await figure('armor:hands').evaluate(el => getComputedStyle(el).getPropertyValue('--eq-tone').trim()), '#fb7185');
    await pin('armor:hands').click();
    await dismiss.click();
    if (!npc) await page.locator('[data-sheet="ItemDetail"] [data-sheet-close]').click();
    assert.equal(await figure('armor:hands').getAttribute('data-worn'), 'false');
    const dock = board.locator('.eq-dock');
    await dock.scrollIntoViewIfNeeded();
    assert.equal(await board.locator('.eq-slot:visible').count(), 20);
    assert.equal(await board.locator('.eq-racks, [data-slot^="treasure:"]').count(), 0);
    assert.equal(await board.locator('.eq-stage [data-slot="weapon:off1"]').count(), 1);
    const checkRow = async (group, keys, rows) => {
      const cells = await dock.locator(group + ' .eq-slot').evaluateAll(buttons => buttons.map(b => ({
        key: b.dataset.slot, top: Math.round(b.getBoundingClientRect().top),
        usable: !b.disabled && b.clientHeight >= 44 && b.clientWidth >= 44 && b.scrollWidth <= b.clientWidth + 1,
      })));
      assert.deepEqual(cells.map(c => c.key), keys);
      assert.ok(cells.every(c => c.usable), group + ' 槽位尺寸或交互不正确');
      assert.equal(new Set(cells.map(c => c.top)).size, rows, group + ' 排列不正确');
    };
    const rings = Array.from({ length: 6 }, (_, i) => 'accessory:#' + (i + 1));
    const rows = await board.evaluate(b => b.getBoundingClientRect().width >= 576 ? 1 : 2);
    await checkRow('.eq-auxiliary', ['weapon:off2', 'weapon:off3', 'vehicle:#1'], 1);
    await checkRow('.eq-accessories', rings, rows);
    assert.deepEqual(await dock.locator('.eq-accessories .eq-slot-name').allTextContents(), rings.map((_, i) => '饰品 ' + (i + 1)));
    const counter = dock.locator('.eq-dock-title span');
    assert.equal(await counter.innerText(), '2 / 6');
    const equip = async (key, name) => {
      assert.equal(await pin(key).locator('.eq-slot-empty').count(), 1);
      await pin(key).click();
      await picker.getByText(name, { exact: true }).click();
      await picker.waitFor({ state: 'hidden' });
      assert.equal(await pin(key).locator('strong').textContent(), name);
      assert.ok((await pin(key).getAttribute('aria-label')).includes(name));
    };
    await equip('accessory:#6', longRing);
    assert.equal(await counter.innerText(), '3 / 6');
    assert.equal(await pin('accessory:#6').locator('.eq-slot-quality').innerText(), '史诗级');
    assert.ok(await pin('accessory:#6').locator('strong').evaluate(n =>
      n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow === 'ellipsis'));
    await equip('weapon:off3', '珊瑚短剑');
    await equip('vehicle:#1', '银翼飞舟');
    assert.match(await pin('weapon:off1').getAttribute('aria-label'), /月影/);
    assert.match(await pin('weapon:off2').getAttribute('aria-label'), /长河焚星弓/);
    await checkRow('.eq-auxiliary', ['weapon:off2', 'weapon:off3', 'vehicle:#1'], 1);
    await checkRow('.eq-accessories', rings, rows);
    await dock.scrollIntoViewIfNeeded();
    await capture(file + '-rings');
    await pin('accessory:#6').click();
    await dismiss.click();
    if (!npc) await page.locator('[data-sheet="ItemDetail"] [data-sheet-close]').click();
    assert.equal(await counter.innerText(), '2 / 6');
    assert.equal(await pin('accessory:#6').locator('.eq-slot-empty').count(), 1);
    assert.match(await pin('accessory:#1').getAttribute('aria-label'), /星河坠/);
    assert.match(await pin('accessory:#2').getAttribute('aria-label'), /风哨/);
  }

  try {
    mkdirSync(preview, { recursive: true });
    await start('守夜人');
    const items = fixtures(false);
    await page.evaluate(({ items, npcGear }) => {
      const person = {
        id: 'C1', name: '林疏影', gender: '女', npcTag: '契约者', favor: 72, status: '正常',
        realm: '三阶|Lv.23', personality: '擅长追踪。', onScene: true, updatedAt: 1, extra: {}, items: npcGear,
      };
      localStorage.setItem('drpg-items', JSON.stringify({ version: 0, state: { items } }));
      localStorage.setItem('drpg-npc', JSON.stringify({ version: 0, state: { npcs: { C1: person } } }));
    }, { items, npcGear: fixtures(true) });
    await page.setViewportSize({ width: size, height: size === 320 ? 660 : size === 390 ? 844 : 980 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button('返回当前对话').click();
    await composer.waitFor();
    if (size >= 1024) await checkShelf(items.length); // 手机端通过独立的储存空间入口管理。
    await open('装备');
    const hero = page.getByRole('dialog', { name: '装备栏' });
    await checkGear(hero, false);
    await hero.locator('.eq-look-toggle').click();
    await hero.locator('[data-look-option="ranger"]').click();
    await hero.locator('[data-style-option="2"]').click();
    await hero.locator('.eq-fx-toggle').click();
    await hero.locator('[data-palette="rose"]').click();
    await hero.locator('.eq-fx-toggle').click();
    await button('关闭装备栏').click();
    await hero.waitFor({ state: 'hidden' });
    await open('装备');
    await hero.locator('[data-look="ranger"]').waitFor({timeout:4500});
    await hero.locator('.eq-fx-toggle').click();
    assert.equal(await hero.locator('.eq-look').getAttribute('data-variant'),'2');
    assert.equal(await hero.locator('[data-palette="rose"]').getAttribute('aria-pressed'),'true');
    await hero.locator('.eq-fx-toggle').click();
    await hero.locator('[data-part="armor:head"]').click();
    await page.locator('[data-sheet="ItemDetail"] [data-sheet-close]').click();
    await button('关闭装备栏').click();
    await hero.waitFor({ state: 'hidden' });
    await open('NPC');
    await page.locator('.nr-frame').getByText('林疏影', { exact: true }).first().click();
    const detail = page.getByRole('dialog', { name: '林疏影的档案' });
    await detail.waitFor({ timeout: 4500 });
    await detail.locator('.nd-nav button').filter({ hasText: /^装备/ }).click({ timeout: 3000 });
    await checkGear(detail, true);
    await detail.locator('.eq-look-toggle').click();
    await detail.locator('[data-look-option="oracle"]').click();
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await detail.locator('.eq-orbit').evaluate(n=>getComputedStyle(n).animationName), 'none');
    const saved=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('zhushen:equipment-look:v1:')).map(k=>JSON.parse(localStorage.getItem(k)).look));
    assert.deepEqual(saved.sort(),['oracle','ranger'],'主角与 NPC 没有独立保存外观');
    assert.deepEqual(errors, []);
    console.log('EQUIPMENT', width, 'OK', size >= 1024 ? '物品栏筛选、展开及收起，' : '', '主角、NPC、48 套造型、528 个部位、风格记忆、20 个常驻槽位和独立穿脱');
  } catch(e) {
    console.error(errors,(await page.locator('body').innerText()).slice(-680)); throw e;
  } finally {
    await close();
  }
}

run(scenario, ['1280', '390', '320']).catch(error => { console.error(error); process.exitCode = 1; });
