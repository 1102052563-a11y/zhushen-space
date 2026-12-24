# 七座乐园的美术设定

在「角色创建」切换所属乐园即可预览。「设置 → 界面外观美化 → 主题 → 乐园风格」可选跟随或固定。未建档时沿用青光色，自定义乐园用无名星图。固定外观与存档所属乐园分开，世界名、所属乐园与剧情保持原值。旧版本已保存的普通配色继续有效。

## 从原著到界面

章节和行号以项目所附的[《轮回乐园》精校版](../../lunhui-wiki/轮回乐园（精校版）.txt)为准。下表把可以核实的设定和本次创作的画面分开。标题旁的短句为原创题记。

| 乐园 | 原著线索 | 画面与操作面板 |
| --- | --- | --- |
| 轮回 | 第 19 卷第 75 章《噬灭层》112189–112198 行，血红 ф。第 3 章《自由之国》107290–107292 行，力量与自由 | 刀锋劈入血环，黑铁城横跨断谷。标题略向前倾，窄角与血红斜切线呼应刃锋。 |
| 死亡 | 第 52 卷第 22 章 296201 行，灰色 ￡。第 44 卷第 88 章《比拼魅力属性》247544–247548 行，条码、杀手和游侠 | 灰钢炮台、冷白准星和琥珀灯。方正粗字、窄边与条码刻度模拟军械编号。 |
| 圣域 | 第 19 卷第 3、75 章，多教派与金色 =)。第 45 卷第 29 章 256819–256820 行，深邃暗金 | 把弧与双杠嵌入神龛。玫瑰窗、酒红色阴影与金箔交织线构成烛光中的圣堂。 |
| 天启 | 第 19 卷第 75 章，天蓝 €。第 33 卷第 25 章 176266 行、247544–247548 行，矿产与采矿 | 蓝晶穿出云层，采矿城沿着阶梯矿脉展开。锐角折线、冰色切面与斜向晶格贯穿界面。 |
| 圣光 | 第 45 卷第 29 章，温和淡金。175279、247544–247548 行，治疗系众多 | 原文未查到可确认的烙印字形，使用原创羽翼与光瓣。象牙白纸面、金羽圣泉与柔和圆角区分于圣域。 |
| 曙光 | 第 3950 章《守望》359517–359541 行，黑雷与黑铁宫殿。第 3997 章《注视》368016 行，黑色 Ξ | 三座悬浮断层、裂隙与黑雷呼应 Ξ。薄紫天光用来衬托黑铁，边框刻意断开。 |
| 守望 | 第 3950 章《守望》，Θ、铁灰建筑、阶梯城区与钟塔。第 54 卷第 7 章《大沼泽》351058–351069 行，重装骑士与守护者 | 在盾中嵌入钟面刻度，铜绿灯光穿过雨雾。面板采用压低的拱角和黄铜分度线。 |

## 资产与维护

- 七幅原创静态场景由内置 ImageGen 生成，随应用发布的 [WebP 文件](src/assets/paradise/) 可离线加载。更换乐园不需要发起生成请求。纹章由 [ParadiseSeal.tsx](src/components/ParadiseSeal.tsx) 绘制，边角与刻度见 [ParadiseDesign.tsx](src/components/ParadiseDesign.tsx) 及[样式表](src/components/ParadiseDesign.css)。
- [主题表](src/systems/paradiseThemes.ts) 集中管理色值、画面焦点和题记。创角在弹窗内预览，跟随模式读取当前档案，手选主题优先。阅读区降低插画亮度或对比度，沿用玩家设置的正文字体与排版。
- 六枚有原文依据的符号经过几何重绘。构图、题记、纹饰和补充色彩均为艺术演绎。

## 生成提示词

每幅原图使用下面的通用构图要求，后接该乐园的独立画面描述。

Use case: stylized-concept. Create ONE finished original ultra-wide panoramic environmental painting, landscape 2.75:1 or widest possible for a cinematic chapter banner. An atmospheric hand-painted world, confident dramatic shapes, delicate engraved line detail on architectural edges, poetic painterly lost edges and atmospheric perspective, selective spectacular glowing highlights. Art direction for an elegant dark fantasy Chinese novel RPG, like a collector's album of fine art landscape prints. Stage the distinctive landmark on the RIGHT at 67% of the frame, mostly within the horizontal middle third of the canvas; horizon halfway up. The LEFT THIRD is deep and subdued for later typography but is still a full continuous environment. Clear silhouette, specific art-directed palette, tangible scale, rich brushwork. Full bleed. No people, no recognizable IP, no typography, no characters or writing, no text, no UI, no bars, no frames or logos. 

