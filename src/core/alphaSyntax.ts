/**
 * MajdataViewAlpha 完整效果语法 + 谱面语法检测与补全引擎
 *
 * 完整对齐 Jian04/MajdataViewAlpha (AlphaCommandGrammar.cs / AlphaExtraFilters.cs / NoteValueTransition.cs)：
 * 1. 全量 54 条指令，按 MajdataViewAlpha 分为 4 类：音符 / 显示 / 滤镜 / 媒体。
 * 2. 严格区分大小写（指令名、对象名、关键字、函数名）。
 * 3. 精确对齐数值上下限：SV/HS/SPAWN/DESTROY/ANGLE/ANGLEV 等无上下限；SIZE/SIZEV 允许任意正数；
 *    ALPHA/ALPHAV 0~1；ZOOM 0.1~8；BLOOM 0~4；LENSDISTORT -1~1；其余滤镜 0~1 等。
 * 4. 音符类支持 Alpha 内置过渡函数元组 (起始值,终止值,持续时间,函数[,幂次])：
 *    - 不含变量时正常通过；
 *    - 语法正确位置嵌套变量时在模板区发出低一级警告（生成结果处不提示此警告）；
 *    - 填错位置或参数非法时正常报错。
 * 5. 校验尖括号外 Simai / MajdataViewAlpha 谱面语法及换行拆断错误，检测同槽位效果重叠警告。
 */

export type AlphaCommandCategory = '音符' | '显示' | '滤镜' | '媒体';

export interface AlphaTupleParamSpec {
  name: string;
  kind:
    | 'mode'
    | 'number'
    | 'beat'
    | 'direction'
    | 'bool'
    | 'color'
    | 'text'
    | 'media'
    | 'comboMode'
    | 'judgeLineStyle'
    | 'any';
  required?: boolean;
  bounds?: [number, number];
  positiveOnly?: boolean;
  allowEmpty?: boolean;
  allowNull?: boolean;
  allowAlphaColor?: boolean;
  modes?: string[];
  extensions?: string[];
}

export interface AlphaCommandSpec {
  name: string;
  category: AlphaCommandCategory;
  summary: string;
  /**
   * 'note': Note KV command (value or target=value, optional NoteValueTransition tuple)
   * 'display': Display / JudgeLine / Subtitle positional command
   * 'filter': Screen filter command supporting (True/False/Instant, ...) and legacy forms
   * 'media': AUDIO / PVOVERLAY media commands
   */
  syntaxKind: 'note' | 'display' | 'filter' | 'media';
  /** For 'note' commands */
  valueKind?: 'number' | 'scale' | 'color' | 'keyword' | 'bool' | 'duration';
  targets?: string[];
  allowScalarNull?: boolean;
  allowTypedNull?: boolean;
  allowFalseReset?: boolean;
  allowNumericBool?: boolean;
  allowParenthesizedScalar?: boolean;
  allowTransition?: boolean;
  /** Numeric bounds [min, max]; undefined = unbounded; [min, Infinity] = lower-only */
  numericBounds?: [number, number];
  positiveOnly?: boolean;
  allowedKeywords?: string[];
  /** For 'display' / 'filter' / 'media' commands */
  requiresParentheses?: boolean;
  supportsDefaultReset?: boolean;
  filterParamKind?: 'strength' | 'angle' | 'scale' | 'tint' | 'move' | 'shake' | 'flip' | 'vignette';
  filterAllowsPvFlag?: boolean;
  displayParams: string[];
  examples: string[];
}

export interface AlphaCompletionItem {
  label: string;
  insertText: string;
  kind: 'command' | 'target' | 'keyword';
  category?: AlphaCommandCategory;
  detail: string;
  replaceLen: number;
}

export interface AlphaSyntaxHint {
  command: AlphaCommandSpec;
  activeParamIndex: number;
  inTuple: boolean;
}

export type AlphaIssueSeverity = 'error' | 'warning';

export interface AlphaIssue {
  severity: AlphaIssueSeverity;
  code: 'syntax' | 'overlap' | 'bounds' | 'nested_func' | 'marker_position';
  message: string;
  /** 1-based line number in output (populated by analyzeAlphaOutput) */
  line?: number;
  /** 1-based slot number in output (populated by analyzeAlphaOutput) */
  slot?: number;
  /** Exact 0-based character offset start in the analyzed text (for click-to-jump) */
  charStart?: number;
  /** Exact 0-based character offset end (exclusive) in the analyzed text */
  charEnd?: number;
}

export interface AlphaTokenConstraint {
  partIndex: number;
  commandName: string;
  expectedKind: 'number' | 'color';
  bounds?: [number, number];
  positiveOnly?: boolean;
}

export interface AlphaAnalysisReport {
  issues: AlphaIssue[];
  hasErrors: boolean;
  hasWarnings: boolean;
  hasOverlapWarnings: boolean;
  /** True when the chart contains recognizable slot/command structure */
  hasRecognizableSlots: boolean;
  tokenConstraints: Map<number, AlphaTokenConstraint>;
  foundCommands: string[];
}

export interface TemplateCharSpan {
  partIndex: number;
  start: number;
  end: number;
}

export interface AlphaTemplateMarkerPlan {
  /** Positive integer BPM to hoist onto its own leading line `(BPM)\n`, or null */
  hoistedBpm: number | null;
  bpmStrip: TemplateCharSpan | null;
  /** Positive integer subdivision to hoist onto the start of the first body line `{N}`, or null */
  hoistedDiv: number | null;
  divStrip: TemplateCharSpan | null;
  /** Placement warnings for `{...}` or `(...)` not at the start of their comma-separated item */
  positionWarnings: AlphaIssue[];
}

export interface GenericTemplatePart {
  kind: 'text' | 'token';
  value?: string;
  tokenId?: string;
  tokenCategory?: 'x' | 'y' | 'rgb';
}

// =========================================================================
// MajdataViewAlpha Target Sets & Constants (from AlphaCommandGrammar.cs)
// =========================================================================

const SCROLL_TARGETS = [
  'tap', 'each', 'hold', 'slide', 'star', 'break', 'mine', 'touch', 'touchhold', 'blockarea',
];
const HS_TARGETS = [
  'tap', 'each', 'hold', 'slide', 'star', 'break', 'mine', 'touch', 'touchhold', 'blockarea',
];
const RING_TARGETS = ['tap', 'each', 'hold', 'star', 'break', 'mine'];
const STATE_TARGETS = [
  'tap', 'each', 'hold', 'slide', 'star', 'break', 'mine', 'touch', 'touchhold',
];
const VISUAL_TARGETS = [
  'tap', 'each', 'hold', 'slide', 'star', 'break', 'mine', 'touch', 'touchhold', 'slidestar', 'blockarea',
];
const ALPHA_TARGETS_LIST = [...VISUAL_TARGETS, 'tapline'];
const ANGLE_TARGETS = VISUAL_TARGETS.filter((t) => t !== 'blockarea');

export const ALPHA_TARGET_DESC: Record<string, string> = {
  tap: 'Tap 音符',
  each: 'Each 同押音符',
  hold: 'Hold 长条音符',
  slide: 'Slide 轨道',
  star: '星星头 / Slide 头',
  slidestar: 'Slide 运动引导星',
  break: 'Break 绝赞音符',
  mine: 'Mine 地雷音符',
  touch: 'Touch 触摸音符',
  touchhold: 'TouchHold 触摸长条',
  blockarea: '噪域（Block Area）',
  tapline: '引导圆弧（TapLine）',
};

const ALL_TARGET_NAMES = Object.keys(ALPHA_TARGET_DESC);
const TARGET_LOWER_MAP = new Map(ALL_TARGET_NAMES.map((t) => [t.toLowerCase(), t]));

export const ALPHA_TRANSITION_FUNCTIONS = [
  'linear', 'easein', 'easeout', 'easeinout',
  'sinein', 'sineout', 'sineinout',
  'expoin', 'expoout', 'expoinout',
  'circin', 'circout', 'circinout',
  'smoothstep', 'smootherstep',
  'backin', 'backout', 'backinout',
  'elasticin', 'elasticout', 'elasticinout',
  'bouncein', 'bounceout', 'bounceinout',
];
const TRANSITION_FN_SET = new Set(ALPHA_TRANSITION_FUNCTIONS);
const POWER_TRANSITION_FNS = new Set(['easein', 'easeout', 'easeinout']);

const COMBO_MODE_NAMES = new Set([
  'NONE', 'OFF', 'COMBO', 'SCORE', 'SCORECLASSIC',
  'ACHIEVEMENT', 'ACC', 'ACHIEVEMENTCLASSIC', 'ACCDOWN', 'ACHIEVEMENTDOWNCLASSIC',
  'DXACC', 'ACHIEVEMENTDELUXE', 'DXACCDOWN', 'ACHIEVEMENTDOWNDELUXE',
  'DXSCORE', 'SCOREDELUXE',
  'CSCORE', 'CSCOREDEDX', 'CSCOREDEDELUXE', 'CSCOREDEDXDOWN', 'CSCOREDOWNDEDELUXE',
]);
const COMBO_MODE_NUMS = new Set([0, 1, 2, 3, 4, 11, 12, 13, 101, 102]);

const SUBTITLE_FONTS = new Set([
  'DEFAULT', 'CASCADIAMONO', 'CASCADIACODE', 'MICROSOFTYAHEI', 'YAHEI',
  'NOTOSANSSC', 'SIMSUN', 'DENGXIAN', 'NOTOSERIFSC', 'GLOBALMONOSPACE',
  'AILERON', 'ALLERTA',
]);

const NESTED_FUNC_WARNING =
  '不建议嵌套使用alpha内置函数功能，多数情况下这可能导致不希望的结果，你可以用此编辑器做到更多！';

// =========================================================================
// Full 54 MajdataViewAlpha Command Definitions (4 Categories: 音符/显示/滤镜/媒体)
// =========================================================================

