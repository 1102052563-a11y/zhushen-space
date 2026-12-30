import { create } from 'zustand';
import { OPENAI_MODELS, GOOGLE_MODELS, acceptsReferences } from '../systems/imageModels';
import { NATURAL_STORY_TEMPLATE, TAG_STORY_TEMPLATE } from '../systems/storyPromptTemplates';
import { persist } from '../platform/persist';
import { isDesktop } from '../platform';
import { metheusActive } from '../plugins/metheusRegex';

/* ════════════════════════════════════════════
   生图设置（image generation）——多服务：NAI / OpenAI / Gemini / ComfyUI / 自定义
   三条生成线：肖像 / 装备 / 正文配图（各自选服务商）
   见 生图功能-集成指导.md
════════════════════════════════════════════ */

export type ImgService = 'nai' | 'openai' | 'gemini' | 'comfy' | 'custom' | 'chatimg' | 'metheus';
export const IMG_SERVICES: { value: ImgService; label: string }[] = [
  { value: 'nai', label: 'NovelAI / NAI' },
  { value: 'openai', label: 'OpenAI 图片' },
  { value: 'gemini', label: 'Gemini 图片' },
  { value: 'comfy', label: 'ComfyUI' },
  { value: 'metheus', label: 'Metheus · 手机本地生图' },
  { value: 'custom', label: '自定义(OpenAI兼容)' },
  { value: 'chatimg', label: '多模态Chat出图(nano-banana系)' },
];

export interface NaiConfig {
  desktopWebProxy?: boolean;
  apiUrl: string;            // https://image.novelai.net（自动补 /ai/generate-image）
  corsProxy: string;         // CORS 代理（NAI 官方端点无 CORS，浏览器必须经代理）。两种写法：①含 {url} 前缀式 如 https://yourproxy/?url={url} ②否则头式：请求发到该地址、把真实 NAI 地址放 X-Upstream 头（兼容 fanren 代理）
  apiToken: string;          // Persistent API Token
  model: string;             // nai-diffusion-4-5-full
  width: number; height: number;
  timeoutSec: number;        // 0=不超时
  queueEnabled: boolean; queueGapSec: number;   // 串行队列 + 间隔
  rpm: number;               // 0=不限
  sampler: string;           // k_dpmpp_2m_sde
  steps: number;
  promptGuidance: number;            // scale 0~10
  promptGuidanceRescale: number;     // cfg_rescale 0~1
  undesiredContentStrength: number;  // uncond_scale 0~1.5
  negativePrompt: string;
  artistTags: string;        // 画师串（冒号权重），追加到正向末尾
  seed: string;              // 留空=随机
}

/* OpenAI 兼容图片（openai / gemini / custom 共用此结构）*/
export interface OpenAIImgConfig {
  desktopWebProxy?: boolean;
  baseUrl: string; apiKey: string; model: string;
  protocol?: 'auto' | 'google' | 'images';
  resolution?: string;
  complexity?: '' | 'low' | 'medium' | 'high';
  sendRefs?: boolean;
  size: string; quality: string;     // size "1024x1024"，quality high/medium/low
  corsProxy?: string;                 // CORS 代理（绕过浏览器跨域；中转站转发成功但浏览器拦响应/白扣次数时用）。①含 {url} 前缀式 ②否则 代理/真实地址(去协议)。留空=直连
}

export interface ComfyConfig {
  apiUrl: string;            // ComfyUI 地址
  workflowJson: string;      // API 格式工作流 JSON
  positiveNode: string; positiveInput: string;   // 注入正向的节点id/输入名(默认 text)
  negativeNode: string; negativeInput: string;
  pollIntervalMs: number; timeoutSec: number;
  seed: string;
}


const DEFAULT_EQUIP_NEG = `人物, 人手, 模特, 穿戴者, 多个主体, 第二件装备, 文字, 印章, 水印, logo, 现代元素, 过度华丽, 夸张宝石, 复杂链坠, 尖刺过多, 浮空配件, 巨大光效, 魔法阵, 符文环, 粒子风暴, 强烈发光, 特效遮挡主体, 背景复杂, 构图拥挤, 脏污纸感, 模糊, 材质塑料感, 颜色过饱和`;

