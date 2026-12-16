# 正则文本生成器 · Regular Text Generator

_本项目由 Gemini 4 Neon 模型生成，可用于 maimai 自制社区制谱器 MajdataAlpha（项目地址：https://github.com/Jian04/MajdataViewAlpha）协助制谱。_

基于缓动曲线、数学函数表达式与 MajdataViewAlpha 谱面物理模拟的通用模板文本生成与辅助制谱工具，同时支持 **在线网页版 / 单文件离线网页** 与 **Windows 独立桌面程序（EXE）** 运行。

## 核心特性

- **通用关键词模板编辑器**
  - 支持自由输入任意重复文本模板，通过快捷按钮插入变量占位符。
  - **动态多变量管理**：支持自由增删多个数值变量 `x`与多个颜色变量 `RGB`，支持跨变量引用。
- **独立曲线、数学函数表达式与 `RAND()` 随机数**
  - 每个数值变量均支持 **独立曲线** 与 **函数** 双模式，内置语法高亮表达式编辑器（支持 `+ - * / % ^`、隐式乘法、括号、`t / pi / tau / e`、其他变量与 24+ 常用数学函数），支持 `Ctrl+Z` / `Ctrl+Y` 撤销重做。
  - 内置 **`RAND()`** 随机数函数（参数顺序 `freq, mode, id, domain=[], range=[]`，支持空逗号省略默认值、`domain=[a,b]` 生效定义域、`range=[lo,hi]` 输出范围与同编号一致种子），括号内支持 `Tab` 补全关键字与光标实时参数提示，生成与配置导出自动记录种子以复现结果。
  - **RGB 双模式**：支持 **分通道编辑**（R/G/B 各自独立曲线或公式，支持 `t`、跨通道引用与 16 进制开关）与 **渐变过渡**（多色彩空间插值 + `Progress` 曲线/公式调节，支持一键转为分通道编辑）。
- **36 种编号缓动预设 & 自由贝塞尔曲线编辑**
  - 涵盖 `Linear`、`SmoothStep`、`SmootherStep`、`PowerIn/Out/InOut`、`Quad ~ Quint`、`Sine`、`Expo`、`Circ`、`Back`、`Elastic`、`Bounce`。
  - 开启 **自由编辑曲线** 后，起止锚点默认具备可拖拽单侧调节杆，支持曲线上点击无损加点、自由拖拽锚点与手柄（按住 `Alt` 断开对称，双击删点）。
  - 曲线预览支持线性时间 `t` 匀速播放，Alpha 模式下可按指定 `BPM` 与 `分音` 匹配实际谱面行进速度。
- **MajdataViewAlpha 语法模式**
  - 内置全量 54 条 MajdataViewAlpha 效果指令（按音符 / 显示 / 滤镜 / 媒体四类分组），提供与 MajdataAlpha 一致的语法染色（支持超大文本视口窗口化着色）、实时语法校验、参数范围钳制、同槽位重叠告警、`Tab` 补全与光标跟随提示。
  - 完整兼容 Simai 谱面语法（含 `<` / `>` 弧形 Slide、`##` 变时值、Touch/Hold/Break/Mine/地雷 Touch、`[时值]` 前后修饰符、注释与 `@` / `@*...*@` 音符流标记）与行首 `(BPM)` / `{分音}` 提升规则。
  - 编辑区与结果栏支持 **行号显示**（软换行像素对齐）与 **点击报错/警告跳转定位**，自动聚焦、滚动并高亮选中出错位置。
- **写谱妙妙工具（Alpha 模式专属）**
  - **音符位置调控**：通过独立曲线或函数直接编排音符径向运动轨迹，自动逆积分求解并生成精确 `<SV*...>` 序列；支持 `BPM / 分音 / SPAWN / DESTROY / 持续时间`、多选合并音符类型、纵轴翻转、区域高亮与函数模式“终点对齐至 DESTROY”自动常偏移 `+C`/`-C`。
  - **一键转换成 aq 变速**：将任意 Simai 谱面段落一键转换为类 Astral Quantization 瞬移静止变速；支持源谱面语法检查与染色、自动提取 BPM/分音、最大分音与音符间距调节、“保持音符间距比例”模式、按音符换行与按字数换行组合，以及末尾恢复 `SV*1`；**更多设置** 中支持最近待击打音符与判定线距离（不改变 / 0 / 自定义）、在长条尾判与星星启动拍应用变速、Hold 按每小节 N 拍突进，以及 **Slide 按每小节 N 拍突进**（支持“不使用SV函数”定值脉冲与“星星不停留在终点”修正）。
  - **一键整理谱面**：提供 **一键清空谱面**（保留 BPM / 分音 / 注释 / 音符流与段落标记）、**清空谱面特效**（支持按分类勾选任意指令及按音符对象部分剥离）、**仅保留特效** 与 **整理谱面**（移动分音符号至段首 + 不破坏原换行的逐行按槽位/按字数换行，单行 `@` 流拆行自动升级为 `@*...*@`）。