export const ALPHA_COMMANDS: AlphaCommandSpec[] = [
  // ================= 音符 (15) =================
  {
    name: 'SV',
    category: '音符',
    summary: '真实流速倍率（任意实数，支持 NULL 与内置过渡函数）',
    syntaxKind: 'note',
    valueKind: 'number',
    targets: SCROLL_TARGETS,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['倍率|NULL', '目标=倍率', '(起始,终止,时长,函数[,幂次])'],
    examples: ['<SV*2>', '<SV*slide=0.5,blockarea=2>', '<SV*NULL>', '<SV*(0,2,8:1,linear)>'],
  },
  {
    name: 'HS',
    category: '音符',
    summary: '传统下落速度倍率（任意实数，目标可填 NULL，支持内置过渡函数）',
    syntaxKind: 'note',
    valueKind: 'number',
    targets: HS_TARGETS,
    allowScalarNull: false,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['倍率', '目标=倍率|NULL', '(起始,终止,时长,函数[,幂次])'],
    examples: ['<HS*2>', '<HS*slide=0.5,blockarea=2>', '<HS*tap=NULL>'],
  },
  {
    name: 'SPAWN',
    category: '音符',
    summary: '环形音符出生半径（建议 -4.8 ~ 4.8，默认 1.225，支持 NULL）',
    syntaxKind: 'note',
    valueKind: 'number',
    numericBounds: [-4.8, 4.8],
    targets: RING_TARGETS,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: false,
    displayParams: ['半径|NULL', '目标=半径'],
    examples: ['<SPAWN*1.225>', '<SPAWN*tap=-4.8,hold=NULL>'],
  },
  {
    name: 'SPAWNMODE',
    category: '音符',
    summary: '出生回退模式（Rewind / Once / NULL）',
    syntaxKind: 'note',
    valueKind: 'keyword',
    targets: RING_TARGETS,
    allowedKeywords: ['Rewind', 'Once'],
    allowScalarNull: true,
    allowTypedNull: true,
    allowParenthesizedScalar: true,
    displayParams: ['Rewind|Once|NULL', '目标=模式'],
    examples: ['<SPAWNMODE*Rewind>', '<SPAWNMODE*tap=Once,hold=Rewind>'],
  },
  {
    name: 'BOUNCE',
    category: '音符',
    summary: '音符往返弹跳（正时长如 8:1 或秒数，支持 NULL / False）',
    syntaxKind: 'note',
    valueKind: 'duration',
    targets: RING_TARGETS,
    positiveOnly: true,
    allowScalarNull: true,
    allowTypedNull: true,
    allowFalseReset: true,
    displayParams: ['正时长|NULL|False', '目标=时长'],
    examples: ['<BOUNCE*8:1>', '<BOUNCE*tap=16:1,hold=NULL>'],
  },
  {
    name: 'DESTROY',
    category: '音符',
    summary: '环形音符视觉终点半径（建议 -4.8 ~ 4.8，默认 4.8，支持 NULL）',
    syntaxKind: 'note',
    valueKind: 'number',
    numericBounds: [-4.8, 4.8],
    targets: RING_TARGETS,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: false,
    displayParams: ['半径|NULL', '目标=半径'],
    examples: ['<DESTROY*4.8>', '<DESTROY*tap=-4.8,hold=NULL>'],
  },
  {
    name: 'FAKE',
    category: '音符',
    summary: '仅视觉显示的假音符（TRUE / FALSE / 1 / 0）',
    syntaxKind: 'note',
    valueKind: 'bool',
    targets: STATE_TARGETS,
    allowNumericBool: true,
    displayParams: ['TRUE|FALSE|1|0', '目标=开关'],
    examples: ['<FAKE*TRUE>', '<FAKE*tap=FALSE,slide=TRUE>'],
  },
  {
    name: 'COLOR',
    category: '音符',
    summary: '后续音符染色（RRGGBB / NULL / RGB 变量，支持内置过渡函数）',
    syntaxKind: 'note',
    valueKind: 'color',
    targets: VISUAL_TARGETS,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['RRGGBB|NULL', '目标=RRGGBB', '(起始色,终止色,时长,函数)'],
    examples: ['<COLOR*00BBFF>', '<COLOR*blockarea=FF6666,slidestar=00BBFF>', '<COLOR*NULL>'],
  },
  {
    name: 'COLORV',
    category: '音符',
    summary: '即时染色已加载音符（RRGGBB / NULL / RGB 变量，支持过渡函数）',
    syntaxKind: 'note',
    valueKind: 'color',
    targets: VISUAL_TARGETS,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['RRGGBB|NULL', '目标=RRGGBB', '(起始色,终止色,时长,函数)'],
    examples: ['<COLORV*FF44AA>', '<COLORV*slidestar=00BBFF>', '<COLORV*NULL>'],
  },
  {
    name: 'SIZE',
    category: '音符',
    summary: '后续音符缩放（任意正数或 (X倍率,Y倍率)，支持 NULL 与过渡函数）',
    syntaxKind: 'note',
    valueKind: 'scale',
    targets: VISUAL_TARGETS,
    positiveOnly: true,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['正倍率|(X,Y)|NULL', '目标=倍率'],
    examples: ['<SIZE*1.2>', '<SIZE*(1.2,0.8)>', '<SIZE*blockarea=(0.8,1.2)>'],
  },
  {
    name: 'SIZEV',
    category: '音符',
    summary: '即时缩放已加载音符（任意正数或 (X倍率,Y倍率)，支持 NULL 与过渡函数）',
    syntaxKind: 'note',
    valueKind: 'scale',
    targets: VISUAL_TARGETS,
    positiveOnly: true,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['正倍率|(X,Y)|NULL', '目标=倍率'],
    examples: ['<SIZEV*1.5>', '<SIZEV*(1.2,0.8)>', '<SIZEV*NULL>'],
  },
  {
    name: 'ALPHA',
    category: '音符',
    summary: '后续音符透明度（0 ~ 1，支持 tapline= 与 NULL / 过渡函数）',
    syntaxKind: 'note',
    valueKind: 'number',
    targets: ALPHA_TARGETS_LIST,
    numericBounds: [0, 1],
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['透明度(0~1)|NULL', '目标=透明度'],
    examples: ['<ALPHA*0.5>', '<ALPHA*tapline=0.25,blockarea=0.7>'],
  },
  {
    name: 'ALPHAV',
    category: '音符',
    summary: '即时修改已加载音符透明度（0 ~ 1，支持 tapline= 与 NULL / 过渡函数）',
    syntaxKind: 'note',
    valueKind: 'number',
    targets: ALPHA_TARGETS_LIST,
    numericBounds: [0, 1],
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['透明度(0~1)|NULL', '目标=透明度'],
    examples: ['<ALPHAV*0.5>', '<ALPHAV*slidestar=0.5,tapline=0.25>'],
  },
  {
    name: 'ANGLE',
    category: '音符',
    summary: '后续音符贴图旋转角度（任意度数，支持 NULL 与过渡函数）',
    syntaxKind: 'note',
    valueKind: 'number',
    targets: ANGLE_TARGETS,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['角度|NULL', '目标=角度'],
    examples: ['<ANGLE*30>', '<ANGLE*tap=45,slidestar=-30>'],
  },
  {
    name: 'ANGLEV',
    category: '音符',
    summary: '即时修改已加载音符贴图朝向（任意度数，支持 NULL 与过渡函数）',
    syntaxKind: 'note',
    valueKind: 'number',
    targets: ANGLE_TARGETS,
    allowScalarNull: true,
    allowTypedNull: true,
    allowTransition: true,
    displayParams: ['角度|NULL', '目标=角度'],
    examples: ['<ANGLEV*30>', '<ANGLEV*tap=45,slidestar=-30>'],
  },

  // ================= 显示 (9) =================
  {
    name: 'JLINE',
    category: '显示',
    summary: '判定线颜色渐变（RRGGBB / RRGGBBAA / NULL，可附过渡时间）',
    syntaxKind: 'display',
    requiresParentheses: false,
    displayParams: ['RRGGBB|RRGGBBAA|NULL', '过渡时间'],
    examples: ['<JLINE*00BBFF>', '<JLINE*(00BBFF,8:1)>', '<JLINE*(NULL,0.2)>'],
  },
  {
    name: 'TEXT',
    category: '显示',
    summary: '谱面字幕（支持位置参数与命名参数 x/y/size/font/index/style/transition/color/origin）',
    syntaxKind: 'display',
    requiresParentheses: true,
    displayParams: ['"内容"', '持续时间', 'x', 'y', '字号', '字体', 'index', '样式', '过渡', '颜色', '原点'],
    examples: ['<TEXT*("字幕",2:1,0,0,44)>', '<TEXT*("居中",2,origin=Center,color=00BBFF)>'],
  },
  {
    name: 'JUDGELINE',
    category: '显示',
    summary: '判定线样式切换（0/False 关闭，1 经典、2 完整、3 MAGiCAL，支持 Default）',
    syntaxKind: 'display',
    requiresParentheses: false,
    supportsDefaultReset: true,
    displayParams: ['0|1|2|3|4|False|Default', '过渡时间'],
    examples: ['<JUDGELINE*(3,8:1)>', '<JUDGELINE*(Default,0.2)>'],
  },
  {
    name: 'JUDGELINEEXPAND',
    category: '显示',
    summary: '判定线扩展（附加白线旋转 22.5° 接 D 区，方向 1/CW 或 -1/CCW）',
    syntaxKind: 'display',
    requiresParentheses: true,
    displayParams: ['True|False', '过渡时间', '1|-1|CW|CCW'],
    examples: ['<JUDGELINEEXPAND*(True,8:1,-1)>', '<JUDGELINEEXPAND*(False)>'],
  },
  {
    name: 'SHOWJUDGETEXT',
    category: '显示',
    summary: '显示/隐藏判定文字（True / False / Default，可附过渡时间）',
    syntaxKind: 'display',
    requiresParentheses: true,
    supportsDefaultReset: true,
    displayParams: ['True|False|Default', '过渡时间'],
    examples: ['<SHOWJUDGETEXT*(False,8:1)>', '<SHOWJUDGETEXT*(Default)>'],
  },
  {
    name: 'SHOWJUDGEINFO',
    category: '显示',
    summary: '显示/隐藏左侧判定统计（True / False / Default，可附过渡时间）',
    syntaxKind: 'display',
    requiresParentheses: true,
    supportsDefaultReset: true,
    displayParams: ['True|False|Default', '过渡时间'],
    examples: ['<SHOWJUDGEINFO*(False,8:1)>', '<SHOWJUDGEINFO*(Default)>'],
  },
  {
    name: 'SHOWCOMBOINFO',
    category: '显示',
    summary: '显示/隐藏右侧连击与达成率（True / False / Default，可附过渡时间）',
    syntaxKind: 'display',
    requiresParentheses: true,
    supportsDefaultReset: true,
    displayParams: ['True|False|Default', '过渡时间'],
    examples: ['<SHOWCOMBOINFO*(False,8:1)>', '<SHOWCOMBOINFO*(Default)>'],
  },
  {
    name: 'COMBODISPLAY',
    category: '显示',
    summary: '中央显示模式切换（NONE / COMBO / SCORE / ACC / DXACC / DXSCORE / Default）',
    syntaxKind: 'display',
    requiresParentheses: true,
    supportsDefaultReset: true,
    displayParams: ['模式|Default', '过渡时间'],
    examples: ['<COMBODISPLAY*(Combo,8:1)>', '<COMBODISPLAY*(Default,0.2)>'],
  },
  {
    name: 'OUTERBRIGHTNESS',
    category: '显示',
    summary: '外圈背景遮暗（0 全亮 ~ 1 最暗，支持 Default）',
    syntaxKind: 'display',
    requiresParentheses: true,
    supportsDefaultReset: true,
    numericBounds: [0, 1],
    displayParams: ['遮暗值(0~1)|Default', '过渡时间'],
    examples: ['<OUTERBRIGHTNESS*(0.5,8:1)>', '<OUTERBRIGHTNESS*(Default,0.2)>'],
  },
  {
    name: 'INNERBRIGHTNESS',
    category: '显示',
    summary: '内圈背景遮暗（0 全亮 ~ 1 最暗，支持 Default）',
    syntaxKind: 'display',
    requiresParentheses: true,
    supportsDefaultReset: true,
    numericBounds: [0, 1],
    displayParams: ['遮暗值(0~1)|Default', '过渡时间'],
    examples: ['<INNERBRIGHTNESS*(0.5,8:1)>', '<INNERBRIGHTNESS*(Default,0.2)>'],
  },

  // ================= 滤镜 (28) =================
  {
    name: 'GAUSSIAN',
    category: '滤镜',
    summary: '高斯模糊滤镜',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<GAUSSIAN*(True,1,8:1)>', '<GAUSSIAN*(Instant,0.8,4:1)>', '<GAUSSIAN*(False)>'],
  },
  {
    name: 'NEON',
    category: '滤镜',
    summary: '霓虹发光与 RGB 色散分离',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<NEON*(True,1,8:1)>', '<NEON*(False)>'],
  },
  {
    name: 'TRAIL',
    category: '滤镜',
    summary: '画面拖影残影',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<TRAIL*(True,0.7,8:1)>', '<TRAIL*(False)>'],
  },
  {
    name: 'FADE',
    category: '滤镜',
    summary: '画面向黑色压暗淡出',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<FADE*(True,1,8:1)>', '<FADE*(False,4:1)>'],
  },
  {
    name: 'FLASH',
    category: '滤镜',
    summary: '画面闪白效果',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<FLASH*(Instant,1,4:1)>', '<FLASH*(False)>'],
  },
  {
    name: 'BRIGHTNESS',
    category: '滤镜',
    summary: '画面亮度调整',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<BRIGHTNESS*(True,0.5,8:1)>', '<BRIGHTNESS*(False)>'],
  },
  {
    name: 'SATURATION',
    category: '滤镜',
    summary: '画面饱和度调整',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<SATURATION*(True,0.5,8:1)>', '<SATURATION*(False)>'],
  },
  {
    name: 'CONTRAST',
    category: '滤镜',
    summary: '画面对比度调整',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<CONTRAST*(True,0.5,8:1)>', '<CONTRAST*(False)>'],
  },
  {
    name: 'RAINBOW',
    category: '滤镜',
    summary: '画面色相循环彩虹滤镜',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<RAINBOW*(True,1,8:1)>', '<RAINBOW*(False)>'],
  },
  {
    name: 'VIGNETTE',
    category: '滤镜',
    summary: '圆形黑角暗角（可选末尾 True/False 柔边渐变开关）',
    syntaxKind: 'filter',
    filterParamKind: 'vignette',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间', '渐变(True/False)'],
    examples: ['<VIGNETTE*(True,0.6,8:1,True)>', '<VIGNETTE*(False)>'],
  },
  {
    name: 'ZOOM',
    category: '滤镜',
    summary: '画面缩放倍率（范围 0.1 ~ 8，1 为原大小）',
    syntaxKind: 'filter',
    filterParamKind: 'scale',
    numericBounds: [0.1, 8],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '倍率(0.1~8)', '时间'],
    examples: ['<ZOOM*(True,1.5,8:1)>', '<ZOOM*(False,4:1)>'],
  },
  {
    name: 'GLITCH',
    category: '滤镜',
    summary: '故障错位滤镜',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<GLITCH*(Instant,0.6,8:1)>', '<GLITCH*(False)>'],
  },
  {
    name: 'TVNOISE',
    category: '滤镜',
    summary: '电视扫描线噪点滤镜',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '时间'],
    examples: ['<TVNOISE*(True,0.5,8:1)>', '<TVNOISE*(False)>'],
  },
  {
    name: 'HUE',
    category: '滤镜',
    summary: '整幅画面色相旋转（任意角度）',
    syntaxKind: 'filter',
    filterParamKind: 'angle',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '角度', '时间'],
    examples: ['<HUE*(True,45,8:1)>', '<HUE*(False)>'],
  },
  {
    name: 'TINT',
    category: '滤镜',
    summary: '画面叠加染色（RRGGBB 支持 RGB 变量 + 强度）',
    syntaxKind: 'filter',
    filterParamKind: 'tint',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', 'RRGGBB', '强度', '时间'],
    examples: ['<TINT*(True,FF6699,0.5,8:1)>', '<TINT*(False,4:1)>'],
  },
  {
    name: 'MOVE',
    category: '滤镜',
    summary: '画面平移（dx, dy，可选末尾 True/False 是否移动 PV）',
    syntaxKind: 'filter',
    filterParamKind: 'move',
    filterAllowsPvFlag: true,
    requiresParentheses: true,
    displayParams: ['True|False|Instant', 'dx', 'dy', '时间', '移动PV'],
    examples: ['<MOVE*(True,0.1,0.1,8:1,False)>', '<MOVE*(False)>'],
  },
  {
    name: 'ROTATE',
    category: '滤镜',
    summary: '画面旋转（任意角度，可选末尾 True/False 是否旋转 PV）',
    syntaxKind: 'filter',
    filterParamKind: 'angle',
    filterAllowsPvFlag: true,
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '角度', '时间', '旋转PV'],
    examples: ['<ROTATE*(True,30,8:1,True)>', '<ROTATE*(Instant,90,4:1,False)>'],
  },
  {
    name: 'FLIP',
    category: '滤镜',
    summary: '沿中心轴镜像翻转（0° 水平，90° 垂直，可选仅音符开关）',
    syntaxKind: 'filter',
    filterParamKind: 'flip',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '角度', '持续时间', '仅音符'],
    examples: ['<FLIP*(Instant,45,0.5,True)>', '<FLIP*(True,0,False)>', '<FLIP*(False)>'],
  },
  {
    name: 'SHAKE',
    category: '滤镜',
    summary: '镜头震动（强度、频率、可选角度与时间）',
    syntaxKind: 'filter',
    filterParamKind: 'shake',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度', '频率', '角度', '时间'],
    examples: ['<SHAKE*(True,0.5,12,30,8:1)>', '<SHAKE*(Instant,0.5,12,4:1)>'],
  },
  // Extra Filters (AlphaExtraFilters.cs)
  {
    name: 'SHATTER',
    category: '滤镜',
    summary: '厚玻璃碎裂滤镜（强度 0 ~ 1）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [0, 1],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(0~1)', '时间'],
    examples: ['<SHATTER*(Instant,0.7,8:1)>', '<SHATTER*(False)>'],
  },
  {
    name: 'RADIALBLUR',
    category: '滤镜',
    summary: '径向模糊滤镜（强度 0 ~ 1）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [0, 1],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(0~1)', '时间'],
    examples: ['<RADIALBLUR*(Instant,0.5,8:1)>', '<RADIALBLUR*(False)>'],
  },
  {
    name: 'RIPPLE',
    category: '滤镜',
    summary: '冲击波折射滤镜（强度 0 ~ 1）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [0, 1],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(0~1)', '时间'],
    examples: ['<RIPPLE*(Instant,0.6,8:1)>', '<RIPPLE*(False)>'],
  },
  {
    name: 'PIXELATE',
    category: '滤镜',
    summary: '像素化滤镜（强度 0 ~ 1）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [0, 1],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(0~1)', '时间'],
    examples: ['<PIXELATE*(True,0.5,4:1)>', '<PIXELATE*(False)>'],
  },
  {
    name: 'LENSDISTORT',
    category: '滤镜',
    summary: '镜头畸变滤镜（强度 -1 ~ 1）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [-1, 1],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(-1~1)', '时间'],
    examples: ['<LENSDISTORT*(True,0.5,8:1)>', '<LENSDISTORT*(False)>'],
  },
  {
    name: 'SPLIT',
    category: '滤镜',
    summary: '分屏错位滤镜（强度 0 ~ 1）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [0, 1],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(0~1)', '时间'],
    examples: ['<SPLIT*(Instant,0.5,8:1)>', '<SPLIT*(False)>'],
  },
  {
    name: 'KALEIDOSCOPE',
    category: '滤镜',
    summary: '万花筒镜像折叠（任意旋转角度）',
    syntaxKind: 'filter',
    filterParamKind: 'angle',
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '角度', '时间'],
    examples: ['<KALEIDOSCOPE*(True,45,8:1)>', '<KALEIDOSCOPE*(False)>'],
  },
  {
    name: 'BLOOM',
    category: '滤镜',
    summary: '高亮泛光辉光滤镜（强度 0 ~ 4）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [0, 4],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(0~4)', '时间'],
    examples: ['<BLOOM*(True,1.2,8:1)>', '<BLOOM*(False)>'],
  },
  {
    name: 'INVERT',
    category: '滤镜',
    summary: '画面反色滤镜（强度 0 ~ 1）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [0, 1],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(0~1)', '时间'],
    examples: ['<INVERT*(Instant,1,8:1)>', '<INVERT*(False)>'],
  },
  {
    name: 'POSTERIZE',
    category: '滤镜',
    summary: '色阶压缩滤镜（强度 0 ~ 1）',
    syntaxKind: 'filter',
    filterParamKind: 'strength',
    numericBounds: [0, 1],
    requiresParentheses: true,
    displayParams: ['True|False|Instant', '强度(0~1)', '时间'],
    examples: ['<POSTERIZE*(True,0.6,8:1)>', '<POSTERIZE*(False)>'],
  },

  // ================= 媒体 (2) =================
  {
    name: 'AUDIO',
    category: '媒体',
    summary: '播放一次音频文件（.ogg / .wav / .mp3），False 停止',
    syntaxKind: 'media',
    requiresParentheses: true,
    displayParams: ['True|False', '相对路径(.ogg/.wav/.mp3)'],
    examples: ['<AUDIO*(True,sound.ogg)>', '<AUDIO*(False)>'],
  },
  {
    name: 'PVOVERLAY',
    category: '媒体',
    summary: '替换或交叉渐变谱面 PV（.png / .jpg / .jpeg / .mp4）',
    syntaxKind: 'media',
    requiresParentheses: true,
    displayParams: ['True|False', '相对路径', '过渡时间'],
    examples: ['<PVOVERLAY*(True,pv.mp4,8:1)>', '<PVOVERLAY*(False,0.2)>'],
  },
];