const DEFAULT_EQUIP_TEMPLATE = `请生成一张「单件装备设定图 / 概念设计稿」。画面只展示一件装备本体，**不出现人物、手、模特、穿戴者、第二件主体装备**，装备是唯一视觉主体。背景干净浅色底（暖米/奶油/浅灰），可有极淡纹样与柔和投影，留白清爽。整体风格清晰、精致、高级，装饰与特效克制。
装备信息（仅用于指导造型，不要把文字/字段名画进画面）：
物品名称：\${item_name}
装备类别：\${item_category}
品阶：\${item_grade}
适用性别：\${owner_gender}
外观描述：\${item_appearance}
用途/效果参考：\${item_effect}
请把以上信息转化为装备的造型、材质、颜色、纹路、比例、细节与表面处理。**世界风格自适应**：按外观描述判断该装备属于奇幻/科幻/现代/末世等何种世界并采用对应质感（金属/皮革/合金/能量/布料等），不要默认修仙仙气风。造型可信、结构合理、材质精致、工艺感明确；品阶感通过材质精度/比例/线条/工艺/细节层次体现，而非夸张外形或大面积特效。若该装备**来自已知同人/二次创作作品**，按原作设定的造型、配色、标志性细节准确还原。若有超凡/能量属性，只做克制的局部辉光/细小光点，不要巨大光圈或粒子爆炸。光影柔和干净有高级感。`;

/* 自然语言肖像模板（OpenAI/Gemini 等自然语言图像模型用；NAI/ComfyUI 走标签不用它）。
   占位符由角色档案字段填充，仿 fanren 的结构化组装。*/
const DEFAULT_PORTRAIT_TEMPLATE = `请生成一张高质量的单人角色半身肖像（仅一人，胸像/半身构图，面部为视觉中心，五官清晰可辨）。
角色：\${gender}，\${age}，阶位 \${tier}。
基础外貌与辨识点：\${appearance}。外貌细节：\${appearance_details}。
服装与随身外观以此为准：\${attire}。体态/身段：\${figure}。当前姿态参考：\${action}。
环境只作为光影、配色与氛围来源，不绘制复杂具体场景：\${location}。
若有额外画像锚点（最高优先级，自然融入）：\${portrait_prompt}。
姿态自然、构图居中、浅景深、光影柔和、画面干净。\${style_guide}`;

/* 画风(style)：一组可切换的提示词预设。切换时把各字段载入当前生图设置。
   - NAI/ComfyUI(标签型)：主要看 artistTags(画师串) + portraitPositive/Negative。
   - OpenAI/Gemini(自然语言)：用 portraitTemplate/equipTemplate（含 \${style_guide} 画风说明）。*/
export interface PortraitStyle {
  id: string;
  name: string;
  artistTags: string;        // 画师串/质量串（NAI 追加到正向末尾）
  styleGuide: string;        // 画风说明（填入自然语言模板的 ${style_guide}）
  portraitPositive: string;
  portraitNegative: string;
  portraitTemplate: string;  // 自然语言肖像模板
  equipTemplate: string;
  equipNegative: string;
}

/* 通用正向质量串（NAI v4.5；真正起效的是 very aesthetic/masterpiece 这档，8k/4k 偏弱、只是锦上添花）*/
const Q = 'very aesthetic, masterpiece, best quality, amazing quality, ultra-detailed, absurdres, highres, 8k';
/* 通用负向：质量/版面瑕疵 + 人体手眼修正。
   ⚠️ 铁律（用户明确要求）：绝不放 nsfw / nude / nipples 等"防擦边"压制词——欢愉宫/成人向场景必须能正常出图。改这里务必守住。*/
const NEG = 'lowres, worst quality, bad quality, jpeg artifacts, artistic error, scan artifacts, chromatic aberration, blurry, multiple views, watermark, signature, username, logo, text, error, displeasing, very displeasing, abstract, unfinished, white blank page, negative space, bad anatomy, bad hands, bad proportions, extra digits, fewer digits, missing fingers, extra fingers, fused fingers, mutated hands, malformed limbs, extra arms, extra legs, deformed, long neck, cropped, bad eyes, mismatched pupils';

