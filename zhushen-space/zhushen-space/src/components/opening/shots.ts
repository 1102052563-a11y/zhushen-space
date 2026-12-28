// 烙印是闪回的固定锚点，战斗时仅额外预解码下一幕。
const sources = import.meta.glob<string>('../../assets/opening/opening-[0-9][0-9].webp', {
  eager: true, query: '?url', import: 'default',
});

type Weather = 'ember' | 'rain' | 'bubbles';
// 灯光和刀锋沿原画坐标取样，切换屏幅时与人物保持对齐。
type LightPoint = [x: number, y: number, radius: number, effect?: 'glow' | 'sparks' | 'seal', tint?: string];
type Trace = [x: number, y: number, endX: number, endY: number, tint: string];

export interface Shot {
  src: string;
  world: string;
  name: string;
  description: string;
  light: string;
  ink: string;
  weather: Weather;
  duration: number;
  lights: LightPoint[];
  traces: Trace[];
}

export const numberOf = (index: number) => String(index + 1).padStart(2, '0');

function shot(id: string, world: string, name: string, description: string, light: string, ink: string, weather: Weather, duration: number,
  lights: LightPoint[], traces: Trace[] = []): Shot {
  return { src: sources[`../../assets/opening/opening-${id}.webp`], world, name, description, light, ink, weather, duration, lights, traces };
}

export const shots: readonly Shot[] = [
  shot('01', '轮回乐园', '契约烙印', '披猩红斗篷、着黑金甲的持刀契约者背对镜头，仰望黑铁城上空的血红双刃烙印。', '#ff5347', '#aa0a11', 'ember', 2300,
    [[.501, .538, .095], [.501, .263, .11], [.498, .65, .044, 'glow', '#ff3c14']],
    [[.5, .08, .501, .534, '#ff3825'], [.553, .777, .638, .895, '#ff7442']]),
  shot('02', '拉莱耶 · 巨浪', '克苏鲁', '克苏鲁从拉莱耶的巨浪中升起，蓝金甲胄的秘术师召出悬浮法典，在潮水前举起金色法印。', '#86e6cd', '#0b6858', 'rain', 2800,
    [[.529, .531, .062, 'seal', '#ffdc85'], [.607, .181, .041], [.544, .179, .045],
      [.494, .656, .04, 'glow', '#46baff'], [.401, .64, .063, 'glow', '#ffcb69']]),
  shot('03', '拉莱耶 · 深潜', '克苏鲁', '身披动力潜甲的契约者被卷入深海，在克苏鲁的触腕之间举起一束红色信号焰。', '#87dffb', '#085578', 'bubbles', 2100,
    [[.535, .577, .13, 'glow', '#ff3821'], [.541, .144, .04, 'glow', '#ffcf82'], [.647, .14, .04, 'glow', '#ffcf82'],
      [.501, .726, .052, 'glow', '#00ecef'], [.441, .928, .042], [.51, .92, .042]],
    [[.535, .585, .566, .321, '#ff7b50']]),
  shot('04', '拉莱耶 · 交锋', '克苏鲁', '红雷劈下，黑金甲的契约者在倾覆的石阶上挥刀架住克苏鲁的巨爪。', '#ff9966', '#9e200d', 'rain', 2800,
    [[.548, .555, .125, 'sparks', '#ffad57'], [.539, .203, .034], [.612, .198, .034], [.462, .644, .044, 'glow', '#ff3612']],
    [[.539, .567, .727, .414, '#ff917c']]),
];

export const wrap = (index: number) => (index % shots.length + shots.length) % shots.length;