export const ALPHA_COMMAND_EXACT_MAP = new Map(ALPHA_COMMANDS.map((c) => [c.name, c]));
const ALPHA_COMMAND_LOWER_MAP = new Map(
  ALPHA_COMMANDS.map((c) => [c.name.toLowerCase(), c])
);

/**
 * Determine whether `<` or `>` at `idx` in `text` is a Simai arc-slide shape
 * operator (e.g. `1<4[8:1]`, `6<4>6[16:47]`, `1<6[8:1]b*>4[8:1]b`, `3>8-4[3:1]`)
 * rather than an Alpha effect command delimiter (`<CMD*...>`).
 */
export function isSimaiSlideAngle(text: string, idx: number): boolean {
  const ch = text[idx];
  if (ch !== '<' && ch !== '>') return false;
  if (idx <= 0 || idx + 1 >= text.length) return false;
  const prev = text[idx - 1];
  const next = text[idx + 1];
  return /[1-8]/.test(next) && /[1-8bxhf$!?@md*\]]/.test(prev);
}

/**
 * Find the next `<` at or after `fromIdx` that is NOT a Simai arc-slide operator.
 */
function findNextAlphaOpen(text: string, fromIdx: number): number {
  let idx = text.indexOf('<', fromIdx);
  while (idx !== -1) {
    if (!isSimaiSlideAngle(text, idx)) return idx;
    idx = text.indexOf('<', idx + 1);
  }
  return -1;
}

/**
 * If `text[openIdx]` is `<` and begins a complete, same-line known MajdataViewAlpha
 * command tag `<CMD*...>`, returns the index of its closing `>`; otherwise returns `-1`.
 * Matches `SimaiColorizer.cs` so Simai slides (`6<4>6`, `1b<1[...]*>1[...]`) are never
 * mistaken for Alpha effect tags.
 */
export function findKnownAlphaTagEnd(text: string, openIdx: number): number {
  if (text[openIdx] !== '<' || isSimaiSlideAngle(text, openIdx)) return -1;
  const close = text.indexOf('>', openIdx + 1);
  if (close === -1) return -1;
  const nextNl = text.indexOf('\n', openIdx + 1);
  if (nextNl !== -1 && nextNl < close) return -1;
  const nextOpen = findNextAlphaOpen(text, openIdx + 1);
  if (nextOpen !== -1 && nextOpen < close) return -1;
  const inner = text.slice(openIdx + 1, close);
  const starIdx = inner.indexOf('*');
  if (starIdx <= 0) return -1;
  const cmdName = inner.slice(0, starIdx).trim();
  return ALPHA_COMMAND_EXACT_MAP.has(cmdName) ? close : -1;
}

// =========================================================================
// Caret Context Analysis (Autocomplete & Live Signature Hint)
// =========================================================================

export function analyzeAlphaAtCaret(textBeforeCaret: string): {
  completions: AlphaCompletionItem[];
  hint: AlphaSyntaxHint | null;
} {
  const lastOpen = textBeforeCaret.lastIndexOf('<');
  const lastClose = textBeforeCaret.lastIndexOf('>');
  if (lastOpen === -1 || lastOpen < lastClose) {
    return { completions: [], hint: null };
  }

  const inside = textBeforeCaret.slice(lastOpen + 1);
  const starIdx = inside.indexOf('*');

  // Typing command name before `*`
  if (starIdx === -1) {
    if (!/^[a-zA-Z]*$/.test(inside)) {
      return { completions: [], hint: null };
    }
    const lowerPrefix = inside.toLowerCase();
    const matched = ALPHA_COMMANDS.filter((cmd) =>
      cmd.name.toLowerCase().startsWith(lowerPrefix)
    ).slice(0, 14);

    return {
      hint:
        matched.length === 1 && inside.length > 0
          ? { command: matched[0], activeParamIndex: -1, inTuple: false }
          : null,
      completions: matched.map((cmd) => ({
        label: `<${cmd.name}*>`,
        insertText: `${cmd.name}*`,
        kind: 'command',
        category: cmd.category,
        detail: cmd.summary,
        replaceLen: inside.length,
      })),
    };
  }

  const cmdName = inside.slice(0, starIdx).trim();
  const cmd = ALPHA_COMMAND_EXACT_MAP.get(cmdName);
  if (!cmd) {
    return { completions: [], hint: null };
  }

  const body = inside.slice(starIdx + 1);

  // Filter / Display / Media commands with parentheses
  if (cmd.syntaxKind !== 'note') {
    const lastLParen = body.lastIndexOf('(');
    const lastRParen = body.lastIndexOf(')');
    const inTuple = lastLParen !== -1 && lastLParen > lastRParen;

    if (!inTuple) {
      const lower = body.trim().toLowerCase();
      const firstChoices =
        cmd.syntaxKind === 'filter'
          ? ['True', 'False', 'Instant']
          : cmd.syntaxKind === 'media'
          ? ['True', 'False']
          : cmd.name === 'JLINE'
          ? ['NULL']
          : cmd.name === 'JUDGELINEEXPAND'
          ? ['True', 'False']
          : cmd.supportsDefaultReset
          ? cmd.name === 'OUTERBRIGHTNESS' || cmd.name === 'INNERBRIGHTNESS'
            ? ['Default']
            : cmd.name === 'COMBODISPLAY'
            ? ['Combo', 'None', 'Score', 'Acc', 'DxAcc', 'DxScore', 'Default']
            : cmd.name === 'JUDGELINE'
            ? ['1', '2', '3', '0', 'Default']
            : ['True', 'False', 'Default']
          : [];

      const completions: AlphaCompletionItem[] = firstChoices
        .filter((m) => m.toLowerCase().startsWith(lower) || lower === '')
        .map((m) => ({
          label: `(${m})`,
          insertText: `(${m}`,
          kind: 'keyword',
          detail: `${cmd.name} 参数`,
          replaceLen: body.trim().length,
        }));

      return {
        hint: { command: cmd, activeParamIndex: -1, inTuple: false },
        completions: completions.slice(0, 10),
      };
    }

    const tupleBody = body.slice(lastLParen + 1);
    const parts = tupleBody.split(',');
    const activeParamIndex = parts.length - 1;
    const frag = parts[parts.length - 1].trim();
    const lowerFrag = frag.toLowerCase();
    const completions: AlphaCompletionItem[] = [];

    if (activeParamIndex === 0) {
      const choices =
        cmd.syntaxKind === 'filter'
          ? ['True', 'False', 'Instant']
          : cmd.syntaxKind === 'media'
          ? ['True', 'False']
          : cmd.name === 'JUDGELINEEXPAND'
          ? ['True', 'False']
          : cmd.name === 'SHOWJUDGETEXT' ||
            cmd.name === 'SHOWJUDGEINFO' ||
            cmd.name === 'SHOWCOMBOINFO'
          ? ['True', 'False', 'Default']
          : cmd.name === 'COMBODISPLAY'
          ? ['Combo', 'None', 'Score', 'Acc', 'DxAcc', 'DxScore', 'Default']
          : cmd.name === 'JUDGELINE'
          ? ['1', '2', '3', '0', 'Default']
          : cmd.name === 'JLINE'
          ? ['NULL']
          : [];
      for (const m of choices) {
        if (m.toLowerCase().startsWith(lowerFrag)) {
          completions.push({
            label: m,
            insertText: m,
            kind: 'keyword',
            detail: `${cmd.name} 模式`,
            replaceLen: frag.length,
          });
        }
      }
    } else if (cmd.name === 'JUDGELINEEXPAND' && activeParamIndex === 2) {
      for (const dir of ['CW', 'CCW', '1', '-1']) {
        if (dir.toLowerCase().startsWith(lowerFrag)) {
          completions.push({
            label: dir,
            insertText: dir,
            kind: 'keyword',
            detail: '旋转方向',
            replaceLen: frag.length,
          });
        }
      }
    }

    return {
      hint: { command: cmd, activeParamIndex, inTuple: true },
      completions: completions.slice(0, 10),
    };
  }

  // Note KV commands: check if typing inside a transition tuple (start, end, dur, fn[, pow])
  const lastLParen = body.lastIndexOf('(');
  const lastRParen = body.lastIndexOf(')');
  const inTuple = lastLParen !== -1 && lastLParen > lastRParen;

  if (inTuple && cmd.allowTransition) {
    const tupleBody = body.slice(lastLParen + 1);
    const parts = splitTopLevelCommaArgs(tupleBody);
    const activeParamIndex = parts.length - 1;
    const frag = parts[parts.length - 1].trim();
    const lowerFrag = frag.toLowerCase();
    const completions: AlphaCompletionItem[] = [];
    if (activeParamIndex === 3) {
      for (const fn of ALPHA_TRANSITION_FUNCTIONS) {
        if (fn.startsWith(lowerFrag)) {
          completions.push({
            label: fn,
            insertText: fn,
            kind: 'keyword',
            detail: 'Alpha 内置缓动函数',
            replaceLen: frag.length,
          });
        }
      }
    }
    return {
      hint: { command: cmd, activeParamIndex, inTuple: true },
      completions: completions.slice(0, 10),
    };
  }

  const lastComma = body.lastIndexOf(',');
  const segment = body.slice(lastComma + 1).trim();
  const eqIdx = segment.indexOf('=');
  const completions: AlphaCompletionItem[] = [];

  if (eqIdx === -1) {
    const lowerSeg = segment.toLowerCase();
    if (cmd.targets) {
      for (const target of cmd.targets) {
        if (target.startsWith(lowerSeg)) {
          completions.push({
            label: `${target}=`,
            insertText: `${target}=`,
            kind: 'target',
            detail: ALPHA_TARGET_DESC[target] ?? target,
            replaceLen: segment.length,
          });
        }
      }
    }
    if (cmd.allowScalarNull && 'null'.startsWith(lowerSeg)) {
      completions.push({
        label: 'NULL',
        insertText: 'NULL',
        kind: 'keyword',
        detail: '恢复默认 / 取消覆盖',
        replaceLen: segment.length,
      });
    }
    if (cmd.allowedKeywords) {
      for (const kw of cmd.allowedKeywords) {
        if (kw.toLowerCase().startsWith(lowerSeg)) {
          completions.push({
            label: kw,
            insertText: kw,
            kind: 'keyword',
            detail: `${cmd.name} 关键字`,
            replaceLen: segment.length,
          });
        }
      }
    }
    if (cmd.valueKind === 'bool') {
      for (const kw of ['TRUE', 'FALSE']) {
        if (kw.toLowerCase().startsWith(lowerSeg)) {
          completions.push({
            label: kw,
            insertText: kw,
            kind: 'keyword',
            detail: '布尔开关',
            replaceLen: segment.length,
          });
        }
      }
    }
  } else {
    const valFrag = segment.slice(eqIdx + 1).trim();
    const lowerVal = valFrag.toLowerCase();
    if (cmd.allowTypedNull && 'null'.startsWith(lowerVal)) {
      completions.push({
        label: 'NULL',
        insertText: 'NULL',
        kind: 'keyword',
        detail: '恢复该对象默认属性',
        replaceLen: valFrag.length,
      });
    }
    if (cmd.allowedKeywords) {
      for (const kw of cmd.allowedKeywords) {
        if (kw.toLowerCase().startsWith(lowerVal)) {
          completions.push({
            label: kw,
            insertText: kw,
            kind: 'keyword',
            detail: `${cmd.name} 关键字`,
            replaceLen: valFrag.length,
          });
        }
      }
    }
  }

  return {
    hint: { command: cmd, activeParamIndex: 0, inTuple: false },
    completions: completions.slice(0, 12),
  };
}

// =========================================================================
// Low-level Parsing Helpers
// =========================================================================

const PLACEHOLDER_PREFIX = '\uE000';
const PLACEHOLDER_SUFFIX = '\uE001';

function isNumericLiteral(s: string): boolean {
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s);
}

function isHexColorLiteral(s: string, allowAlpha = false): boolean {
  const clean = s.startsWith('#') ? s.slice(1) : s;
  if (allowAlpha) return /^[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$/.test(clean);
  return /^[0-9A-Fa-f]{6}$/.test(clean);
}

function isBeatLiteral(s: string, positiveOnly = false): boolean {
  const t = s.trim();
  if (!t) return false;
  if (isNumericLiteral(t)) {
    const v = Number(t);
    return positiveOnly ? v > 0 : v >= 0;
  }
  const m = t.match(/^(\d+)\s*:\s*(\d+)$/);
  if (!m) return false;
  const div = Number(m[1]);
  const cnt = Number(m[2]);
  return div > 0 && (positiveOnly ? cnt > 0 : cnt >= 0);
}

function isMediaPath(s: string, extensions: string[]): boolean {
  const path = s.trim().replace(/^"|"$/g, '').replace(/\\/g, '/');
  if (!path || path.startsWith('/') || path.includes(':')) return false;
  if (path.split('/').some((seg) => seg === '..')) return false;
  const lower = path.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

function parseTokenPlaceholder(
  s: string
): { partIndex: number; category: 'x' | 'y' | 'rgb' } | null {
  const m = s.match(/^\uE000(\d+):(x|y|rgb)\uE001$/);
  if (!m) return null;
  return { partIndex: Number(m[1]), category: m[2] as 'x' | 'y' | 'rgb' };
}

function containsAnyPlaceholder(s: string): boolean {
  return s.includes(PLACEHOLDER_PREFIX);
}

function snippet(text: string, maxLen = 22): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen)}...`;
}

/**
 * Split comma-separated arguments respecting nested `(...)` and quoted `"..."`.
 * Returns null if parentheses or quotes are unbalanced.
 */
function splitBalancedArgs(text: string): string[] | null {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && (i === 0 || text[i - 1] !== '\\')) {
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < 0) return null;
    } else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (depth !== 0 || quoted) return null;
  out.push(text.slice(start).trim());
  return out;
}

function splitTopLevelCommaArgs(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

function isValidSimaiDuration(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  const parts = s.split('##');
  if (parts.length > 2) return false;
  return parts.every((p) =>
    /^(?:\d+(?:\.\d+)?#)?(?:#?\d+(?:\.\d+)?|\d+(?:\.\d+)?:\d+(?:\.\d+)?)$/.test(p.trim())
  );
}

// =========================================================================
// Single Value Validation Helpers (with variable slot registration)
// =========================================================================

function validateNumberOrToken(
  valStr: string,
  cmdName: string,
  label: string,
  bounds: [number, number] | undefined,
  positiveOnly: boolean,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>
): { ok: boolean; usedToken: boolean } {
  const tok = parseTokenPlaceholder(valStr);
  if (tok) {
    if (tok.category === 'rgb') {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `RGB 变量仅允许用于颜色参数，不能用于 ${cmdName} 的 ${label}`,
      });
      return { ok: false, usedToken: true };
    }
    tokenConstraints.set(tok.partIndex, {
      partIndex: tok.partIndex,
      commandName: cmdName,
      expectedKind: 'number',
      bounds: bounds ?? (positiveOnly ? [0.0001, Number.POSITIVE_INFINITY] : undefined),
      positiveOnly,
    });
    return { ok: true, usedToken: true };
  }
  if (containsAnyPlaceholder(valStr)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmdName}*> 的 ${label} 参数位仅允许单个变量`,
    });
    return { ok: false, usedToken: true };
  }
  if (!isNumericLiteral(valStr)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmdName}*> 的 ${label} “${snippet(valStr)}” 不是有效数值`,
    });
    return { ok: false, usedToken: false };
  }
  const num = Number(valStr);
  if (positiveOnly && num <= 0) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmdName}*> 的 ${label} 须为正数（当前 ${valStr}）`,
    });
    return { ok: false, usedToken: false };
  }
  if (bounds) {
    const [lo, hi] = bounds;
    if (num < lo || num > hi) {
      issues.push({
        severity: 'warning',
        code: 'bounds',
        message: `<${cmdName}*> 的 ${label}(${valStr}) 超出范围 [${lo}, ${hi}]`,
      });
    }
  }
  return { ok: true, usedToken: false };
}

