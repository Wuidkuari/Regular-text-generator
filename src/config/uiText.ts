/**
 * 集中管理界面中的所有可见文案（纯展示层）。
 *
 * 修改说明：
 * - 修改本文件中的字符串只会改变界面显示文字，不会影响任何计算或生成逻辑。
 * - 如需增删变量关键词（x / y）、缓动预设或数学函数，请分别前往：
 *   1. src/core/generator.ts（变量定义与采样生成）
 *   2. src/easings/easings.ts（缓动函数与编号预设）
 *   3. src/core/mathExpr.ts（y = f(x) 支持的数学函数与运算符）
 */

export const UI_TEXT = {
  appTitle: '正则文本生成器',

  config: {
    eyebrow: 'INPUT',
    title: '参数配置',
    importBtn: '导入',
    exportBtn: '导出',
    soundOnTitle: '关闭交互音效',
    soundOffTitle: '开启交互音效',
    exportSuccessToast: '已将当前配置导出至剪贴板',
    importTitle: '导入参数代码',
    importPlaceholder: '粘贴导出的参数代码',
    importConfirm: '确认导入',
    importCancel: '取消',
    templateLabel: '文本模板',
    templatePlaceholder: '请输入文本',
    clearTemplateTitle: '清空模板',
    alphaModeBtn: 'Alpha 语法',
    activeChannelLabel: '曲线应用对象',
    channelX: '变量 x',
    channelY: '变量 y',
    yModeCurve: '独立曲线',
    yModeFormula: '函数 f(x)',
    formulaLabel: '函数表达式',
    formulaPlaceholder: '1 - x、sin(x * pi)、x^2',
    formulaExpand: '展开',
    formulaCollapse: '收起',
    easingLabel: '缓动图形',
    powerLabel: '幂次',
    leftValueLabel: '起点值',
    rightValueLabel: '终点值',
    precisionLabel: '小数位数',
    sampleCountLabel: '采样数',
    wrapLabel: '换行',
    wrapModeItems: '按项',
    wrapModeChars: '按字数',
    wrapPrefix: '每',
    wrapItemsSuffix: '项换行',
    wrapCharsSuffix: '字符换行',
    wrapPreserveItems: '保留完整项',
    bezierToggleTitle: '自由编辑曲线',
    generateBtn: '生成文本',
    generateShortcut: 'Ctrl + Enter',
  },

  tokens: {
    x: { label: 'x', insertText: '插入x' },
    y: { label: 'y', insertText: '插入y' },
  },

  curve: {
    eyebrow: 'CURVE',
    title: '缓动曲线',
    freeEditSuffix: '(自由编辑模式)',
    sampleCountSuffix: '点',
    modeMath: '数学函数',
    modeBezier: '自由编辑',
    modeFormula: 'f(x)',
    tagCss: 'CSS',
    tagBezier: 'BEZIER',
    tagFormula: 'f(x)',
    customPiecewiseText: '自由贝塞尔曲线',
    mathFormulaFallback: '数学函数曲线',
    leftAxisName: 'Raw',
    rightAxisName: 'Mapped',
    btnAlign: '对齐',
    btnBreak: '断开',
    btnDeleteNode: '删点',
    btnReset: '重置',
    playTitle: '播放',
    pauseTitle: '暂停',
    copyCssTitle: '复制 CSS',
  },

  output: {
    eyebrow: 'OUTPUT',
    title: '生成结果',
    copyBtn: '复制',
    copiedBtn: '已复制',
    downloadBtn: '下载',
    savedBtn: '已保存',
    statusOkTitle: '生成完成',
    statusErrTitle: '无法生成',
    charUnit: '字符',
    emptyText: '暂无结果',
    expandTitle: '全屏展开',
    collapseTitle: '退出全屏',
  },

  history: {
    eyebrow: 'HISTORY',
    title: '历史生成',
    clearBtn: '清空',
    emptyText: '暂无记录',
  },
} as const;