- **音符流预览（单轨 + 全轨道）**
  - **单轨音符流预览**：在生成结果中点击任意音符槽位即可实时预览该音符在完整谱面时长内的运动与效果变化（`SV / HS / SPAWN / DESTROY / SPAWNMODE / BOUNCE / SIZE / ALPHA / ANGLE / COLOR` 与正六边形 Hold），默认聚焦 `APPEAR` ~ `DESTROY` 区间，支持 `Ctrl+滚轮` 纵向缩放与滚动，并与左侧结果槽位高亮联动。
  - **全轨道音符流预览（AQ 模式）**：8 轨紧凑全谱符号化预览（含 D 轨自动插入 `1d, 1 ... 8d, 8`），基于共享 SV 积分与 `[-5.4, +5.4]` 可见区裁剪引擎，整曲数千音符依旧流畅预览。
- **灵活换行、自动刷新控制、历史记录与 V3 配置分享**
  - 支持按项 / 按字数（可选保留完整项）换行；结果区支持二次自由编辑与独立 **自动刷新结果** 开关，并可右下角全屏展开。
  - **历史生成** 支持多模式快照记录、同配置原地刷新种子提示与居中展开分栏详览。
  - 支持全模式差量压缩导出/导入代码（`RTG2:` V3 格式，兼容旧版 `RTG1:`）。

## 项目结构

```text
正则文本生成器/
├─ src/
│  ├─ config/uiText.ts                  # 集中管理的 UI 显示文案
│  ├─ easings/easings.ts                # 36 种缓动预设与分段三次贝塞尔求解/细分
│  ├─ core/
│  │  ├─ generator.ts                   # 模板 AST、多变量采样、换行与文本生成
│  │  ├─ mathExpr.ts                    # 安全数学表达式求值器与 RAND() 随机数引擎
│  │  ├─ colorGradient.ts               # 多算法 RGB 渐变插值与色值校验
│  │  ├─ alphaSyntax.ts                 # MajdataViewAlpha 全量指令校验、染色与补全引擎
│  │  ├─ noteMonitorSim.ts              # 音符物理轨迹模拟与 AQ 全轨道可见区引擎
│  │  ├─ quickGen.ts                    # 音符位置调控（SV 逆积分误差扩散求解）
│  │  ├─ aqConverter.ts                 # 一键转换成 aq 变速核心转换器
│  │  ├─ chartOrganizer.ts              # 一键整理谱面核心引擎（清空/滤特效/排版）
│  │  └─ configCodec.ts                 # 全模式 V3 差量配置导入/导出编解码
│  ├─ components/
│  │  ├─ ConfigPanel.tsx                # 左侧参数配置面板（模板 / 写谱妙妙工具入口）
│  │  ├─ TemplateEditor.tsx             # 关键词与 Alpha 语法染色模板编辑器
│  │  ├─ FormulaEditor.tsx              # 函数表达式编辑器（含 RAND Tab 补全与撤销栈）
│  │  ├─ QuickConfigSection.tsx         # 写谱妙妙工具：音符位置调控面板
│  │  ├─ AqConfigSection.tsx            # 写谱妙妙工具：一键转换成 aq 变速面板
│  │  ├─ ChartOrganizeSection.tsx       # 写谱妙妙工具：一键整理谱面面板
│  │  ├─ CurveCard.tsx                  # 高帧率缓动曲线预览与自由贝塞尔编辑器
│  │  ├─ OutputCard.tsx                 # 可编辑生成结果卡片、行号、诊断跳转与全屏弹层
│  │  ├─ NoteTrackCard.tsx              # 单轨音符流实时可视化预览
│  │  ├─ AqStreamLaneCard.tsx           # AQ 8 轨全轨道音符流实时预览
│  │  ├─ HistoryCard.tsx                # 历史生成记录与展开分栏详览
│  │  ├─ NumericInput.tsx               # 容错数值输入组件
│  │  ├─ ExpandableDiagPill.tsx         # 可展开错误/警告/通过状态条（支持点击跳转）
│  │  └─ useAlphaTextareaAssist.tsx     # 通用 Alpha 补全提示与 Ctrl+Z 撤销 Hook
│  ├─ utils/
│  │  ├─ codeEditorHelpers.tsx          # 编辑器行号渲染、视口着色与点击报错跳转辅助
│  │  ├─ platform.ts                    # 网页端 / 桌面端剪贴板与文件保存桥接
│  │  └─ sound.ts                       # Web Audio 交互音效引擎
│  ├─ styles/theme.css                  # 暗黑霓虹视觉样式
│  ├─ App.tsx
│  └─ main.tsx
├─ desktop/
│  ├─ app.py                            # PyWebView (Edge WebView2) 本地桌面窗口入口
│  ├─ build_exe.py                      # 一键打包单文件网页版与独立 Windows EXE 脚本
│  └─ app.ico                           # 应用图标
├─ .github/workflows/
│  └─ deploy.yml                        # GitHub Pages 自动构建部署工作流
├─ index.html
├─ package.json
└─ vite.config.ts
```

## 开发与打包

### 环境要求
- 前端开发 / 网页打包：Node.js 18+
- 本地桌面运行 / EXE 打包：Python 3.10+（需安装 `pywebview`、`pyinstaller`、`pillow`）与 Windows Edge WebView2

### 常用命令

```bash
# 安装前端依赖
npm install

# 网页开发模式（热重载）
npm run dev

# 构建单文件离线网页版（输出至 dist/index.html）
npm run build

# 启动本地桌面窗口（需先执行 npm run build）
npm run desktop

# 一键打包成品网页版与独立 Windows EXE（输出至 release/）
npm run build:exe
```