function validateColorOrToken(
  valStr: string,
  cmdName: string,
  allowAlpha: boolean,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>
): { ok: boolean; usedToken: boolean } {
  const tok = parseTokenPlaceholder(valStr);
  if (tok) {
    if (tok.category !== 'rgb') {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${cmdName}*> 颜色参数应使用 RGB 变量或 6 位十六进制颜色`,
      });
      return { ok: false, usedToken: true };
    }
    tokenConstraints.set(tok.partIndex, {
      partIndex: tok.partIndex,
      commandName: cmdName,
      expectedKind: 'color',
    });
    return { ok: true, usedToken: true };
  }
  if (containsAnyPlaceholder(valStr)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmdName}*> 颜色参数位仅允许单个 RGB 变量`,
    });
    return { ok: false, usedToken: true };
  }
  if (!isHexColorLiteral(valStr, allowAlpha)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmdName}*> 颜色 “${snippet(valStr)}” 须为 ${allowAlpha ? 'RRGGBB 或 RRGGBBAA' : '6 位十六进制 RRGGBB'}`,
    });
    return { ok: false, usedToken: false };
  }
  return { ok: true, usedToken: false };
}

function validateDurationOrToken(
  valStr: string,
  cmdName: string,
  positiveOnly: boolean,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>
): { ok: boolean; usedToken: boolean } {
  const tok = parseTokenPlaceholder(valStr);
  if (tok) {
    if (tok.category === 'rgb') {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `RGB 变量不能用于 ${cmdName} 的时长参数`,
      });
      return { ok: false, usedToken: true };
    }
    tokenConstraints.set(tok.partIndex, {
      partIndex: tok.partIndex,
      commandName: cmdName,
      expectedKind: 'number',
      bounds: positiveOnly ? [0.0001, Number.POSITIVE_INFINITY] : [0, Number.POSITIVE_INFINITY],
      positiveOnly,
    });
    return { ok: true, usedToken: true };
  }
  if (containsAnyPlaceholder(valStr)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmdName}*> 时长参数位仅允许单个变量`,
    });
    return { ok: false, usedToken: true };
  }
  if (!isBeatLiteral(valStr, positiveOnly)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmdName}*> 时长 “${snippet(valStr)}” 须为${positiveOnly ? '正' : '非负'}秒数或拍数（如 8:1）`,
    });
    return { ok: false, usedToken: false };
  }
  return { ok: true, usedToken: false };
}

function validateScaleOrToken(
  valStr: string,
  cmdName: string,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>
): { ok: boolean; usedToken: boolean } {
  // Check `(scaleX, scaleY)` pair
  if (valStr.startsWith('(') && valStr.endsWith(')')) {
    const pair = splitBalancedArgs(valStr.slice(1, -1));
    if (!pair || pair.length !== 2) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${cmdName}*> 缩放对格式应为 (X倍率,Y倍率)`,
      });
      return { ok: false, usedToken: false };
    }
    const r1 = validateNumberOrToken(pair[0], cmdName, 'X倍率', undefined, true, issues, tokenConstraints);
    const r2 = validateNumberOrToken(pair[1], cmdName, 'Y倍率', undefined, true, issues, tokenConstraints);
    return { ok: r1.ok && r2.ok, usedToken: r1.usedToken || r2.usedToken };
  }
  return validateNumberOrToken(valStr, cmdName, '缩放倍率', undefined, true, issues, tokenConstraints);
}

/**
 * Validate NoteValueTransition tuple `(start, end, duration, function[, power])`.
 * If syntactically valid AND contains any variable token, emit nested-function warning ONLY in template mode!
 */