### 轮回乐园

A blood-red blade-slit of light slices vertically through a vast fractured dark iron ring, suspended in smoke over a black metal megacity on the far side of a chasm. Thin red lightning discharge through the clouds and black spires below. Fierce backlit slashes of blood vermilion, very deep ink-black foreground, scattered cinders suspended in mist, torn black flags leaning in the wind. Eastern ink wash meets jagged blackened industrial iron, terrifying quiet and ruthless, a powerful crisp vertical stroke through the circle.

### 死亡乐园

Blackened steel and silver-gray cold industrial war citadel. Right-of-center a gigantic brutalist armored mobile fortress, a gunmetal battleship fused with a medieval keep, layered parapets bristling with colossal long cannon barrels pointing up left into storm-wracked gray sky. Strong low angle across lines of boxy steel military vehicles on ash-covered ground. Windblown dust, white lightning and pale cold backlight through gun smoke, a small line of dim amber viewport lights, weathered cast metal. Hard-edged military discipline, severe atmospheric monochrome charcoal, gunmetal nickel, ice-gray. No skulls or bones.

### 圣域乐园

The cavernous inner sanctum of a fanatical ancient religious order, a colossal deeply shadowed baroque cathedral of black marble. Ornately etched massive pointed arches receding behind an elaborate dark gold tabernacle, its enormous blazing antique gold filigree rose window high on the RIGHT, thousands of tiny votive candles like molten gold below, vertical wine-burgundy banners and fine chains swinging in smoky shadow. Tangible haloes of fragrant incense and narrow amber god rays. Dark amber chiaroscuro, old gold, black plum and garnet. Solemn and secret, luminous with menace. No Christian crosses, no writing.

### 天启乐园

A breathtaking azure crystal mine in the sky, a floating mountain of monumental translucent sapphire quartz shards and pale turquoise mineral facets suspended above a terraced dark quarry. Gossamer brass aqueducts, tiny suspended sky-trains and dirigibles winding between floating islets. Deep ultramarine and glacial cerulean, minute warm brass glints. Crisp refractive angles catch luminous morning sky. Beautiful optimistic air and precious wealth, vast awe, fine mineral dust in the sunbeams, gorgeous broken prismatic light.

### 圣光乐园

A serene elevated sanctuary of healing suspended in a soft opalescent sky. A beautiful colossal ivory marble angelic WING sculpture like a giant curling white feather with individually carved gilded pinions, arches diagonally up from an ornate white stone spring, high on the right. Pearl temples, winding white bridges and distant waterfalls dissolve into morning cloud. Floating white flower petals and warm champagne sun specks. Exquisite fine gold trims. Pearl white and honey light in strong contrast against a soft cool muted dark sage and peacock-green foreground arch on far left. Graceful, holy, restorative, opalescent and uplifting. No human figures.

### 曙光乐园

The ruins of a fallen dimensional paradise, the pitch-black angular imperial palace of a dethroned power torn loose from gravity on the right. It breaks into vast floating fractured iron slabs. Three isolated black horizontal monoliths hover stacked one above another as a strong focal silhouette, silhouetted against a gorgeous narrow band of brilliant pale lilac dawn light in a deep lavender sky split by jagged BLACK lightning. Violent dark purple cloud spiral, shattered mirror reflections over a silent void, ruined steps disappearing into blank space. Color scheme is jet-black iron, pale wisteria, cold mauve, eerie luminous ash. Haunting, otherworldly negative space.

### 守望乐园

A sentinel city's colossal iron-gray CLOCKTOWER with a huge intricate illuminated round pale mint clock face rising steeply above layers of iron-roofed terraced streets and immense staircases climbing into fog. The clock face is near x=69%, y=43%. Arched iron bridges, watchfires on the stairs, tiny warm window lights receding in endless stepped grey slate city. Atmospheric perspective in cold rainy dusk, patina, ink blue, dark steel, sea-green verdigris, silver mist and muted warm amber lights. Brittle melancholy, resilient and disciplined, the dreamlike noble quiet of a city guarding the edge of time. Abstract tick marks only, no numerals or lettering.