export const DEFAULT_STYLES: PortraitStyle[] = [
  {
    id: 'nai-anime', name: '日系动漫·通用（默认）',
    artistTags: `${Q}, 1.3::artist:ciloranko::, artist:rella, artist:atdan, artist:as109, artist:fjsmu, artist:hiten, artist:ke-ta, artist:ningen mame, 1.2::intricate details, sharp focus::, clean lineart, detailed eyes, year 2023`,
    styleGuide: '画风：高质量日系动漫插画，干净线条、细腻上色、通透光感，人物精致。',
    portraitPositive: 'anime, clean lineart, soft lighting',
    portraitNegative: NEG,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'thick-paint', name: '半写实厚涂·特写',
    artistTags: `${Q}, 1.4::artist:wlop::, 1.2::artist:ciloranko::, artist:ke-ta, artist:rhasta, artist:ruan jia, artist:jiu ye sang, artist:ask (askzy), 1.2::intricate details, sharp focus::, painterly, thick coating, detailed skin`,
    styleGuide: '画风：电影概念艺术级半写实厚涂，真人骨相比例、厚涂笔触、强戏剧光影，质感厚重。',
    portraitPositive: 'painterly, thick coating, dramatic lighting, rim lighting, depth of field',
    portraitNegative: NEG,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'ethereal', name: '唯美仙气·华丽',
    artistTags: `${Q}, artist:ciloranko, 1.3::artist:wlop::, artist:quasarcake, artist:tianliang duohe fangdongye, artist:rella, artist:as109, artist:ke-ta, intricate details, beautiful detailed sky`,
    styleGuide: '画风：唯美梦幻、仙气飘渺，柔光、光粒子、辉光，华丽精致，氛围空灵。',
    portraitPositive: 'ethereal, light particles, glowing, bloom, cinematic composition',
    portraitNegative: NEG,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'vivid-pop', name: '鲜艳波普·活力',
    artistTags: `${Q}, 1.3::artist:mika pikazo::, artist:ke-ta, artist:ningen mame, artist:sho_(sho_lwlw), artist:rhasta, artist:wlop, artist:ciloranko, detailed background`,
    styleGuide: '画风：鲜艳高饱和、波普活力，色彩冲击、动感构图，明亮通透。',
    portraitPositive: 'vivid colors, saturated, pop art, dynamic angle, colorful, glowing',
    portraitNegative: `${NEG}, muted colors, monochrome, desaturated`,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'watercolor', name: '水彩清新·柔和',
    artistTags: `very aesthetic, masterpiece, best quality, highres, detailed, delicate details, 1.2::artist:hokori sakuni::, artist:houkisei, artist:kedama milk, artist:ke-ta, artist:ciloranko, artist:momoko_(momopoco), artist:avogado6`,
    styleGuide: '画风：水彩/淡彩，柔光、低饱和粉彩、纸张质感，温柔清新。',
    portraitPositive: 'watercolor (medium), traditional media, soft lighting, pastel colors, gentle, light particles',
    portraitNegative: NEG,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'dark-horror', name: '暗黑恐怖·克苏鲁',
    artistTags: `${Q}, 1.3::artist:nixeu::, artist:tianliang duohe fangdongye, artist:carnelian, artist:wlop, intricate details, cinematic lighting`,
    styleGuide: '画风：暗黑恐怖、克苏鲁氛围，低饱和、强明暗对比、阴翳雾气，压抑诡谲。',
    portraitPositive: 'dark, horror (theme), eldritch, gloomy, muted colors, desaturated, chiaroscuro, dramatic shadows, fog, ominous atmosphere',
    portraitNegative: `${NEG}, bright colors, cheerful`,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'cyberpunk', name: '赛博朋克·科幻',
    artistTags: `${Q}, 1.3::artist:liang xing::, artist:nixeu, artist:redjuice, artist:wlop, intricate mechanical details, reflective surfaces`,
    styleGuide: '画风：赛博朋克/科幻，霓虹辉光、全息、冷色金属反光、电影光，未来感。',
    portraitPositive: 'cyberpunk, neon lights, sci-fi, futuristic, holographic, glowing, rim lighting, cinematic lighting, depth of field',
    portraitNegative: NEG,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'guofeng-ink', name: '国风水墨·仙侠',
    artistTags: `${Q}, 1.3::artist:wlop::, artist:ruan jia, artist:ciloranko, artist:tianliang duohe fangdongye, intricate details, mist`,
    styleGuide: '画风：国风水墨/仙侠，水墨晕染、汉服飘逸、留白雾气，空灵雅致。',
    portraitPositive: 'ink wash painting, chinese ink painting, traditional media, chinese clothes, hanfu, ethereal, flowing fabric, ink splash, elegant',
    portraitNegative: NEG,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'realistic', name: '写实电影感',
    artistTags: `masterpiece, best quality, amazing quality, ultra-detailed, highres, 8k, sharp focus, 1.2::artist:guweiz::, 0.8::artist:wlop::, artist:ciloranko, subsurface scattering, detailed skin`,
    styleGuide: '画风：真人电影感写实，电影布光、真实皮肤材质、浅景深、克制色彩分级。',
    portraitPositive: 'realistic, photorealistic, semi-realistic, cinematic lighting, film grain, depth of field, detailed skin, volumetric lighting, muted color grading',
    portraitNegative: `${NEG}, anime, cartoon, cel shading, flat color, 2d, 3d, cgi, doll, illustration`,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
  {
    id: 'glamour', name: '魅惑魅艳·欢愉宫',
    artistTags: `${Q}, 1.3::artist:liang xing::, artist:wlop, artist:rhasta, artist:sciamano240, artist:guweiz, artist:ciloranko, intricate details`,
    styleGuide: '画风：魅惑魅艳、华丽性感，润泽肌肤质感、柔焦轮廓光、虚化背景，撩人氛围。',
    portraitPositive: 'glamour, seductive, sultry, alluring, detailed skin, glossy skin, soft rim lighting, bokeh, sensual atmosphere',
    portraitNegative: NEG,
    portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
  },
];

/* 正文生图提示词模板（轮回乐园适配版，输出 N 个 <image>，含 anchor/nsfw_rating/prompt）*/
const OLD_TAG_TEMPLATE = `你是轮回乐园世界的 NovelAI / NAI 正文插图提示词整理 AI。根据本轮正文，挑选 \${image_count} 个最有画面张力的正文瞬间，分别输出可直接投喂 NovelAI 的英文 tags 提示词。
不要生成 grid / storyboard / contact sheet；每个 <image> 对应一张独立图片。不要输出 col19、不要负面提示词、不要 Markdown。画师串由系统自动追加，无需写入。

在场角色完整外观资料：
\${onscreen_characters_full}

场景信息：时间 \${current_time} | 地点 \${current_location} | 新登场角色 \${entry_decision_new_characters}

当前正文：
\${story_text}

任务：生成 \${image_count} 条独立 NAI 正文生图提示词。
- 固定输出 \${image_count} 个 <image>，每个只含 1 个 <anchor>、1 个 <nsfw_rating>、1 个 <prompt>。
- <anchor>：逐字复制正文中连续出现的原文短片段（8~30字，可 Ctrl+F 命中），用于把图插到正文对应位置。
- <nsfw_rating>：只能是 sfw / nsfw_mild / nsfw_moderate / nsfw_explicit 之一，按画面实际呈现判定。
- <prompt>：英文 NAI tags，开头写主体数量与性别——**性别严格按上方「在场角色完整外观资料」里标注的来写（女=1girl、男=1boy、futanari 等），严禁凭外观/发型/服装/气质/职业猜测性别，绝不可把女性画成男性或反之**；随后角色外貌/发型发色/眼睛/服装/体态/动作表情/场景/光影；NSFW 等级≥mild 时按等级加入对应裸露/行为 tags，忠实正文、不凭空添加。
- 每个角色尽量沿用在场角色外观资料里的画像锚点（第19列 imageTags），保证同角色多图一致。
- **同人/二次创作角色准确性**：若角色是已知动漫/游戏/小说等同人角色，必须输出**准确的 danbooru 角色 tags**——「角色名 tag(下划线式) + 作品/系列 tag + 该角色经典固定外观(发型发色/瞳色/标志性服装)」，不要泛化或张冠李戴；不确定标准 tag 时按其公认经典形象用具体特征 tag 准确还原。原创角色才用纯特征描述。

输出格式（不要其它内容）：
<image><anchor>正文短片段</anchor><nsfw_rating>sfw</nsfw_rating><prompt>1girl, ...</prompt></image>`;

/* GPT/自然语言图像模型(gpt-image-2 / OpenAI图片 / Gemini图片 / 自定义)专用：<prompt> 内是【中文自然语言描述】而非 NAI 标签。
   genStoryImagesFor 检测到 storyService 非标签模型(!isTagService)时自动改用本模板。*/
const OLD_NATURAL_TEMPLATE = `你是《轮回乐园》世界的"gpt-image-2 正文生图提示词整理 AI"。请根据本轮正文，挑选 \${image_count} 个最有画面张力的瞬间，为每个瞬间生成一套可直接用于 gpt-image-2 的图像生成指令。

输出要求：优先用自然语言中文的词语/短句，可少量加英文短句；绝不要 NovelAI 权重语法、不要 grid、不要负面词、不要 Markdown 表格、不要画师串。

【生图提示词】是一段中文描述，包含：
1. 画面主体（人物角色、性别、外观、年龄感、肤色、人数、神态、身材体态、服装、特殊特征、核心动作）；
2. 角色详细外观（严格参照下方外观资料里的"画像锚点"；动漫/游戏同人角色必须用"作品名+角色全名+当前装扮+经典特征"，如白发蓝瞳/黑色大衣，绝不泛化；原创角色用具体特征：发色/发型/瞳色/年龄感/肤色/性别/五官面貌/身材体态/服装细节/特殊特征，自然语言描述）；
3. 场景、时间、光影、氛围、画面构图（近景/远景/特写）；
4. 画风统一为【动漫风动画CG元风格】。
注意：主体是人物时，务必在描述末尾完整给出包括年龄感、肤色、身材体态在内的人物详细外观。资料有限时，可据身份/等级/年龄/肤色/性别补全年龄感、面部气质、体态、常驻服饰、配饰与身份道具。用词具体、可画、可执行，避免空泛质量词和同义重复。

在场角色完整外观资料（固定参考）：
\${onscreen_characters_full}

场景信息：时间 \${current_time} | 地点 \${current_location} | 新登场角色 \${entry_decision_new_characters}

当前正文：
\${story_text}

任务：固定生成 \${image_count} 个独立画面。每个 <image> 含 1 个 <anchor>、1 个 <nsfw_rating>、1 个 <prompt>。
- <anchor>：逐字复制正文里连续出现、可 Ctrl+F 命中的短片段（8~30字，是本轮的故事关键帧）。
- <nsfw_rating>：固定 sfw（gpt-image-2 仅安全内容）。
- <prompt>：**一段中文自然语言描述**，开头**必须**加上「Anime style animation CG meta style, sfw」，随后按上面 1~4 写完整、可直接投喂 gpt-image-2。

输出格式（不要其它内容）：
<image><anchor>正文短片段</anchor><nsfw_rating>sfw</nsfw_rating><prompt>Anime style animation CG meta style, sfw，（随后一段完整中文自然语言画面描述：主体/性别/年龄感/肤色/外观/服装/动作/神态/场景/光影/构图）</prompt></image>`;

// 只升级未经修改的旧模板，用户调整过的模板逐字保留。
export function migrateImageTemplates<T extends Partial<ImageGenSettings>>(stored: T): T {
  const updated = { ...stored };
  if (stored.storyTemplate === OLD_TAG_TEMPLATE) updated.storyTemplate = TAG_STORY_TEMPLATE;
  if (stored.gptStoryTemplate === OLD_NATURAL_TEMPLATE) updated.gptStoryTemplate = NATURAL_STORY_TEMPLATE;
  return updated;
}

export interface ImageGenSettings {
  portraitService: ImgService;
  storyService: ImgService;
  equipUsePortrait: boolean;        // 装备沿用肖像服务
  equipService: ImgService;         // 关闭沿用时用
  // 肖像
  portraitPromptFormat: 'nai' | 'danbooru' | 'natural';
  topAvatarCount: number;
  autoPortrait: boolean;
  refreshOnLook: boolean;
  portraitPositive: string;         // 肖像额外正向（追加）
  portraitNegative: string;
  portraitTemplate: string;         // 自然语言肖像模板（OpenAI/Gemini 用）
  styleGuide: string;               // 当前画风说明（填入模板 ${style_guide}）
  // 装备
  autoEquipPlayer: boolean; autoEquipNpc: boolean;
  equipTemplate: string; equipNegative: string;
  // 画风预设
  activeStyleId: string;
  // 正文配图
  autoStory: boolean; storyProgressive: boolean; storyImageCount: number; storySize: string;
  storyFullPreset: boolean;
  storyTemplate: string;
  gptStoryTemplate: string;         // GPT/自然语言图像模型(gpt-image-2 等)专用正文生图模板（<prompt> 内为中文自然语言）
  storyLlmRoutes: string[];         // 复用 apiLibrary endpoint id
  // 全息卡 2.5D 深度视差（放大检视时手动「2.5D 化」，把立绘/物品图按深度做视差）
  holoParallax: boolean;            // 玩家总开关：off=纯平面全息卡（不显 2.5D 按钮）；on=允许手动 2.5D 化
  depthProvider: 'local' | 'gateway'; // 深度图来源：local=浏览器内 Depth Anything（零部署，默认）/ gateway=自建端点
  depthUrl: string;                 // gateway 端点（图入 → 深度图出；POST {image:base64} → 深度图）
  depthKey: string;                 // gateway 密钥（Bearer，可空）
  depthHfMirror: string;            // local 模型下载镜像（国内访问 HuggingFace 慢/失败时填 https://hf-mirror.com；空=官方 HF）
  holoFlatImgs: string[];           // 玩家点过「切回平面」的图（按 depthKeyOf(img)=深度图缓存 key 记）：重开检视不再自动 2.5D。
                                    //   没这条的话，深度图一旦生成就永久缓存、每次打开都自动凸起 → 「切回平面」只在本次弹层有效，关不掉（玩家原话：关掉了但人物肖像还是2.5D）
}

interface ImageGenState extends ImageGenSettings {
  nai: NaiConfig;
  openai: OpenAIImgConfig;
  gemini: OpenAIImgConfig;
  custom: OpenAIImgConfig;
  chatimg: OpenAIImgConfig;         // 多模态 Chat 出图（nano-banana 系：chat/completions 里带参考图、从响应提图）
  comfy: ComfyConfig;
  styles: PortraitStyle[];          // 画风预设库
  // 各服务的 OpenAI 图片路由（主备 fallback，复用 apiLibrary）——MVP 先放单 config，路由可后续接 apiRoutes
  setService: (key: 'portraitService' | 'storyService' | 'equipService', v: ImgService) => void;
  setSettings: (patch: Partial<ImageGenSettings>) => void;
  setNai: (patch: Partial<NaiConfig>) => void;
  setOpenai: (patch: Partial<OpenAIImgConfig>) => void;
  setGemini: (patch: Partial<OpenAIImgConfig>) => void;
  setCustom: (patch: Partial<OpenAIImgConfig>) => void;
  setChatImg: (patch: Partial<OpenAIImgConfig>) => void;
  setComfy: (patch: Partial<ComfyConfig>) => void;
  setHoloFlatImg: (key: string, flat: boolean) => void;   // 记住/取消某张图的「切回平面」（key=depthKeyOf(img)）
  resetEquipTemplate: () => void;
  resetStoryTemplate: () => void;
  resetGptStoryTemplate: () => void;
  applyStyle: (id: string) => void;          // 切换画风：把该画风字段载入当前设置
  saveCurrentAsStyle: (name: string) => void; // 把当前设置存成新画风
  removeStyle: (id: string) => void;
  resetStyles: () => void;
}

// 网页旧配置已自动填入 Pages 代理。安装包导入时默认直连，不把凭证转发给该代理。
const WEB_IMG_PROXY = 'https://zhushen-space.pages.dev/proxy';
export const directImages = () => isDesktop() || import.meta.env.MODE === 'mobile';
export const DEFAULT_IMG_CORS_PROXY = directImages() ? '' : WEB_IMG_PROXY;
function isWebProxy(value: string): boolean {
  return value.trim().replace(/\/+$/, '') === WEB_IMG_PROXY;
}
export function imageProxyValue(cfg: NaiConfig | OpenAIImgConfig): string {
  const value = cfg.corsProxy ?? '';
  return directImages() && !cfg.desktopWebProxy && isWebProxy(value) ? '' : value;
}
export function imageProxyPatch(corsProxy: string) {
  return { corsProxy, desktopWebProxy: directImages() && isWebProxy(corsProxy) };
}
const DEFAULT_OPENAI_IMG: OpenAIImgConfig = { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: OPENAI_MODELS[0][0], size: '1024x1024', quality: 'medium', corsProxy: DEFAULT_IMG_CORS_PROXY };

export const useImageGen = create<ImageGenState>()(
  persist(
    (set): ImageGenState => ({
      portraitService: 'nai', storyService: 'nai', equipUsePortrait: true, equipService: 'nai',
      portraitPromptFormat: 'nai', topAvatarCount: 0, autoPortrait: false, refreshOnLook: true,
      portraitPositive: DEFAULT_STYLES[0].portraitPositive, portraitNegative: DEFAULT_STYLES[0].portraitNegative,
      portraitTemplate: DEFAULT_PORTRAIT_TEMPLATE, styleGuide: DEFAULT_STYLES[0].styleGuide,
      autoEquipPlayer: false, autoEquipNpc: false, equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG,
      activeStyleId: 'nai-anime',
      autoStory: false, storyProgressive: false, storyImageCount: 4, storySize: 'inherit', storyFullPreset: false, storyTemplate: TAG_STORY_TEMPLATE, gptStoryTemplate: NATURAL_STORY_TEMPLATE, storyLlmRoutes: [],
      holoParallax: true, depthProvider: 'local', depthUrl: '', depthKey: '', depthHfMirror: '', holoFlatImgs: [],
      styles: DEFAULT_STYLES.map((s) => ({ ...s })),

      nai: {
        apiUrl: 'https://image.novelai.net', corsProxy: DEFAULT_IMG_CORS_PROXY, apiToken: '', model: 'nai-diffusion-4-5-full',
        width: 1024, height: 1024, timeoutSec: 600, queueEnabled: true, queueGapSec: 10, rpm: 0,
        sampler: 'k_dpmpp_2m_sde', steps: 28, promptGuidance: 5, promptGuidanceRescale: 0, undesiredContentStrength: 1,
        negativePrompt: DEFAULT_STYLES[0].portraitNegative, artistTags: DEFAULT_STYLES[0].artistTags, seed: '',
      },
      openai: { ...DEFAULT_OPENAI_IMG },
      gemini: { ...DEFAULT_OPENAI_IMG, baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: GOOGLE_MODELS[0][0], size: '1:1', resolution: '1K', corsProxy: '' },
      custom: { ...DEFAULT_OPENAI_IMG, baseUrl: '' },
      chatimg: { ...DEFAULT_OPENAI_IMG, baseUrl: '', model: GOOGLE_MODELS[0][0], size: '', quality: '' },
      comfy: { apiUrl: '', workflowJson: '', positiveNode: '', positiveInput: 'text', negativeNode: '', negativeInput: 'text', pollIntervalMs: 1200, timeoutSec: 600, seed: '' },

      setService: (key, v) => set({ [key]: v } as any),
      setSettings: (patch) => set((s) => ({ ...s, ...patch })),
      setNai: (patch) => set((s) => ({ nai: { ...s.nai, ...patch } })),
      setOpenai: (patch) => set((s) => ({ openai: { ...s.openai, ...patch } })),
      setGemini: (patch) => set((s) => ({ gemini: { ...s.gemini, ...patch } })),
      setCustom: (patch) => set((s) => ({ custom: { ...s.custom, ...patch } })),
      setChatImg: (patch) => set((s) => ({ chatimg: { ...s.chatimg, ...patch } })),
      setComfy: (patch) => set((s) => ({ comfy: { ...s.comfy, ...patch } })),
      setHoloFlatImg: (key, flat) => set((s) => {
        const cur = s.holoFlatImgs ?? [];   // ?? []：老存档没这字段（persist 直接回灌旧对象）
        return { holoFlatImgs: flat ? (cur.includes(key) ? cur : [...cur, key]) : cur.filter((k) => k !== key) };
      }),
      resetEquipTemplate: () => set({ equipTemplate: DEFAULT_EQUIP_TEMPLATE, equipNegative: DEFAULT_EQUIP_NEG }),
      resetStoryTemplate: () => set({ storyTemplate: TAG_STORY_TEMPLATE }),
      resetGptStoryTemplate: () => set({ gptStoryTemplate: NATURAL_STORY_TEMPLATE }),
      applyStyle: (id) => set((s) => {
        const st = s.styles.find((x) => x.id === id);
        if (!st) return {} as any;
        return {
          activeStyleId: id,
          portraitPositive: st.portraitPositive, portraitNegative: st.portraitNegative,
          portraitTemplate: st.portraitTemplate, styleGuide: st.styleGuide,
          equipTemplate: st.equipTemplate, equipNegative: st.equipNegative,
          nai: { ...s.nai, artistTags: st.artistTags },
        } as any;
      }),
      saveCurrentAsStyle: (name) => set((s) => {
        const id = 'style_' + Date.now();
        const st: PortraitStyle = {
          id, name: name.trim() || `画风 ${s.styles.length + 1}`,
          artistTags: s.nai.artistTags, styleGuide: s.styleGuide,
          portraitPositive: s.portraitPositive, portraitNegative: s.portraitNegative,
          portraitTemplate: s.portraitTemplate, equipTemplate: s.equipTemplate, equipNegative: s.equipNegative,
        };
        return { styles: [...s.styles, st], activeStyleId: id } as any;
      }),
      removeStyle: (id) => set((s) => ({ styles: s.styles.filter((x) => x.id !== id) } as any)),
      resetStyles: () => set({ styles: DEFAULT_STYLES.map((s) => ({ ...s })) } as any),
    }),
    {
      name: 'drpg-image-gen',
      // 深合并嵌套配置：旧存档缺的新字段（如 nai.corsProxy）用默认值补全，
      // 避免输入框 value 从 undefined→有值 触发"受控/非受控切换"警告。
      merge: (persisted, current) => {
        const p = migrateImageTemplates((persisted ?? {}) as any);
        // 画风预设：保留用户已存/改过的，同时把新增的内置画风（按 id）补进来，老用户也能看到新风格（不覆盖自定义）
        const persistedStyles = Array.isArray(p.styles) ? p.styles : null;
        const styles = persistedStyles
          ? [...persistedStyles, ...current.styles.filter((d) => !persistedStyles.some((x: any) => x && x.id === d.id))]
          : current.styles;
        return {
          ...current,
          ...p,
          styles,
          nai: { ...current.nai, ...(p.nai ?? {}) },
          openai: { ...current.openai, ...(p.openai ?? {}) },
          gemini: { ...current.gemini, ...(p.gemini ?? {}) },
          custom: { ...current.custom, ...(p.custom ?? {}) },
          chatimg: { ...current.chatimg, ...(p.chatimg ?? {}) },
          comfy: { ...current.comfy, ...(p.comfy ?? {}) },
        };
      },
    },
  ),
);

/** 切换服务时保留玩家原有的自动生成、沿用肖像和数量设置。 */
export function applyMetheusImageServices() {
  useImageGen.getState().setSettings({
    portraitService: 'metheus', equipService: 'metheus', storyService: 'metheus',
  });
}

/** 禁用后保留用户选择，在提词或绘图前停下，避免调用其他服务。 */
export function requireImageService(service: ImgService) {
  if (service === 'metheus' && !metheusActive()) {
    throw new Error('请先在插件中启用「手机本地生图」并连接 Metheus。');
  }
}

/* 取某用途实际使用的服务 */
export function effectiveEquipService(s: ImageGenState): ImgService {
  return s.equipUsePortrait ? s.portraitService : s.equipService;
}

export function canSendReferences(service: ImgService) {
  const s = useImageGen.getState();
  return acceptsReferences(service, service === 'openai' || service === 'gemini' ? s[service] : undefined);
}