function validateNoteTransitionTuple(
  valStr: string,
  cmd: AlphaCommandSpec,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>,
  emitNestedFuncWarning: boolean
): boolean {
  const inner = valStr.slice(1, -1);
  const args = splitBalancedArgs(inner);
  if (!args || args.length < 4 || args.length > 5) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmd.name}*> 内置过渡函数需要 4~5 个参数：(起始值,终止值,持续时间,函数[,幂次])`,
    });
    return false;
  }

  let anyToken = false;
  let allOk = true;

  // Validate start (args[0]) and end (args[1])
  for (let idx = 0; idx < 2; idx++) {
    const a = args[idx];
    if (!a) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${cmd.name}*> 过渡函数第 ${idx + 1} 参数不能为空`,
      });
      allOk = false;
      continue;
    }
    // COLOR / COLORV allow NULL as start value (fromUntinted)
    if (idx === 0 && cmd.valueKind === 'color' && a === 'NULL') {
      continue;
    }
    if (cmd.valueKind === 'color') {
      const res = validateColorOrToken(a, cmd.name, false, issues, tokenConstraints);
      if (!res.ok) allOk = false;
      if (res.usedToken) anyToken = true;
    } else if (cmd.valueKind === 'scale') {
      const res = validateScaleOrToken(a, cmd.name, issues, tokenConstraints);
      if (!res.ok) allOk = false;
      if (res.usedToken) anyToken = true;
    } else {
      const res = validateNumberOrToken(
        a,
        cmd.name,
        idx === 0 ? '起始值' : '终止值',
        cmd.numericBounds,
        Boolean(cmd.positiveOnly),
        issues,
        tokenConstraints
      );
      if (!res.ok) allOk = false;
      if (res.usedToken) anyToken = true;
    }
  }

  // Validate duration (args[2])
  const durRes = validateDurationOrToken(args[2], cmd.name, false, issues, tokenConstraints);
  if (!durRes.ok) allOk = false;
  if (durRes.usedToken) anyToken = true;

  // Validate easing function name (args[3]) — variables NOT allowed here!
  const fnRaw = args[3];
  if (containsAnyPlaceholder(fnRaw)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmd.name}*> 过渡函数的缓动函数名位置不能填入变量`,
    });
    allOk = false;
  } else if (!TRANSITION_FN_SET.has(fnRaw)) {
    const lowerFn = fnRaw.toLowerCase();
    if (TRANSITION_FN_SET.has(lowerFn)) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `大小写错误：“${fnRaw}”应为“${lowerFn}”`,
      });
    } else {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${cmd.name}*> 未知过渡函数名 “${snippet(fnRaw)}”`,
      });
    }
    allOk = false;
  }

  // Validate optional 5th param (power, only for easein/easeout/easeinout, 0.1 ~ 100)
  if (args.length === 5) {
    if (!POWER_TRANSITION_FNS.has(fnRaw.toLowerCase())) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${cmd.name}*> 仅 easein / easeout / easeinout 支持第 5 个幂次参数`,
      });
      allOk = false;
    } else {
      const pRes = validateNumberOrToken(
        args[4],
        cmd.name,
        '幂次',
        [0.1, 100],
        true,
        issues,
        tokenConstraints
      );
      if (!pRes.ok) allOk = false;
      if (pRes.usedToken) anyToken = true;
    }
  }

  // Emit nested-function warning ONLY when syntactically valid, variable used, and in template mode!
  if (allOk && anyToken && emitNestedFuncWarning) {
    issues.push({
      severity: 'warning',
      code: 'nested_func',
      message: NESTED_FUNC_WARNING,
    });
  }

  return allOk;
}

// =========================================================================
// Validate Display / Filter / Media Commands
// =========================================================================

function validateStrictBool(
  arg: string,
  cmdName: string,
  issues: AlphaIssue[],
  allowNumeric = false
): boolean {
  if (allowNumeric && (arg === '1' || arg === '0')) return true;
  if (arg === 'True' || arg === 'False' || arg === 'TRUE' || arg === 'FALSE') {
    return true;
  }
  const lower = arg.toLowerCase();
  if (lower === 'true' || lower === 'false') {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `大小写错误：“${arg}”应为“${lower === 'true' ? 'True' : 'False'}”`,
    });
    return false;
  }
  issues.push({
    severity: 'error',
    code: 'syntax',
    message: `<${cmdName}*> 开关参数须为 True 或 False`,
  });
  return false;
}

function validateDisplayCommand(
  cmd: AlphaCommandSpec,
  body: string,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>
): void {
  const isParen = body.startsWith('(') && body.endsWith(')');
  if (cmd.requiresParentheses && !isParen) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmd.name}*> 参数需使用括号包裹，例如 ${cmd.examples[0] ?? ''}`,
    });
    return;
  }
  const inner = isParen ? body.slice(1, -1).trim() : body;
  if (!inner) {
    issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> 缺少参数内容` });
    return;
  }
  const args = splitBalancedArgs(inner);
  if (!args) {
    issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> 参数括号或引号未闭合` });
    return;
  }

  // Handle `Default[, duration]` for commands that support it
  if (cmd.supportsDefaultReset && args[0].toLowerCase() === 'default') {
    if (args[0] !== 'Default') {
      issues.push({ severity: 'error', code: 'syntax', message: `大小写错误：“${args[0]}”应为“Default”` });
      return;
    }
    if (args.length > 2) {
      issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> Default 后最多附带 1 个过渡时间` });
      return;
    }
    if (args.length === 2 && args[1]) {
      validateDurationOrToken(args[1], cmd.name, false, issues, tokenConstraints);
    }
    return;
  }

  // JLINE: (RRGGBB|RRGGBBAA|NULL[, duration])
  if (cmd.name === 'JLINE') {
    if (args.length > 2) {
      issues.push({ severity: 'error', code: 'syntax', message: `<JLINE*> 最多接受 2 个参数（当前 ${args.length} 个）` });
      return;
    }
    if (args[0] !== 'NULL') {
      if (args[0].toLowerCase() === 'null') {
        issues.push({ severity: 'error', code: 'syntax', message: `大小写错误：“${args[0]}”应为“NULL”` });
      } else {
        validateColorOrToken(args[0], 'JLINE', true, issues, tokenConstraints);
      }
    }
    if (args.length === 2 && args[1]) {
      validateDurationOrToken(args[1], 'JLINE', false, issues, tokenConstraints);
    }
    return;
  }

  // TEXT: ("content"[, duration][, x][, y][, size][, font][, index][, style][, transition][, color][, origin])
  if (cmd.name === 'TEXT') {
    if (args.length < 1 || args.length > 11) {
      issues.push({ severity: 'error', code: 'syntax', message: `<TEXT*> 参数个数应为 1~11 个（当前 ${args.length} 个）` });
      return;
    }
    if (args[0].length < 2 || !args[0].startsWith('"') || !args[0].endsWith('"')) {
      issues.push({ severity: 'error', code: 'syntax', message: '<TEXT*> 第 1 个字幕内容参数必须用双引号包裹' });
      return;
    }
    const isPositional = args.slice(1).every((a) => !a.includes('='));
    if (isPositional) {
      if (args[1]) validateDurationOrToken(args[1], 'TEXT', false, issues, tokenConstraints);
      if (args[2]) validateNumberOrToken(args[2], 'TEXT', 'x', undefined, false, issues, tokenConstraints);
      if (args[3]) validateNumberOrToken(args[3], 'TEXT', 'y', undefined, false, issues, tokenConstraints);
      if (args[4]) validateNumberOrToken(args[4], 'TEXT', '字号', undefined, false, issues, tokenConstraints);
      if (args[5] && !containsAnyPlaceholder(args[5])) {
        const compact = args[5].replace(/["\s-]/g, '').toUpperCase();
        if (!SUBTITLE_FONTS.has(compact) && !/\.(?:ttf|otf)$/i.test(args[5].replace(/^"|"$/g, ''))) {
          issues.push({ severity: 'error', code: 'syntax', message: `<TEXT*> 未知字体 “${snippet(args[5])}”` });
        }
      }
      if (args[6]) {
        const tok = parseTokenPlaceholder(args[6]);
        if (!tok && (!/^\d+$/.test(args[6]) || Number(args[6]) < 0)) {
          issues.push({ severity: 'error', code: 'syntax', message: '<TEXT*> index 须为非负整数' });
        } else if (tok) {
          validateNumberOrToken(args[6], 'TEXT', 'index', [0, 99999], false, issues, tokenConstraints);
        }
      }
      if (args[7] && !['Default', 'Fade', 'Typewriter'].includes(args[7])) {
        issues.push({ severity: 'error', code: 'syntax', message: '<TEXT*> style 须为 Default / Fade / Typewriter' });
      }
      if (args[8]) validateDurationOrToken(args[8], 'TEXT', false, issues, tokenConstraints);
      if (args[9]) validateColorOrToken(args[9], 'TEXT', false, issues, tokenConstraints);
      if (args[10] && !['TopLeft', 'Center'].includes(args[10])) {
        issues.push({ severity: 'error', code: 'syntax', message: '<TEXT*> origin 须为 TopLeft / Center' });
      }
    } else {
      const seenKeys = new Set<string>();
      for (let idx = 1; idx < args.length; idx++) {
        const item = args[idx];
        const eq = item.indexOf('=');
        if (eq > 0) {
          const k = item.slice(0, eq).trim().toLowerCase();
          const v = item.slice(eq + 1).trim();
          if (seenKeys.has(k)) {
            issues.push({ severity: 'error', code: 'syntax', message: `<TEXT*> 命名参数 “${k}” 不能重复` });
            continue;
          }
          seenKeys.add(k);
          if (k === 'x' || k === 'y' || k === 'size') {
            validateNumberOrToken(v, 'TEXT', k, undefined, false, issues, tokenConstraints);
          } else if (k === 'color') {
            validateColorOrToken(v, 'TEXT', false, issues, tokenConstraints);
          } else if (k === 'transition') {
            validateDurationOrToken(v, 'TEXT', false, issues, tokenConstraints);
          } else if (k === 'index') {
            validateNumberOrToken(v, 'TEXT', 'index', [0, 99999], false, issues, tokenConstraints);
          } else if (k === 'style') {
            if (!['Default', 'Fade', 'Typewriter'].includes(v)) {
              issues.push({ severity: 'error', code: 'syntax', message: '<TEXT*> style 须为 Default / Fade / Typewriter' });
            }
          } else if (k === 'origin') {
            if (!['TopLeft', 'Center'].includes(v)) {
              issues.push({ severity: 'error', code: 'syntax', message: '<TEXT*> origin 须为 TopLeft / Center' });
            }
          } else if (k === 'font') {
            const compact = v.replace(/["\s-]/g, '').toUpperCase();
            if (!SUBTITLE_FONTS.has(compact) && !/\.(?:ttf|otf)$/i.test(v.replace(/^"|"$/g, ''))) {
              issues.push({ severity: 'error', code: 'syntax', message: `<TEXT*> 未知字体 “${snippet(v)}”` });
            }
          } else {
            issues.push({ severity: 'error', code: 'syntax', message: `<TEXT*> 未知命名参数 “${k}”` });
          }
        } else {
          validateDurationOrToken(item, 'TEXT', false, issues, tokenConstraints);
        }
      }
    }
    return;
  }

  // JUDGELINE: (0|1|2|3|4|False|Default[, duration])
  if (cmd.name === 'JUDGELINE') {
    if (args.length > 2) {
      issues.push({ severity: 'error', code: 'syntax', message: `<JUDGELINE*> 最多接受 2 个参数（当前 ${args.length} 个）` });
      return;
    }
    if (args[0] !== 'False') {
      const tok = parseTokenPlaceholder(args[0]);
      if (tok) {
        validateNumberOrToken(args[0], 'JUDGELINE', '样式编号', [0, 65535], false, issues, tokenConstraints);
      } else if (!/^\d+$/.test(args[0]) || Number(args[0]) > 65535) {
        issues.push({ severity: 'error', code: 'syntax', message: '<JUDGELINE*> 样式须为 0~65535、False 或 Default' });
      }
    }
    if (args.length === 2 && args[1]) {
      validateDurationOrToken(args[1], 'JUDGELINE', false, issues, tokenConstraints);
    }
    return;
  }

  // JUDGELINEEXPAND
  if (cmd.name === 'JUDGELINEEXPAND') {
    const first = args[0];
    if (first === 'False') {
      if (args.length > 1) {
        issues.push({ severity: 'error', code: 'syntax', message: '<JUDGELINEEXPAND*(False)> 不接受额外参数' });
      }
      return;
    }
    if (first === 'True') {
      if (args.length > 3) {
        issues.push({ severity: 'error', code: 'syntax', message: `<JUDGELINEEXPAND*> 参数过多（最多 3 个）` });
        return;
      }
      if (args[1]) validateDurationOrToken(args[1], 'JUDGELINEEXPAND', false, issues, tokenConstraints);
      if (args[2] && !['1', '-1', 'CW', 'CCW'].includes(args[2])) {
        issues.push({ severity: 'error', code: 'syntax', message: '<JUDGELINEEXPAND*> 方向须为 1 / -1 / CW / CCW' });
      }
      return;
    }
    if (first.toLowerCase() === 'true' || first.toLowerCase() === 'false') {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `大小写错误：“${first}”应为“${first.toLowerCase() === 'true' ? 'True' : 'False'}”`,
      });
      return;
    }
    // Plain form: (duration[, dir])
    if (args.length > 2) {
      issues.push({ severity: 'error', code: 'syntax', message: `<JUDGELINEEXPAND*> 参数个数不合法` });
      return;
    }
    validateDurationOrToken(args[0], 'JUDGELINEEXPAND', false, issues, tokenConstraints);
    if (args[1] && !['1', '-1', 'CW', 'CCW'].includes(args[1])) {
      issues.push({ severity: 'error', code: 'syntax', message: '<JUDGELINEEXPAND*> 方向须为 1 / -1 / CW / CCW' });
    }
    return;
  }

  // SHOWJUDGETEXT / SHOWJUDGEINFO / SHOWCOMBOINFO
  if (
    cmd.name === 'SHOWJUDGETEXT' ||
    cmd.name === 'SHOWJUDGEINFO' ||
    cmd.name === 'SHOWCOMBOINFO'
  ) {
    if (args.length > 2) {
      issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> 最多接受 2 个参数` });
      return;
    }
    validateStrictBool(args[0], cmd.name, issues);
    if (args.length === 2 && args[1]) {
      validateDurationOrToken(args[1], cmd.name, false, issues, tokenConstraints);
    }
    return;
  }

  // OUTERBRIGHTNESS / INNERBRIGHTNESS
  if (cmd.name === 'OUTERBRIGHTNESS' || cmd.name === 'INNERBRIGHTNESS') {
    if (args.length > 2) {
      issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> 最多接受 2 个参数` });
      return;
    }
    validateNumberOrToken(args[0], cmd.name, '遮暗值', [0, 1], false, issues, tokenConstraints);
    if (args.length === 2 && args[1]) {
      validateDurationOrToken(args[1], cmd.name, false, issues, tokenConstraints);
    }
    return;
  }

  // COMBODISPLAY
  if (cmd.name === 'COMBODISPLAY') {
    if (args.length > 2) {
      issues.push({ severity: 'error', code: 'syntax', message: '<COMBODISPLAY*> 最多接受 2 个参数' });
      return;
    }
    const modeCompact = args[0].replace(/[\s_]/g, '').toUpperCase();
    const isNumMode = /^\d+$/.test(modeCompact) && COMBO_MODE_NUMS.has(Number(modeCompact));
    if (!COMBO_MODE_NAMES.has(modeCompact) && !isNumMode) {
      issues.push({ severity: 'error', code: 'syntax', message: `<COMBODISPLAY*> 未知显示模式 “${snippet(args[0])}”` });
    }
    if (args.length === 2 && args[1]) {
      validateDurationOrToken(args[1], 'COMBODISPLAY', false, issues, tokenConstraints);
    }
  }
}

function validateMediaCommand(
  cmd: AlphaCommandSpec,
  body: string,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>
): void {
  if (!body.startsWith('(') || !body.endsWith(')')) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmd.name}*> 参数需使用括号包裹，例如 ${cmd.examples[0] ?? ''}`,
    });
    return;
  }
  const args = splitBalancedArgs(body.slice(1, -1).trim());
  if (!args || args.length === 0 || !args[0]) {
    issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> 缺少参数内容` });
    return;
  }
  const first = args[0];
  if (first === 'False') {
    if (cmd.name === 'AUDIO' && args.length > 1) {
      issues.push({ severity: 'error', code: 'syntax', message: '<AUDIO*(False)> 不接受额外参数' });
    } else if (cmd.name === 'PVOVERLAY') {
      if (args.length > 2) {
        issues.push({ severity: 'error', code: 'syntax', message: '<PVOVERLAY*(False)> 最多附带 1 个过渡时间' });
      } else if (args[1]) {
        validateDurationOrToken(args[1], 'PVOVERLAY', false, issues, tokenConstraints);
      }
    }
    return;
  }
  if (!validateStrictBool(first, cmd.name, issues)) return;
  const maxArgs = cmd.name === 'PVOVERLAY' ? 3 : 2;
  if (args.length < 2 || args.length > maxArgs) {
    issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> 参数个数应为 2~${maxArgs} 个` });
    return;
  }
  const exts = cmd.name === 'AUDIO' ? ['.ogg', '.wav', '.mp3'] : ['.png', '.jpg', '.jpeg', '.mp4'];
  if (!isMediaPath(args[1], exts)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmd.name}*> 需填写相对媒体路径（${exts.join(' / ')}）`,
    });
  }
  if (args[2]) {
    validateDurationOrToken(args[2], cmd.name, false, issues, tokenConstraints);
  }
}

function validateFilterCommand(
  cmd: AlphaCommandSpec,
  body: string,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>
): void {
  if (!body.startsWith('(') || !body.endsWith(')')) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${cmd.name}*> 参数需使用括号包裹，例如 ${cmd.examples[0] ?? ''}`,
    });
    return;
  }
  const inner = body.slice(1, -1).trim();
  if (!inner) {
    issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> 缺少参数内容` });
    return;
  }
  const args = splitBalancedArgs(inner);
  if (!args) {
    issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*> 参数括号未闭合` });
    return;
  }

  const first = args[0];
  const lowerFirst = first.toLowerCase();

  // Case check for True / False / Instant
  if (lowerFirst === 'true' && first !== 'True') {
    issues.push({ severity: 'error', code: 'syntax', message: `大小写错误：“${first}”应为“True”` });
    return;
  }
  if (lowerFirst === 'false' && first !== 'False') {
    issues.push({ severity: 'error', code: 'syntax', message: `大小写错误：“${first}”应为“False”` });
    return;
  }
  if (lowerFirst === 'instant' && first !== 'Instant') {
    issues.push({ severity: 'error', code: 'syntax', message: `大小写错误：“${first}”应为“Instant”` });
    return;
  }

  const kind = cmd.filterParamKind ?? 'strength';

  // ---- StateOff: (False[, duration][, pvFlag]) ----
  if (first === 'False') {
    if (kind === 'flip') {
      if (args.length > 2) {
        issues.push({ severity: 'error', code: 'syntax', message: '<FLIP*(False)> 最多 2 个参数' });
      } else if (args[1]) {
        validateStrictBool(args[1], 'FLIP', issues);
      }
      return;
    }
    const maxOff = cmd.filterAllowsPvFlag ? 3 : 2;
    if (args.length > maxOff) {
      issues.push({ severity: 'error', code: 'syntax', message: `<${cmd.name}*(False)> 参数过多（最多 ${maxOff} 个）` });
      return;
    }
    if (args.length === 2 && args[1]) {
      if (cmd.filterAllowsPvFlag && (args[1] === 'True' || args[1] === 'False')) {
        return;
      }
      validateDurationOrToken(args[1], cmd.name, false, issues, tokenConstraints);
    } else if (args.length === 3) {
      if (args[1]) validateDurationOrToken(args[1], cmd.name, false, issues, tokenConstraints);
      validateStrictBool(args[2], cmd.name, issues);
    }
    return;
  }

  // ---- StateOn & Instant ----
  if (first === 'True' || first === 'Instant') {
    const isInstant = first === 'Instant';
    // Strip optional trailing PV / gradient / notesOnly boolean flag if present
    let coreArgs = args.slice(1);
    const hasTrailingBool =
      (kind === 'vignette' || kind === 'flip' || cmd.filterAllowsPvFlag) &&
      coreArgs.length >= 2 &&
      (coreArgs[coreArgs.length - 1] === 'True' || coreArgs[coreArgs.length - 1] === 'False');
    if (hasTrailingBool) {
      coreArgs = coreArgs.slice(0, -1);
    }

    if (kind === 'tint') {
      const minC = isInstant ? 3 : 2;
      const maxC = 3;
      if (coreArgs.length < minC || coreArgs.length > maxC) {
        issues.push({ severity: 'error', code: 'syntax', message: `<TINT*> 参数个数不合法` });
        return;
      }
      validateColorOrToken(coreArgs[0], 'TINT', false, issues, tokenConstraints);
      validateNumberOrToken(coreArgs[1], 'TINT', '强度', undefined, false, issues, tokenConstraints);
      if (coreArgs[2]) validateDurationOrToken(coreArgs[2], 'TINT', false, issues, tokenConstraints);
      return;
    }

    if (kind === 'move') {
      const minC = isInstant ? 3 : 2;
      const maxC = 3;
      if (coreArgs.length < minC || coreArgs.length > maxC) {
        issues.push({ severity: 'error', code: 'syntax', message: `<MOVE*> 参数个数不合法` });
        return;
      }
      validateNumberOrToken(coreArgs[0], 'MOVE', 'dx', undefined, false, issues, tokenConstraints);
      validateNumberOrToken(coreArgs[1], 'MOVE', 'dy', undefined, false, issues, tokenConstraints);
      if (coreArgs[2]) validateDurationOrToken(coreArgs[2], 'MOVE', false, issues, tokenConstraints);
      return;
    }

    if (kind === 'shake') {
      const minC = isInstant ? 3 : 2;
      const maxC = 4;
      if (coreArgs.length < minC || coreArgs.length > maxC) {
        issues.push({ severity: 'error', code: 'syntax', message: `<SHAKE*> 参数个数不合法` });
        return;
      }
      validateNumberOrToken(coreArgs[0], 'SHAKE', '强度', undefined, false, issues, tokenConstraints);
      validateNumberOrToken(coreArgs[1], 'SHAKE', '频率', undefined, false, issues, tokenConstraints);
      if (isInstant) {
        if (coreArgs.length === 3) {
          validateDurationOrToken(coreArgs[2], 'SHAKE', false, issues, tokenConstraints);
        } else {
          if (coreArgs[2]) validateNumberOrToken(coreArgs[2], 'SHAKE', '角度', undefined, false, issues, tokenConstraints);
          validateDurationOrToken(coreArgs[3], 'SHAKE', false, issues, tokenConstraints);
        }
      } else {
        if (coreArgs[2]) validateNumberOrToken(coreArgs[2], 'SHAKE', '角度', undefined, false, issues, tokenConstraints);
        if (coreArgs[3]) validateDurationOrToken(coreArgs[3], 'SHAKE', false, issues, tokenConstraints);
      }
      return;
    }

    if (kind === 'flip') {
      if (isInstant) {
        if (coreArgs.length !== 2) {
          issues.push({ severity: 'error', code: 'syntax', message: '<FLIP*(Instant,...)> 需要角度与持续时间' });
          return;
        }
        validateNumberOrToken(coreArgs[0], 'FLIP', '角度', undefined, false, issues, tokenConstraints);
        validateDurationOrToken(coreArgs[1], 'FLIP', false, issues, tokenConstraints);
      } else {
        if (coreArgs.length !== 1) {
          issues.push({ severity: 'error', code: 'syntax', message: '<FLIP*(True,...)> 需要角度参数' });
          return;
        }
        validateNumberOrToken(coreArgs[0], 'FLIP', '角度', undefined, false, issues, tokenConstraints);
      }
      return;
    }

    // Standard 1-value filters (strength / angle / scale / vignette)
    const minC = isInstant ? 2 : 1;
    const maxC = 2;
    if (coreArgs.length < minC || coreArgs.length > maxC) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${cmd.name}*> 参数个数应为 ${minC + 1}~${maxC + 1} 个（当前 ${args.length} 个）`,
      });
      return;
    }
    const valLabel = kind === 'angle' ? '角度' : kind === 'scale' ? '倍率' : '强度';
    validateNumberOrToken(coreArgs[0], cmd.name, valLabel, cmd.numericBounds, false, issues, tokenConstraints);
    if (coreArgs[1]) {
      validateDurationOrToken(coreArgs[1], cmd.name, false, issues, tokenConstraints);
    }
    return;
  }

  // ---- Legacy Plain Form: (duration, strength) or 4-part envelope (d1, d2, d3, val...) ----
  if (args.length === 2) {
    validateDurationOrToken(args[0], cmd.name, false, issues, tokenConstraints);
    validateNumberOrToken(args[1], cmd.name, '参数', cmd.numericBounds, false, issues, tokenConstraints);
    return;
  }
  if (args.length >= 4 && args.length <= 6) {
    validateDurationOrToken(args[0], cmd.name, false, issues, tokenConstraints);
    validateDurationOrToken(args[1], cmd.name, false, issues, tokenConstraints);
    validateDurationOrToken(args[2], cmd.name, false, issues, tokenConstraints);
    if (kind === 'tint') {
      validateNumberOrToken(args[3], cmd.name, '强度', undefined, false, issues, tokenConstraints);
      if (args[4]) validateColorOrToken(args[4], cmd.name, false, issues, tokenConstraints);
    } else {
      validateNumberOrToken(args[3], cmd.name, '参数', cmd.numericBounds, false, issues, tokenConstraints);
    }
    return;
  }

  issues.push({
    severity: 'error',
    code: 'syntax',
    message: `<${cmd.name}*> 第 1 个参数须为 True / False / Instant（当前 “${snippet(first)}”）`,
  });
}

// =========================================================================
// Validate Single `<...>` Tag (Strict Priority: Unknown -> Case -> `*` -> Body)
// =========================================================================

function validateAlphaTag(
  tagContent: string,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>,
  foundCommands: string[],
  emitNestedFuncWarning: boolean
): string[] {
  const starIdx = tagContent.indexOf('*');
  let rawCmd: string;
  if (starIdx !== -1) {
    rawCmd = tagContent.slice(0, starIdx).trim();
  } else {
    const trimmedTag = tagContent.trim();
    const leadingIdent = trimmedTag.match(/^[a-zA-Z]+/);
    rawCmd = leadingIdent ? leadingIdent[0] : trimmedTag;
  }

  if (!rawCmd || containsAnyPlaceholder(rawCmd)) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: '指令名位置不能为空或包含变量',
    });
    return [];
  }

  // Priority 1 & 2: Unknown command first, then exact case sensitivity
  const exactCmd = ALPHA_COMMAND_EXACT_MAP.get(rawCmd);
  if (!exactCmd) {
    const caseMatch = ALPHA_COMMAND_LOWER_MAP.get(rawCmd.toLowerCase());
    if (caseMatch) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `大小写错误：“${rawCmd}”应为“${caseMatch.name}”`,
      });
    } else {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `未知指令：“${rawCmd}”`,
      });
    }
    return [];
  }

  // Priority 3: Missing `*`
  if (starIdx === -1) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `指令 <${exactCmd.name}> 缺少 "*" 分隔符`,
    });
    return [];
  }

  const body = tagContent.slice(starIdx + 1).trim();
  foundCommands.push(exactCmd.name);

  if (!body) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${exactCmd.name}*> 缺少参数内容`,
    });
    return [];
  }

  // Display / Media / Filter commands
  if (exactCmd.syntaxKind === 'display') {
    validateDisplayCommand(exactCmd, body, issues, tokenConstraints);
    return [exactCmd.name];
  }
  if (exactCmd.syntaxKind === 'media') {
    validateMediaCommand(exactCmd, body, issues, tokenConstraints);
    return [exactCmd.name];
  }
  if (exactCmd.syntaxKind === 'filter') {
    validateFilterCommand(exactCmd, body, issues, tokenConstraints);
    return [exactCmd.name];
  }

  // ----- Note Commands (SV, HS, SPAWN, SPAWNMODE, BOUNCE, DESTROY, FAKE, COLOR, COLORV, SIZE, SIZEV, ALPHA, ALPHAV, ANGLE, ANGLEV) -----
  const tagScopes = new Set<string>();
  const targetSet = new Set(exactCmd.targets ?? []);
  const entries = splitBalancedArgs(body);
  if (!entries) {
    issues.push({
      severity: 'error',
      code: 'syntax',
      message: `<${exactCmd.name}*> 参数括号未配对`,
    });
    return [];
  }

  let bareParamCount = 0;
  const seenTargetsInTag = new Set<string>();

  for (const rawEntry of entries) {
    const entry = rawEntry.trim();
    if (!entry) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${exactCmd.name}*> 存在空参数项`,
      });
      continue;
    }

    const eqIdx = entry.indexOf('=');
    const isTyped = eqIdx !== -1 && !entry.startsWith('(');
    let valStr = entry;

    if (isTyped) {
      const target = entry.slice(0, eqIdx).trim();
      valStr = entry.slice(eqIdx + 1).trim();

      if (!target || containsAnyPlaceholder(target)) {
        issues.push({
          severity: 'error',
          code: 'syntax',
          message: `<${exactCmd.name}*> 对象名位置无效`,
        });
        continue;
      }
      if (!targetSet.has(target)) {
        const canonical = TARGET_LOWER_MAP.get(target.toLowerCase());
        if (canonical && targetSet.has(canonical)) {
          issues.push({
            severity: 'error',
            code: 'syntax',
            message: `大小写错误：“${target}”应为“${canonical}”`,
          });
        } else {
          issues.push({
            severity: 'error',
            code: 'syntax',
            message: `<${exactCmd.name}*> 不支持对象名 “${target}”`,
          });
        }
        continue;
      }
      if (seenTargetsInTag.has(target)) {
        issues.push({
          severity: 'error',
          code: 'syntax',
          message: `<${exactCmd.name}*> 内部重复指定了对象 “${target}”`,
        });
      }
      seenTargetsInTag.add(target);
      tagScopes.add(`${exactCmd.name}(${target})`);
    } else {
      bareParamCount += 1;
      if (entries.length > 1) {
        issues.push({
          severity: 'error',
          code: 'syntax',
          message:
            bareParamCount > 1
              ? `<${exactCmd.name}*> 存在多余参数（不能包含多个无对象参数，请改用 对象=值 格式）`
              : `<${exactCmd.name}*> 多参数时不能混用无对象数值，请全部使用 对象=值 格式`,
        });
      }
      tagScopes.add(exactCmd.name);
    }

    if (!valStr) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${exactCmd.name}*> 参数值不能为空`,
      });
      continue;
    }

    // Check NULL / False reset
    const allowNullHere = isTyped ? exactCmd.allowTypedNull : exactCmd.allowScalarNull;
    if (allowNullHere && valStr === 'NULL') continue;
    if (allowNullHere && valStr.toLowerCase() === 'null') {
      issues.push({ severity: 'error', code: 'syntax', message: `大小写错误：“${valStr}”应为“NULL”` });
      continue;
    }
    if (exactCmd.allowFalseReset && (valStr === 'False' || valStr === 'FALSE')) continue;

    // Unwrap parenthesized scalar if allowed (e.g. <SPAWNMODE*(Once)>)
    if (exactCmd.allowParenthesizedScalar && valStr.startsWith('(') && valStr.endsWith(')')) {
      valStr = valStr.slice(1, -1).trim();
    }

    // Check Alpha built-in NoteValueTransition tuple `(start, end, duration, function[, power])`
    if (valStr.startsWith('(') && valStr.endsWith(')')) {
      const innerArgs = splitBalancedArgs(valStr.slice(1, -1));
      // SIZE / SIZEV 2-element `(scaleX, scaleY)` is a scale pair, NOT a transition function
      if (exactCmd.valueKind === 'scale' && innerArgs && innerArgs.length === 2) {
        validateScaleOrToken(valStr, exactCmd.name, issues, tokenConstraints);
        continue;
      }
      if (exactCmd.allowTransition) {
        validateNoteTransitionTuple(
          valStr,
          exactCmd,
          issues,
          tokenConstraints,
          emitNestedFuncWarning
        );
        continue;
      }
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `<${exactCmd.name}*> 不支持括号函数元组写法`,
      });
      continue;
    }

    // Standard single value
    if (exactCmd.valueKind === 'color') {
      validateColorOrToken(valStr, exactCmd.name, false, issues, tokenConstraints);
    } else if (exactCmd.valueKind === 'scale') {
      validateScaleOrToken(valStr, exactCmd.name, issues, tokenConstraints);
    } else if (exactCmd.valueKind === 'number') {
      validateNumberOrToken(
        valStr,
        exactCmd.name,
        '数值',
        exactCmd.numericBounds,
        Boolean(exactCmd.positiveOnly),
        issues,
        tokenConstraints
      );
    } else if (exactCmd.valueKind === 'duration') {
      validateDurationOrToken(valStr, exactCmd.name, Boolean(exactCmd.positiveOnly), issues, tokenConstraints);
    } else if (exactCmd.valueKind === 'bool') {
      if (containsAnyPlaceholder(valStr)) {
        issues.push({ severity: 'error', code: 'syntax', message: `<${exactCmd.name}*> 不支持插入变量` });
      } else {
        validateStrictBool(valStr, exactCmd.name, issues, Boolean(exactCmd.allowNumericBool));
      }
    } else if (exactCmd.valueKind === 'keyword') {
      if (containsAnyPlaceholder(valStr)) {
        issues.push({ severity: 'error', code: 'syntax', message: `<${exactCmd.name}*> 不支持插入变量` });
      } else if (!exactCmd.allowedKeywords?.includes(valStr)) {
        const cm = exactCmd.allowedKeywords?.find((k) => k.toLowerCase() === valStr.toLowerCase());
        if (cm) {
          issues.push({ severity: 'error', code: 'syntax', message: `大小写错误：“${valStr}”应为“${cm}”` });
        } else {
          issues.push({
            severity: 'error',
            code: 'syntax',
            message: `<${exactCmd.name}*> 无效关键字 “${snippet(valStr)}”（可选：${(exactCmd.allowedKeywords ?? []).join(' / ')}）`,
          });
        }
      }
    }
  }

  return Array.from(tagScopes);
}

// =========================================================================
// Outside-Tag Simai / MajdataViewAlpha Chart Validator
// =========================================================================

function stripBalancedInheritance(
  rawTok: string,
  issues: AlphaIssue[]
): { tok: string; ok: boolean } {
  let out = '';
  let i = 0;
  while (i < rawTok.length) {
    if (rawTok[i] === '~') {
      if (i + 1 < rawTok.length && rawTok[i + 1] === '[') {
        let depth = 0;
        let close = -1;
        for (let k = i + 1; k < rawTok.length; k++) {
          if (rawTok[k] === '[') depth++;
          else if (rawTok[k] === ']') {
            depth--;
            if (depth === 0) {
              close = k;
              break;
            }
          }
        }
        if (close === -1) {
          issues.push({
            severity: 'error',
            code: 'syntax',
            message: `皮肤继承语法错误：“${snippet(rawTok)}”`,
          });
          return { tok: rawTok, ok: false };
        }
        const inner = rawTok.slice(i + 2, close).trim();
        if (!inner) {
          issues.push({
            severity: 'error',
            code: 'syntax',
            message: '皮肤继承标记 "~[]" 不能为空',
          });
          return { tok: rawTok, ok: false };
        }
        i = close + 1;
        continue;
      }
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `继承语法错误（请使用 ~[...] 形式）：“${snippet(rawTok)}”`,
      });
      return { tok: rawTok, ok: false };
    }
    out += rawTok[i];
    i++;
  }
  return { tok: out, ok: true };
}

function validateOutsideChartSlot(
  slotOutside: string,
  issues: AlphaIssue[],
  tokenConstraints: Map<number, AlphaTokenConstraint>,
  hadPriorSlotContent = false,
  allowLeadingEachSep = false,
  allowTrailingEachSep = false
): { recognized: boolean; producedNonMarkerContent: boolean } {
  const text = slotOutside
    .replace(/@\*|\*@|@(?:NULL|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?)(?![0-9a-fA-F])/g, ' ')
    .replace(/^\s*@\s*/, '')
    .trim();
  if (!text) return { recognized: false, producedNonMarkerContent: false };

  const initialErrCount = issues.length;
  let recognizedAny = false;
  let seenNonMarker = hadPriorSlotContent;
  let i = 0;
  let remaining = '';

  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') {
      const close = text.indexOf('}', i + 1);
      if (close === -1) {
        issues.push({ severity: 'error', code: 'syntax', message: '拍数标记 "{" 未闭合' });
        return { recognized: false, producedNonMarkerContent: seenNonMarker };
      }
      const rawMarker = text.slice(i, close + 1);
      const inner = text.slice(i + 1, close).trim();
      const tok = parseTokenPlaceholder(inner);
      let markerValid = false;
      if (tok) {
        if (tok.category === 'rgb') {
          issues.push({
            severity: 'error',
            code: 'syntax',
            message: '拍数标记 "{...}" 内不能使用 RGB 变量',
          });
        } else {
          tokenConstraints.set(tok.partIndex, {
            partIndex: tok.partIndex,
            commandName: '拍数标记',
            expectedKind: 'number',
            bounds: [0.0001, Number.POSITIVE_INFINITY],
            positiveOnly: true,
          });
          recognizedAny = true;
          markerValid = true;
        }
      } else if (inner.startsWith('#')) {
        const secStr = inner.slice(1).trim();
        if (!isNumericLiteral(secStr) || Number(secStr) <= 0) {
          issues.push({
            severity: 'error',
            code: 'syntax',
            message: `拍数标记 “{${snippet(inner)}}” 须为正数`,
          });
        } else {
          recognizedAny = true;
          markerValid = true;
        }
      } else if (!isNumericLiteral(inner) || Number(inner) <= 0) {
        issues.push({
          severity: 'error',
          code: 'syntax',
          message: `拍数分割 “{${snippet(inner)}}” 须为正数`,
        });
      } else {
        recognizedAny = true;
        markerValid = true;
      }
      if (markerValid && seenNonMarker) {
        const displayMarker = rawMarker.replace(/\uE000\d+:(?:x|y|rgb)\uE001/g, '变量');
        issues.push({
          severity: 'warning',
          code: 'marker_position',
          message: `分音记号 “${snippet(displayMarker)}” 未处于该项开头，制谱器可能会忽略其前面的音符`,
        });
      }
      i = close + 1;
      continue;
    }
    if (ch === '}') {
      issues.push({ severity: 'error', code: 'syntax', message: '存在多余的 "}"' });
      return { recognized: false, producedNonMarkerContent: seenNonMarker };
    }
    if (ch === '(') {
      const close = text.indexOf(')', i + 1);
      if (close === -1) {
        issues.push({ severity: 'error', code: 'syntax', message: 'BPM 标记 "(" 未闭合' });
        return { recognized: false, producedNonMarkerContent: seenNonMarker };
      }
      const rawMarker = text.slice(i, close + 1);
      const inner = text.slice(i + 1, close).trim();
      const tok = parseTokenPlaceholder(inner);
      let markerValid = false;
      if (tok) {
        if (tok.category === 'rgb') {
          issues.push({
            severity: 'error',
            code: 'syntax',
            message: 'BPM 标记 "(...)" 内不能使用 RGB 变量',
          });
        } else {
          tokenConstraints.set(tok.partIndex, {
            partIndex: tok.partIndex,
            commandName: 'BPM',
            expectedKind: 'number',
            bounds: [0.0001, Number.POSITIVE_INFINITY],
            positiveOnly: true,
          });
          recognizedAny = true;
          markerValid = true;
        }
      } else if (!isNumericLiteral(inner) || Number(inner) <= 0) {
        issues.push({
          severity: 'error',
          code: 'syntax',
          message: `BPM 标记 “(${snippet(inner)})” 须为正数`,
        });
      } else {
        recognizedAny = true;
        markerValid = true;
      }
      if (markerValid && seenNonMarker) {
        const displayMarker = rawMarker.replace(/\uE000\d+:(?:x|y|rgb)\uE001/g, '变量');
        issues.push({
          severity: 'warning',
          code: 'marker_position',
          message: `BPM 记号 “${snippet(displayMarker)}” 未处于该项开头，制谱器可能会忽略其前面的音符`,
        });
      }
      i = close + 1;
      continue;
    }
    if (ch === ')') {
      issues.push({ severity: 'error', code: 'syntax', message: '存在多余的 ")"' });
      return { recognized: false, producedNonMarkerContent: seenNonMarker };
    }
    if (!/\s/.test(ch)) {
      seenNonMarker = true;
    }
    remaining += ch;
    i++;
  }

  remaining = remaining.trim();
  if (!remaining) {
    return {
      recognized: recognizedAny && issues.length === initialErrCount,
      producedNonMarkerContent: seenNonMarker,
    };
  }

  if (containsAnyPlaceholder(remaining)) {
    const match = remaining.match(/\uE000\d+:(x|y|rgb)\uE001/);
    if (match?.[1] === 'rgb') {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: 'RGB 变量仅允许用于 COLOR / COLORV / JLINE / TINT / TEXT 等颜色参数',
      });
    } else {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: 'Alpha 模式下变量应放在效果指令参数位、拍数或 BPM 标记中',
      });
    }
    return { recognized: false, producedNonMarkerContent: true };
  }

  const noteTokens: string[] = [];
  let segStart = 0;
  let bDepth = 0;
  for (let k = 0; k < remaining.length; k++) {
    const c = remaining[k];
    if (c === '[') bDepth++;
    else if (c === ']' && bDepth > 0) bDepth--;
    else if ((c === '/' || c === '`') && bDepth === 0) {
      noteTokens.push(remaining.slice(segStart, k).trim());
      segStart = k + 1;
    }
  }
  noteTokens.push(remaining.slice(segStart).trim());

  for (let tokIdx = 0; tokIdx < noteTokens.length; tokIdx++) {
    const rawTok = noteTokens[tokIdx];
    if (!rawTok) {
      if (
        (tokIdx === 0 && allowLeadingEachSep && noteTokens.length > 1) ||
        (tokIdx === noteTokens.length - 1 && allowTrailingEachSep && noteTokens.length > 1)
      ) {
        continue;
      }
      issues.push({ severity: 'error', code: 'syntax', message: '存在空的同押分隔符 "/"' });
      continue;
    }
    if (rawTok === 'E') {
      recognizedAny = true;
      continue;
    }

    let bracketDepth = 0;
    let badBracket = false;
    for (const c of rawTok) {
      if (c === '[') bracketDepth++;
      else if (c === ']') bracketDepth--;
      if (bracketDepth < 0) {
        issues.push({ severity: 'error', code: 'syntax', message: `音符 “${snippet(rawTok)}” 中存在多余 "]"` });
        badBracket = true;
        break;
      }
    }
    if (badBracket) continue;
    if (bracketDepth !== 0) {
      issues.push({ severity: 'error', code: 'syntax', message: `音符 “${snippet(rawTok)}” 中 "[" 未闭合` });
      continue;
    }

    const stripped = stripBalancedInheritance(rawTok, issues);
    if (!stripped.ok) continue;
    const tok = stripped.tok;

    let durErr = false;
    for (const dm of tok.matchAll(/\[([^\]]*)\]/g)) {
      if (!isValidSimaiDuration(dm[1])) {
        issues.push({ severity: 'error', code: 'syntax', message: `无效时长格式 “[${snippet(dm[1])}]”` });
        durErr = true;
        break;
      }
    }
    if (durErr) continue;

    if (tok.startsWith('X')) {
      if (/^X(?:[ABDE][1-8]|C[12]?)\[[^\]]+\]$/.test(tok)) {
        recognizedAny = true;
      } else {
        issues.push({ severity: 'error', code: 'syntax', message: `噪域语法错误：“${snippet(rawTok)}”` });
      }
      continue;
    }

    const isTouch = /^(?:[ABDE][1-8]|C[12]?)(?:[fhmxb]|\[[^\]]+\])*$/.test(tok);
    // Shorthand adjacent ring taps without '/' ONLY support 2-key each (e.g. `12`, `11`); 3+ digits require '/'
    if (/^[1-8]{3,}$/.test(tok)) {
      issues.push({
        severity: 'error',
        code: 'syntax',
        message: `连写无“/”音符仅支持最多 2 个按键双押，3 个及以上请用“/”分隔：“${snippet(rawTok)}”`,
      });
      continue;
    }
    const isMultiTap = /^[1-8]{2}$/.test(tok);
    // Modifiers (b/x/h/f/$/!/?/@/m/d) are valid both before and after [duration] on holds & slides
    const isButtonNote =
      /^[1-8][bxhf$!?@md]*(?:\[[^\]]+\][bxhf$!?@md]*)?(?:(?:(?:pp|qq|[-^v<>pqszVw])[1-8]+[bxhf$!?@md]*(?:\[[^\]]+\][bxhf$!?@md]*)?)+(?:\*(?:(?:pp|qq|[-^v<>pqszVw])[1-8]+[bxhf$!?@md]*(?:\[[^\]]+\][bxhf$!?@md]*)?)+)*)?$/.test(
        tok
      );

    if (isTouch || isMultiTap || isButtonNote) {
      recognizedAny = true;
    } else {
      issues.push({ severity: 'error', code: 'syntax', message: `无法识别的语法：“${snippet(rawTok)}”` });
    }
  }

  return {
    recognized: recognizedAny && issues.length === initialErrCount,
    producedNonMarkerContent: true,
  };
}

// =========================================================================
// Slot Splitter & Top-Level Template / Output Analyzers
// =========================================================================

export function countTopLevelTemplateCommas(parts: GenericTemplatePart[]): number {
  const flat = parts
    .map((p) => (p.kind === 'text' ? p.value ?? '' : '1'))
    .join('')
    .replace(/[\r\n]+/g, '');
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let commas = 0;
  for (let i = 0; i < flat.length; i++) {
    const ch = flat[i];
    if (ch === '<' && (angle > 0 || !isSimaiSlideAngle(flat, i))) angle++;
    else if (ch === '>' && angle > 0) angle--;
    else if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (ch === ',' && angle === 0 && paren === 0 && bracket === 0 && brace === 0) {
      commas++;
    }
  }
  return commas;
}

function stripCommentsPreservingOffsets(source: string): string {
  const chars: string[] = [];
  let i = 0;
  const len = source.length;
  while (i < len) {
    if (i + 1 < len && source[i] === '|' && source[i + 1] === '*') {
      const end = source.indexOf('*|', i + 2);
      const stop = end === -1 ? len : end + 2;
      for (let k = i; k < stop; k++) {
        chars.push(source[k] === '\n' ? '\n' : ' ');
      }
      i = stop;
      continue;
    }
    if (i + 1 < len && source[i] === '|' && source[i + 1] === '|') {
      const nl = source.indexOf('\n', i + 2);
      const stop = nl === -1 ? len : nl;
      for (let k = i; k < stop; k++) {
        chars.push(' ');
      }
      i = stop;
      continue;
    }
    chars.push(source[i]);
    i++;
  }
  return chars.join('');
}

function splitTopLevelSlotsWithLocation(
  source: string
): Array<{ text: string; line: number; slot: number; charStart: number; charEnd: number }> {
  const slots: Array<{ text: string; line: number; slot: number; charStart: number; charEnd: number }> = [];
  const normalized = stripCommentsPreservingOffsets(
    source.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  );
  let angle = 0;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let start = 0;
  let curLine = 1;
  let slotStartLine = 1;
  let slotIndex = 1;

  const pushSlot = (rawStart: number, rawEnd: number, baseLine: number) => {
    const rawSlice = normalized.slice(rawStart, rawEnd);
    let leadIdx = 0;
    let adjustedLine = baseLine;
    while (
      leadIdx < rawSlice.length &&
      (rawSlice[leadIdx] === '\n' || rawSlice[leadIdx] === ' ' || rawSlice[leadIdx] === '\t')
    ) {
      if (rawSlice[leadIdx] === '\n') adjustedLine++;
      leadIdx++;
    }
    slots.push({
      text: rawSlice.slice(leadIdx),
      line: adjustedLine,
      slot: slotIndex++,
      charStart: rawStart + leadIdx,
      charEnd: rawEnd,
    });
  };

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '\n') {
      curLine++;
      angle = 0;
      paren = 0;
      bracket = 0;
      brace = 0;
      continue;
    }
    if (ch === '<' && (angle > 0 || !isSimaiSlideAngle(normalized, i))) angle++;
    else if (ch === '>' && angle > 0) angle--;
    else if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (ch === '[') bracket++;
    else if (ch === ']' && bracket > 0) bracket--;
    else if (ch === '{') brace++;
    else if (ch === '}' && brace > 0) brace--;
    else if (ch === ',' && angle === 0 && paren === 0 && bracket === 0 && brace === 0) {
      pushSlot(start, i, slotStartLine);
      start = i + 1;
      slotStartLine = curLine;
    }
  }
  pushSlot(start, normalized.length, slotStartLine);
  return slots;
}

function analyzeSerializedChart(
  serialized: string,
  preserveAllPerSlot: boolean
): AlphaAnalysisReport {
  const issues: AlphaIssue[] = [];
  const tokenConstraints = new Map<number, AlphaTokenConstraint>();
  const foundCommands: string[] = [];

  if (!serialized.trim()) {
    return {
      issues: [],
      hasErrors: false,
      hasWarnings: false,
      hasOverlapWarnings: false,
      hasRecognizableSlots: false,
      tokenConstraints,
      foundCommands,
    };
  }

  const slotEntries = splitTopLevelSlotsWithLocation(serialized);
  let recognizableSlotCount = 0;
  const MAX_OUTPUT_ISSUES = 300;
  const emitNestedFuncWarning = !preserveAllPerSlot;

  for (const entry of slotEntries) {
    const slot = entry.text;
    const seenScopes = new Set<string>();
    const reportedOverlaps = new Set<string>();
    const slotIssues: Array<AlphaIssue & { localLine: number }> = [];
    let slotValidCommands = 0;
    let outsideRecognized = false;
    let slotHadNonMarkerContent = false;
    let curLine = entry.line;
    let outsideLineBuf = '';
    let outsideStartIdx = -1;
    let lineHasNonWs = false;
    let onSingleLineOverlay = false;
    let i = 0;

    const resetStreamScope = () => {
      seenScopes.clear();
      reportedOverlaps.clear();
      slotHadNonMarkerContent = false;
    };

    const flushOutsideLine = (lineNum: number, nextRestInSlot = '') => {
      const rawBuf = outsideLineBuf;
      const bufStart = outsideStartIdx;
      outsideLineBuf = '';
      outsideStartIdx = -1;
      const trimmed = rawBuf.trim();
      if (!trimmed) return;
      const leadWs = rawBuf.length - rawBuf.trimStart().length;
      const absStart = entry.charStart + (bufStart >= 0 ? bufStart + leadWs : 0);
      const absEnd = absStart + trimmed.length;
      const nextTrim = nextRestInSlot.trimStart();
      const allowLead = slotHadNonMarkerContent;
      const allowTrail = nextTrim.length > 0 && nextTrim[0] !== '<' && nextTrim[0] !== '>';
      const lineIssues: AlphaIssue[] = [];
      const res = validateOutsideChartSlot(
        trimmed,
        lineIssues,
        tokenConstraints,
        slotHadNonMarkerContent,
        allowLead,
        allowTrail
      );
      if (res.recognized) outsideRecognized = true;
      if (res.producedNonMarkerContent) slotHadNonMarkerContent = true;
      for (const iss of lineIssues) {
        slotIssues.push({ ...iss, localLine: lineNum, charStart: absStart, charEnd: absEnd });
      }
    };

    while (i < slot.length) {
      const ch = slot[i];
      if (ch === '\n') {
        flushOutsideLine(curLine, slot.slice(i + 1));
        if (onSingleLineOverlay) {
          onSingleLineOverlay = false;
          resetStreamScope();
        }
        curLine++;
        lineHasNonWs = false;
        i++;
        continue;
      }

      // Multi-line note stream boundary `@*` or `*@`: separate streams NEVER overlap each other's effects
      if ((ch === '@' && slot[i + 1] === '*') || (ch === '*' && slot[i + 1] === '@')) {
        flushOutsideLine(curLine);
        resetStreamScope();
        lineHasNonWs = true;
        i += 2;
        continue;
      }

      // Single-line note stream entry `@` at line start (excluding section markers @NULL / @RRGGBB)
      if (
        ch === '@' &&
        !lineHasNonWs &&
        !/^(?:NULL\b|[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?(?![0-9a-fA-F]))/.test(slot.slice(i + 1))
      ) {
        flushOutsideLine(curLine);
        resetStreamScope();
        onSingleLineOverlay = true;
        lineHasNonWs = true;
        if (outsideStartIdx === -1) outsideStartIdx = i;
        outsideLineBuf += ch;
        i++;
        continue;
      }

      if (ch === '<' && !isSimaiSlideAngle(slot, i)) {
        lineHasNonWs = true;
        flushOutsideLine(curLine);
        const close = slot.indexOf('>', i + 1);
        const nextOpen = findNextAlphaOpen(slot, i + 1);
        const nextNl = slot.indexOf('\n', i + 1);
        if (slotHadNonMarkerContent && close !== -1 && (nextNl === -1 || close < nextNl)) {
          const tagAbsStart = entry.charStart + i;
          const tagAbsEnd = entry.charStart + close + 1;
          slotIssues.push({
            severity: 'error',
            code: 'syntax',
            message: `效果指令不能位于音符之后，请置于音符之前：“${snippet(slot.slice(i, close + 1))}”`,
            localLine: curLine,
            charStart: tagAbsStart,
            charEnd: tagAbsEnd,
          });
        }

        if (
          nextNl !== -1 &&
          (close === -1 || nextNl < close) &&
          (nextOpen === -1 || nextNl < nextOpen)
        ) {
          flushOutsideLine(curLine);
          slotHadNonMarkerContent = true;
          slotIssues.push({
            severity: 'error',
            code: 'syntax',
            message: `指令被打断：“${snippet(slot.slice(i, nextNl))}”`,
            localLine: curLine,
            charStart: entry.charStart + i,
            charEnd: entry.charStart + nextNl,
          });
          curLine++;
          i = nextNl + 1;
          continue;
        }

        if (close === -1 || (nextOpen !== -1 && nextOpen < close)) {
          flushOutsideLine(curLine);
          slotHadNonMarkerContent = true;
          slotIssues.push({
            severity: 'error',
            code: 'syntax',
            message: '存在未闭合的 "<"，请补充 ">"',
            localLine: curLine,
            charStart: entry.charStart + i,
            charEnd: entry.charStart + (nextOpen !== -1 ? nextOpen : slot.length),
          });
          if (nextOpen !== -1) {
            i = nextOpen;
            continue;
          }
          break;
        }

        flushOutsideLine(curLine);
        // Alpha effect tags (<CMD*...>) before {div} or (bpm) are completely valid and do NOT trigger marker_position warnings.

        const tagInner = slot.slice(i + 1, close);
        const tagIssues: AlphaIssue[] = [];
        const scopes = validateAlphaTag(
          tagInner,
          tagIssues,
          tokenConstraints,
          foundCommands,
          emitNestedFuncWarning
        );
        const tagHadErr = tagIssues.some((x) => x.severity === 'error');
        for (const iss of tagIssues) {
          slotIssues.push({
            ...iss,
            localLine: curLine,
            charStart: entry.charStart + i,
            charEnd: entry.charStart + close + 1,
          });
        }
        if (scopes.length > 0 && !tagHadErr) {
          slotValidCommands++;
        }
        for (const sc of scopes) {
          if (seenScopes.has(sc) && !reportedOverlaps.has(sc)) {
            reportedOverlaps.add(sc);
            slotIssues.push({
              severity: 'warning',
              code: 'overlap',
              message: `同槽位效果重叠：${sc}（仅最后一个效果会生效）`,
              localLine: curLine,
              charStart: entry.charStart + i,
              charEnd: entry.charStart + close + 1,
            });
          }
        }
        for (const sc of scopes) {
          seenScopes.add(sc);
        }
        i = close + 1;
      } else if (ch === '>' && !isSimaiSlideAngle(slot, i)) {
        flushOutsideLine(curLine);
        slotIssues.push({
          severity: 'error',
          code: 'syntax',
          message: '检测到多余的 ">"',
          localLine: curLine,
          charStart: entry.charStart + i,
          charEnd: entry.charStart + i + 1,
        });
        i++;
      } else {
        if (ch !== ' ' && ch !== '\t' && ch !== '\r') lineHasNonWs = true;
        if (outsideStartIdx === -1) outsideStartIdx = i;
        outsideLineBuf += ch;
        i++;
      }
    }

    flushOutsideLine(curLine);

    if (slotValidCommands > 0 || outsideRecognized) {
      recognizableSlotCount++;
    }

    for (const iss of slotIssues) {
      if (preserveAllPerSlot && issues.length >= MAX_OUTPUT_ISSUES) break;
      const { localLine, ...rest } = iss;
      issues.push(
        preserveAllPerSlot ? { ...rest, line: localLine, slot: entry.slot } : rest
      );
    }
  }

  const hasRecognizableSlots = recognizableSlotCount > 0;
  const filteredIssues = hasRecognizableSlots
    ? issues
    : issues.filter((iss) => iss.code !== 'overlap');

  let finalIssues: AlphaIssue[];
  if (preserveAllPerSlot) {
    finalIssues = filteredIssues;
  } else {
    finalIssues = [];
    const seenMsg = new Set<string>();
    for (const iss of filteredIssues) {
      const key = `${iss.severity}:${iss.code}:${iss.message}`;
      if (!seenMsg.has(key)) {
        seenMsg.add(key);
        finalIssues.push(iss);
      }
    }
  }

  return {
    issues: finalIssues,
    hasErrors: finalIssues.some((i) => i.severity === 'error'),
    hasWarnings: finalIssues.some((i) => i.severity === 'warning'),
    hasOverlapWarnings: finalIssues.some((i) => i.code === 'overlap'),
    hasRecognizableSlots,
    tokenConstraints,
    foundCommands: Array.from(new Set(foundCommands)),
  };
}

/**
 * Inspect top-level `{...}` (subdivision) and `(...)` (BPM) markers in an Alpha template:
 * - Each marker kind (`{}` and `()`) is evaluated independently.
 * - Hoist rule triggers ONLY when:
 *   1. Exactly ONE marker of that kind exists across the entire template;
 *   2. That marker is at the leading prefix of Item 1 (start of template, before any non-marker content or comma);
 *   3. Its inner content has NO variable tokens and is a complete positive integer (`/^[1-9]\d*$/`).
 * - If a marker has variable tokens, or 2+ markers of the same kind exist, or it sits in Item 2+,
 *   the hoist rule for that marker kind is skipped without affecting the other marker kind.
 * - Also collects non-slot-start placement warnings (complementing `analyzeAlphaTemplate`).
 */
export function analyzeAlphaTemplateMarkers(
  parts: GenericTemplatePart[]
): AlphaTemplateMarkerPlan {
  interface FoundMarker {
    kind: 'brace' | 'paren';
    slotIndex: number;
    atSlotStart: boolean;
    hasToken: boolean;
    innerText: string;
    singlePartSpan: TemplateCharSpan | null;
  }

  const braceMarkers: FoundMarker[] = [];
  const parenMarkers: FoundMarker[] = [];

  let angleDepth = 0;
  let bracketDepth = 0;
  let slotIndex = 0;
  let seenSlotContent = false;

  // Open marker state (handles markers spanning across variable tokens like `({x})` or `(x)`)
  let openMarker: {
    kind: 'brace' | 'paren';
    slotIndex: number;
    atSlotStart: boolean;
    hasToken: boolean;
    innerText: string;
    startPartIndex: number;
    startOffset: number;
  } | null = null;

  for (let pIdx = 0; pIdx < parts.length; pIdx++) {
    const part = parts[pIdx];
    if (part.kind === 'token') {
      if (openMarker) {
        openMarker.hasToken = true;
      } else if (angleDepth === 0 && bracketDepth === 0) {
        seenSlotContent = true;
      }
      continue;
    }

    const txt = part.value ?? '';
    for (let i = 0; i < txt.length; i++) {
      const ch = txt[i];

      if (openMarker) {
        const closeCh = openMarker.kind === 'brace' ? '}' : ')';
        if (ch === closeCh) {
          const singlePartSpan: TemplateCharSpan | null =
            !openMarker.hasToken && openMarker.startPartIndex === pIdx
              ? { partIndex: pIdx, start: openMarker.startOffset, end: i + 1 }
              : null;
          const record: FoundMarker = {
            kind: openMarker.kind,
            slotIndex: openMarker.slotIndex,
            atSlotStart: openMarker.atSlotStart,
            hasToken: openMarker.hasToken,
            innerText: openMarker.innerText,
            singlePartSpan,
          };
          if (record.kind === 'brace') braceMarkers.push(record);
          else parenMarkers.push(record);
          openMarker = null;
        } else {
          openMarker.innerText += ch;
        }
        continue;
      }

      if (ch === '<' && (angleDepth > 0 || !isSimaiSlideAngle(txt, i))) {
        angleDepth++;
        continue;
      }
      if (ch === '>' && angleDepth > 0) {
        angleDepth--;
        continue;
      }
      if (angleDepth > 0) continue;

      if (ch === '[') {
        if (bracketDepth === 0) seenSlotContent = true;
        bracketDepth++;
        continue;
      }
      if (ch === ']' && bracketDepth > 0) {
        bracketDepth--;
        continue;
      }
      if (bracketDepth > 0) continue;

      if (ch === ',') {
        slotIndex++;
        seenSlotContent = false;
        continue;
      }

      if (ch === '{') {
        openMarker = {
          kind: 'brace',
          slotIndex,
          atSlotStart: !seenSlotContent,
          hasToken: false,
          innerText: '',
          startPartIndex: pIdx,
          startOffset: i,
        };
        continue;
      }

      if (ch === '(') {
        openMarker = {
          kind: 'paren',
          slotIndex,
          atSlotStart: !seenSlotContent,
          hasToken: false,
          innerText: '',
          startPartIndex: pIdx,
          startOffset: i,
        };
        continue;
      }

      if (!/\s/.test(ch)) {
        seenSlotContent = true;
      }
    }
  }

  let hoistedBpm: number | null = null;
  let bpmStrip: TemplateCharSpan | null = null;
  if (parenMarkers.length === 1) {
    const m = parenMarkers[0];
    const trimmed = m.innerText.trim();
    if (
      m.slotIndex === 0 &&
      m.atSlotStart &&
      !m.hasToken &&
      /^[1-9]\d*$/.test(trimmed) &&
      m.singlePartSpan
    ) {
      hoistedBpm = Number(trimmed);
      bpmStrip = m.singlePartSpan;
    }
  }

  let hoistedDiv: number | null = null;
  let divStrip: TemplateCharSpan | null = null;
  if (braceMarkers.length === 1) {
    const m = braceMarkers[0];
    const trimmed = m.innerText.trim();
    if (
      m.slotIndex === 0 &&
      m.atSlotStart &&
      !m.hasToken &&
      /^[1-9]\d*$/.test(trimmed) &&
      m.singlePartSpan
    ) {
      hoistedDiv = Number(trimmed);
      divStrip = m.singlePartSpan;
    }
  }

  const positionWarnings: AlphaIssue[] = [];
  for (const m of [...parenMarkers, ...braceMarkers]) {
    if (!m.atSlotStart) {
      const label = m.kind === 'brace' ? '分音记号' : 'BPM 记号';
      const disp = m.kind === 'brace' ? `{${m.hasToken ? '变量' : m.innerText}}` : `(${m.hasToken ? '变量' : m.innerText})`;
      positionWarnings.push({
        severity: 'warning',
        code: 'marker_position',
        message: `${label} “${snippet(disp)}” 未处于该项开头，制谱器可能会忽略其前面的音符`,
      });
    }
  }

  return {
    hoistedBpm,
    bpmStrip,
    hoistedDiv,
    divStrip,
    positionWarnings,
  };
}

export function analyzeAlphaTemplate(parts: GenericTemplatePart[]): AlphaAnalysisReport {
  const serialized = parts
    .map((part, idx) => {
      if (part.kind === 'text') return part.value ?? '';
      return `${PLACEHOLDER_PREFIX}${idx}:${part.tokenCategory ?? 'x'}${PLACEHOLDER_SUFFIX}`;
    })
    .join('');
  return analyzeSerializedChart(serialized, false);
}

export function analyzeAlphaOutput(outputText: string): AlphaAnalysisReport {
  return analyzeSerializedChart(outputText, true);
}

// =========================================================================
// MajdataViewAlpha Editor Syntax Colorizer (exact match to SimaiColorizer.cs)
// =========================================================================

export type AlphaSyntaxColorKind =
  | 'plain'
  | 'bpm'
  | 'beat'
  | 'dur'
  | 'comma'
  | 'cmd'
  | 'borrow'
  | 'marker'
  | 'comment';

export interface AlphaColorRun {
  start: number;
  end: number;
  kind: AlphaSyntaxColorKind;
}

/**
 * Compute per-character MajdataViewAlpha syntax color kinds matching
 * `MajdataEdit/Editor/SimaiColorizer.cs` (Dark theme palette & exact overlay precedence).
 */
export function computeAlphaCharColors(text: string): AlphaSyntaxColorKind[] {
  const len = text.length;
  const colors = new Array<AlphaSyntaxColorKind>(len).fill('plain');
  if (len === 0) return colors;

  // Pass 1: Per-line state machine: (...) BPM, {...} Beat, [...] Duration, ',' Dim
  let state: 0 | 1 | 2 | 3 = 0;
  for (let i = 0; i < len; i++) {
    const ch = text[i];
    if (ch === '\n' || ch === '\r') {
      state = 0;
      continue;
    }
    if (ch === '(') {
      state = 1;
      colors[i] = 'bpm';
    } else if (ch === ')') {
      colors[i] = state === 1 ? 'bpm' : state === 2 ? 'beat' : state === 3 ? 'dur' : 'plain';
      state = 0;
    } else if (ch === '{') {
      state = 2;
      colors[i] = 'beat';
    } else if (ch === '}') {
      colors[i] = state === 2 ? 'beat' : state === 1 ? 'bpm' : state === 3 ? 'dur' : 'plain';
      state = 0;
    } else if (ch === '[') {
      state = 3;
      colors[i] = 'dur';
    } else if (ch === ']') {
      colors[i] = state === 3 ? 'dur' : state === 1 ? 'bpm' : state === 2 ? 'beat' : 'plain';
      state = 0;
    } else if (state === 0 && ch === ',') {
      colors[i] = 'comma';
    } else if (state === 1) {
      colors[i] = 'bpm';
    } else if (state === 2) {
      colors[i] = 'beat';
    } else if (state === 3) {
      colors[i] = 'dur';
    }
  }

  // Pass 2: Document-wide spans matching SimaiColorizer.cs RefreshDocumentSpans()
  const alphaSpans: Array<[number, number]> = [];
  const borrowSpans: Array<[number, number]> = [];
  const markerSpans: Array<[number, number]> = [];
  const commentSpans: Array<[number, number]> = [];

  for (let i = 0; i < len; ) {
    // Block comment |* ... *|
    if (i + 1 < len && text[i] === '|' && text[i + 1] === '*') {
      const endIdx = text.indexOf('*|', i + 2);
      const end = endIdx < 0 ? len : endIdx + 2;
      commentSpans.push([i, end]);
      i = end;
      continue;
    }
    // Line comment || ...
    if (i + 1 < len && text[i] === '|' && text[i + 1] === '|') {
      const nl = text.indexOf('\n', i + 2);
      const end = nl < 0 ? len : nl;
      commentSpans.push([i, end]);
      i = end;
      continue;
    }
    // Known Alpha effect command <CMD*...> (must close on same line, exact uppercase known cmd)
    if (text[i] === '<') {
      const close = findKnownAlphaTagEnd(text, i);
      if (close !== -1) {
        alphaSpans.push([i, close + 1]);
        i = close + 1;
        continue;
      }
    }
    // Skin / trajectory / touch-distance inheritance ~[...] (supports nested brackets)
    if (text[i] === '~' && i + 1 < len && text[i + 1] === '[') {
      let depth = 0;
      let close = -1;
      for (let k = i + 1; k < len; k++) {
        if (text[k] === '\n') break;
        if (text[k] === '[') depth++;
        else if (text[k] === ']') {
          depth--;
          if (depth === 0) {
            close = k;
            break;
          }
        }
      }
      if (close !== -1) {
        borrowSpans.push([i, close + 1]);
        i = close + 1;
        continue;
      }
    }
    // Overlay directive markers `@* ... *@` and single-line line-start `@`
    if (i + 1 < len && text[i] === '@' && text[i + 1] === '*') {
      markerSpans.push([i, i + 2]);
      i += 2;
      continue;
    }
    if (text[i] === '@') {
      let ls = i - 1;
      while (ls >= 0 && (text[ls] === ' ' || text[ls] === '\t')) ls--;
      if (ls < 0 || text[ls] === '\n' || text[ls] === '\r') {
        let markerEnd = i + 1;
        // Match MajdataAlpha Edit: single-line `@` followed immediately by `{div}` colors both `@` and `{div}` as marker
        let k = markerEnd;
        while (k < len && (text[k] === ' ' || text[k] === '\t')) k++;
        if (k < len && text[k] === '{') {
          const closeBrace = text.indexOf('}', k + 1);
          const nlIdx = text.indexOf('\n', k + 1);
          if (closeBrace !== -1 && (nlIdx === -1 || closeBrace < nlIdx)) {
            markerEnd = closeBrace + 1;
          }
        }
        markerSpans.push([i, markerEnd]);
        i = markerEnd;
        continue;
      }
    }
    if (i + 1 < len && text[i] === '*' && text[i + 1] === '@') {
      markerSpans.push([i, i + 2]);
      i += 2;
      continue;
    }
    i++;
  }

  const fillSpans = (spans: Array<[number, number]>, kind: AlphaSyntaxColorKind) => {
    for (const [s, e] of spans) {
      for (let k = s; k < e; k++) {
        colors[k] = kind;
      }
    }
  };

  // Exact SimaiColorizer.cs overlay priority order
  fillSpans(alphaSpans, 'cmd');
  fillSpans(borrowSpans, 'borrow');
  fillSpans(markerSpans, 'marker');
  fillSpans(commentSpans, 'comment');

  return colors;
}

/**
 * Compress MajdataViewAlpha syntax colors into contiguous runs for fast React rendering.
 */
export function tokenizeAlphaChart(text: string): AlphaColorRun[] {
  const colors = computeAlphaCharColors(text);
  const runs: AlphaColorRun[] = [];
  let start = 0;
  while (start < colors.length) {
    const kind = colors[start];
    let end = start + 1;
    while (end < colors.length && colors[end] === kind) end++;
    runs.push({ start, end, kind });
    start = end;
  }
  return runs;
}

/**
 * Authoritative set of MajdataViewAlpha note-category (`音符`) command names.
 * Only these commands are scoped to a note stream and need copying when splitting/duplicating
 * note streams; global `显示` / `滤镜` / `媒体` commands take effect globally regardless of stream.
 */
export const NOTE_CATEGORY_ALPHA_COMMANDS: ReadonlySet<string> = new Set(
  ALPHA_COMMANDS.filter((c) => c.category === '音符').map((c) => c.name)
);

/**
 * Return true iff `rawTag` is a MajdataViewAlpha `<CMD*...>` tag whose command belongs to
 * the per-stream `音符` category (SV, HS, SPAWN, SPAWNMODE, BOUNCE, DESTROY, FAKE, COLOR,
 * COLORV, SIZE, SIZEV, ALPHA, ALPHAV, ANGLE, ANGLEV).
 */
export function isNoteCategoryAlphaTag(rawTag: string): boolean {
  const m = rawTag.trim().match(/^<([A-Za-z_][A-Za-z0-9_]*)\*/);
  if (!m) return false;
  return NOTE_CATEGORY_ALPHA_COMMANDS.has(m[1]);
}

const AMBIGUOUS_SINGLE_LINE_STREAM_PREFIX_RE =
  /^(?:\*|NULL(?![A-Za-z0-9_])|[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?(?![0-9A-Za-z_]))/i;

/**
 * Format an Alpha overlay note stream block:
 * - Emits compact single-line `@<body>` when the body occupies a single line, does not start
 *   with ambiguous section/stream syntax (`*`, `NULL`, 6/8-digit hex), and `1 + body.length`
 *   does not exceed `maxCharsPerLine` (when > 0).
 * - Otherwise emits safe multi-line `@*\n<body>\n*@` so wrapped lines never leak out of the stream.
 */
export function formatNoteStreamBlock(bodyText: string, maxCharsPerLine = 0): string {
  const normalized = bodyText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmedOuter = normalized.replace(/^\n+|\n+$/g, '');
  if (!trimmedOuter) return '@*\n*@';
  const isSingleLine = !trimmedOuter.includes('\n');
  if (isSingleLine) {
    const line = trimmedOuter.trimStart();
    const limit = Number.isFinite(maxCharsPerLine) && maxCharsPerLine > 0 ? Math.floor(maxCharsPerLine) : 0;
    const fitsLimit = limit === 0 || 1 + line.length <= limit;
    if (line.length > 0 && fitsLimit && !AMBIGUOUS_SINGLE_LINE_STREAM_PREFIX_RE.test(line)) {
      return `@${line}`;
    }
  }
  return `@*\n${trimmedOuter}\n*@`;
}

/**
 * Collapse any `@*\n<single-line>\n*@` blocks in a chart into `@<single-line>` when eligible
 * under `maxCharsPerLine` (0 = unlimited), and expand any `@<line>` that exceeds `maxCharsPerLine`.
 */
export function normalizeNoteStreamBlocksInText(chartText: string, maxCharsPerLine = 0): string {
  const lines = chartText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];
  let inBlockComment = false;
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (inBlockComment) {
      out.push(raw);
      if (raw.includes('*|')) inBlockComment = false;
      i++;
      continue;
    }
    if (trimmed.startsWith('|*')) {
      out.push(raw);
      if (!raw.includes('*|', raw.indexOf('|*') + 2)) inBlockComment = true;
      i++;
      continue;
    }
    if (trimmed === '@*') {
      let j = i + 1;
      const bodyLines: string[] = [];
      let closed = false;
      while (j < lines.length) {
        if (lines[j].trim() === '*@') {
          closed = true;
          break;
        }
        bodyLines.push(lines[j]);
        j++;
      }
      if (closed) {
        out.push(formatNoteStreamBlock(bodyLines.join('\n'), maxCharsPerLine));
        i = j + 1;
        continue;
      }
    }
    out.push(raw);
    i++;
  }
  return out.join('\n');
}
