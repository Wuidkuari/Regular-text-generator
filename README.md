# 正则文本生成器 · Regular Text Generator

_本项目由 Gemini 4 Neon 模型生成，可用于 maimai 自制社区制谱器 MajdataAlpha（项目地址：https://github.com/Jian04/MajdataViewAlpha）协助制谱。_

基于缓动曲线、数学函数表达式与 MajdataViewAlpha 谱面物理模拟的通用模板文本生成与辅助制谱工具，同时支持 **在线网页版 / 单文件离线网页** 与 **Windows 独立桌面程序（EXE）** 运行。

## 核心特性

- **通用关键词模板编辑器**
  - 支持自由输入任意重复文本模板，通过快捷按钮插入变量占位符。
  - **动态多变量管理**：支持自由增删多个数值变量 `x` 与多个颜色变量 `RGB`，支持跨变量引用与右键重命名。
- **独立曲线、数学函数表达式与 `RAND()` 随机数**
  - 每个数值变量均支持 **独立曲线** 与 **函数** 双模式，内置语法高亮表达式编辑器（支持 `+ - * / % ^`、隐式乘法、括号、`t / pi / tau / e`、其他变量与 24+ 常用数学函数），支持 `Ctrl+Z` / `Ctrl+Y` 撤销重做。
  - 内置 **`RAND()`** 随机数函数（参数顺序 `freq, mode, id, domain=[], range=[]`，支持空逗号省略默认值、`domain=[a,b]` 生效定义域、`range=[lo,hi]` 输出范围与同编号一致种子），括号内支持 `Tab` 补全关键字与光标实时参数提示，生成与配置导出自动记录种子以复现结果。
  - **RGB 双模式**：支持 **分通道编辑**（R/G/B 各自独立曲线或公式，支持 `t`、跨通道引用与 16 进制开关）与 **渐变过渡**（多色彩空间插值 + `Progress` 曲线/公式调节，支持一键转为分通道编辑）。
- **36 种编号缓动预设 & PR 风格自由贝塞尔曲线编辑**
  - 涵盖 `Linear`、`SmoothStep`、`SmootherStep`、`PowerIn/Out/InOut`、`Quad ~ Quint`、`Sine`、`Expo`、`Circ`、`Back`、`Elastic`、`Bounce`。
  - 开启 **自由编辑曲线** 后，起止锚点默认具备可拖拽单侧调节杆，支持曲线上点击无损加点、自由拖拽锚点与手柄（按住 `Alt` 断开对称，双击删点或将节点拖出左右边界松手删除）。
  - 支持 **空白区拉框多选、批量拖动、`Ctrl+C` / `Ctrl+V` 跨曲线复制粘贴**（复制首尾端点自动中心对称补全双侧手柄）、**焦点隔离 `Ctrl+Z` / `Ctrl+Y` 撤销重做**，以及 **节点右键菜单**（单节点精确参数编辑器支持修改 `t` / `y` / 映射值与左右控制杆 `dx/dy`、连续贝塞尔 / 断开贝塞尔 / 线性角点 / 复制 / 粘贴 / 删除）。
  - 自由编辑模式下支持 **真分辨率全屏曲线编辑器**（1:1 像素重绘不拉伸文字与节点、支持自定义横/纵网格分格数与音符位置调控专属 **分音网格**、支持横纵独立 `0~1` 格偏移拖动条，并精准联动 **网格吸附** 开关）。
  - 曲线预览支持线性时间 `t` 匀速播放，Alpha 模式下可按指定 `BPM` 与 `分音` 匹配实际谱面行进速度。
- **MajdataViewAlpha 语法模式**
  - 内置全量 54 条 MajdataViewAlpha 效果指令（按音符 / 显示 / 滤镜 / 媒体四类分组），提供与 MajdataAlpha 一致的语法染色（支持超大文本视口窗口化着色）、实时语法校验、参数范围钳制、同槽位重叠告警、`Tab` 补全与光标跟随提示。
  - 完整兼容 Simai 谱面语法（含 `<` / `>` 弧形 Slide、`##` 变时值、Touch/Hold/Break/Mine/地雷 Touch/绝赞 Touch 如 `B3b`、`[时值]` 前后修饰符、嵌套括号皮肤继承如 `1$~[5d-1d[2:1]]`、跨行 `/` 同押、注释与 `@` / `@*...*@` 音符流标记，不同音符流间不误报同槽位重叠告警）与行首 `(BPM)` / `{分音}` 提升规则。
  - 编辑区与结果栏支持 **自适应紧凑行号列**（软换行像素对齐）、**点击报错/警告跳转定位**，以及手动二次编辑结果后的 **实时分音与约束校验**。
- **写谱妙妙工具（Alpha 模式专属）**
  - **音符位置调控**：支持 **Tap 模式**、**Hold 尾判模式** 与 **Slide 模式**（基于 MajdataViewAlpha 归一化 Slide SV 积分调控 `0~1` 滑星进度，默认仅点亮 `Slide` 类型指定并在取消勾选时告警，支持拖出 `[0,1]` 显示虚线、非 0 起点急速就位与非 1 终点归位判定、自动输出 `{4}1-5[时值],` 或 `启动秒##持续秒` 格式）；支持 **使用 SV 函数** 拟合与 Slide 专属 **负流速 180° 翻转 `ANGLEV` 指令**（支持离散分音与 SV 函数零点切分，解决继承星星轨迹音符在负流速时贴图倒置问题）；支持 `BPM / 分音 / SPAWN / DESTROY / 持续时间`、多选合并音符类型、纵轴翻转、区域高亮与函数模式“终点对齐至 DESTROY”自动常偏移 `+C`/`-C`。
  - **一键转换成 aq 变速**：将任意 Simai 谱面段落一键转换为类 Astral Quantization 瞬移静止变速；完整保留 `@` / `@*...*@` 音符流结构；支持源谱面语法检查与染色、自动提取 BPM/分音、最大分音与音符间距调节、“保持音符间距比例”模式、按音符换行与按字数换行组合、末尾恢复 `SV*1`；**更多设置** 中支持最近待击打音符与判定线距离（不改变 / 0 / 自定义）、在长条尾判与星星启动拍应用变速、Hold 按每小节 N 拍突进、**Slide 按每小节 N 拍突进** 与 **星星在其他 note 击打时突进**（自动去重，支持“不使用SV函数”与“星星不停留在终点”修正）。
  - **频谱模拟**：支持 **Hold 模式**（首槽长条调控尾判）与 **Tap 模式**（前置 SV 调控末尾 Tap 运动）；上传本地音频（支持拖入与选取常见格式），内置精确对齐的 **波形区间选取**（支持全屏展开同步真分辨率 192 频段实时原始 FFT 频谱与频率起止拖拽、按住追踪播放条、`■` 重播、播放中动态调整边界智能续播/暂停重置、非输入焦点下全局 **空格键播放/暂停**）与 **96 频段实时原始 FFT 频谱可视化**，并与右侧 8 轨预览按固定 `1×` 倍速实时联动（当音符可达区间超出 `[-5.4, +5.4]` 时自动开放外侧可达区域供滚轮缩放查看）；内置 **可视化圆形转盘** 拖动设定「频谱轨道起点」与「反转（逆时针）」，支持 **线性/对数轨道频率映射**、**统一所有轨道最大高度**、16 轨（`1-8` / `1d-8d`）开关、快捷分音（`32/64/128/512/1024`）、音频偏移、最大高度、渐入/渐出时长、AE 风格持续时间平均化、头部初始效果（插入于 `{分音}` 之后，带染色/补全并禁止嵌套音符流语法）及按槽位/按字数换行，输出每轨独立 `@* ... *@` 频谱谱面。
  - **一键整理谱面**：提供 **一键清空谱面**（保留 BPM / 分音 / 注释 / 音符流与段落标记）、**清空谱面特效**（支持按分类勾选任意指令及按音符对象部分剥离）、**仅保留特效**（支持全清或按 `Tap/Hold/Star/Slide/Touch/TouchHold/噪域` 与 `双押/绝赞/保护套/地雷/烟花/D区` 组合筛选，支持 Star 与 Slide 单独剥离互转）与 **整理谱面**（移动分音符号至段首、**过高分音近似至指定值以下** 并统计最大音符偏移 ms、**BPM 翻倍 / 减半 / 改为任意 BPM** 且可选联动重算 Hold/Slide 时值与星星启动拍、逐行按槽位/按字数换行，单行 `@` 流拆行自动升级为 `@*...*@`）；右侧音符流预览支持自由切换 **单音符 / 全轨道** 模式。
  - **更多工具（折叠扩展栏）**：
    - **拍位互换以及更多预制 SV / 特效**：支持 `2↔4 拍对换`、`1↔3 拍对换`、`整小节倒序` 与 `不对换`；支持 **截断跨拍 Hold** 与自定义缩进时值（比值/秒数，超 1 拍转为无时值 `1h`）；内置 6 种突变预制 SV（刹停突变 / 倒带回溯 / 拍间瞬移 / 反拍心跳 / 假减速突脸 / 错位撕裂）、`FLASH / GLITCH / NEON` 突变滤镜，以及 **交替切换音符流**（非 SV 双流方案：原谱主音符流与对换副音符流以 `<ALPHAV*0/1>` + `<FAKE*TRUE/FALSE>` 交替显隐，支持「提前切换至下一条音符流」，自动抽离跨拍/顶拍真 Slide 与真 Hold 至最少并行实音符流并剥离假 Slide 轨道）。
    - **独立插件：音视频 / 封面拍位交换工作台**（入口位于拍位互换面板底部，全屏浮窗展开）：支持离线的纯前端 **MP3（默认） / WAV** 拍位交换音频导出、**MP4（默认，WebCodecs H.264 + AAC/Opus + mp4-muxer） / WebM** 同步 PV 视频导出、**1×–100× 可缩放双轨音频波形对比器**（Peak/RMS 波形 + BPM/Offset 小节与拍位网格 + A/B 同步试听），以及 **封面 4 等距竖切重排**（随拍位顺序实时预览并原尺寸导出 PNG / JPG）。
    - **FAKE 超界修复**：自动检测谱面内 `<FAKE*True>`（含指定音符类型），结合谱面实际 `HS / SV / SPAWN / DESTROY / BOUNCE / ALPHA / ALPHAV` 与用户 View 流速（默认 `7.5`），区分 Tap/Star/Hold 与 Touch/TouchHold/Slide 真实存活窗口及 `*` 多分支并行 Slide 时长，在假音符结束时刻以分类型 `<ALPHAV*type=0>` 立即消隐并在最优少分音槽位恢复 `<ALPHAV*type=NULL>`（或精确接续原分类型函数），存在冲突时按区间图分流至最少条并行 `@* ... *@` 音符流，同时自动清理全程不可见假音符与无效空槽特效并合并空分音。
- **音符流预览（单轨 + 全轨道）**
  - **单轨音符流预览**：在生成结果中点击任意音符槽位即可实时预览该音符截至击打完毕时刻的运动与效果变化（`SV / HS / SPAWN / DESTROY / SPAWNMODE / BOUNCE / SIZE / ALPHA / ANGLE / COLOR` 与正六边形 Hold），支持完整星星的 **星星头与 Slide 轨道独立点选预览**（Slide 视图采用贴近游戏风格的霓虹实心箭头星轨，超界时滑星停留在 `HEAD 0` / `TAIL 1` 边界并由发光亮点沿虚拟路径继续运动，实时响应 `ANGLEV` 翻转），支持 `Ctrl+滚轮` 纵向缩放、空格键播控与左侧结果槽位高亮联动。
  - **全轨道音符流预览（AQ / 频谱模拟模式）**：8 轨紧凑全谱符号化预览（含 D 轨自动插入 `1d, 1 ... 8d, 8`），基于共享 SV 积分与 `[-5.4, +5.4]` 可见区裁剪引擎（频谱模拟模式自动按音符可达区间开放外侧手动缩放区域），整曲数千音符与多轨 `@* ... *@` 频谱均可流畅预览。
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
│  │  ├─ noteMonitorSim.ts              # 音符物理轨迹模拟与 AQ/频谱全轨道可见区引擎
│  │  ├─ quickGen.ts                    # 音符位置调控（Tap / Hold 尾判 SV 逆积分求解）
│  │  ├─ quickSvFuncFitter.ts           # 音符位置调控原生 Alpha SV 函数自适应分段拟合器
│  │  ├─ aqConverter.ts                 # 一键转换成 aq 变速核心转换器（含 @ 音符流处理）
│  │  ├─ holdSpectrum.ts                # 频谱模拟 FFT 引擎（Hold/Tap 双模式、线性/对数映射 + 96 频段实时原始频谱）
│  │  ├─ chartOrganizer.ts              # 一键整理谱面核心引擎（清空/滤特效/排版）
│  │  ├─ chartBpmConvert.ts             # 整理谱面：BPM 翻倍 / 减半 / 任意 BPM 转换与时值重算
│  │  ├─ chartNoteFilter.ts             # 仅保留特效：音符类型与属性组合精准筛选/星轨拆分
│  │  ├─ chartDivApprox.ts              # 整理谱面：过高分音无损合并与最小偏移网格近似
│  │  ├─ beatSwap.ts                    # 拍位互换、6 种突变 SV、Hold 截断与交替切换音符流引擎
│  │  ├─ fakeOverflowFix.ts             # FAKE 超界修复（区间图分流、分类型 ALPHAV 消隐与剪枝）
│  │  └─ configCodec.ts                 # 全模式 V3 差量配置导入/导出编解码
│  ├─ plugins/beatSwapMedia/            # 独立解耦插件：音视频 / 封面拍位交换工作台
│  │  ├─ beatSwapMediaEngine.ts         # 离线 MP3 / WAV 音频拼接、MP4 / WebM PV 合成与封面 4 切引擎
│  │  ├─ BeatSwapWaveformCompare.tsx    # 1×–100× 可缩放双轨音频波形对比器（含 BPM 节拍线）
│  │  └─ BeatSwapMediaPlugin.tsx        # 全屏工作台浮窗 UI 与紧凑入口按钮
│  ├─ components/
│  │  ├─ ConfigPanel.tsx                # 左侧参数配置面板（模板 / 写谱妙妙工具 / 更多工具浮窗）
│  │  ├─ TemplateEditor.tsx             # 关键词与 Alpha 语法染色模板编辑器
│  │  ├─ FormulaEditor.tsx              # 函数表达式编辑器（含 RAND Tab 补全与撤销栈）
│  │  ├─ QuickConfigSection.tsx         # 写谱妙妙工具：音符位置调控面板（Tap / Hold 尾判 / Slide / SV 函数）
│  │  ├─ AqConfigSection.tsx            # 写谱妙妙工具：一键转换成 aq 变速面板
│  │  ├─ HoldSpectrumSection.tsx        # 写谱妙妙工具：频谱模拟面板（Hold/Tap、波形/实时频谱/圆盘）
│  │  ├─ ChartOrganizeSection.tsx       # 写谱妙妙工具：一键整理谱面面板（含 BPM 转换）
│  │  ├─ BeatSwapSection.tsx            # 更多工具：拍位互换以及更多预制 SV / 特效面板
│  │  ├─ FakeFixSection.tsx             # 更多工具：FAKE 超界修复面板
│  │  ├─ CurveCard.tsx                  # 高帧率缓动曲线预览与 PR 风格全屏自由贝塞尔编辑器（含自定义分格/分音网格与横纵偏移条）
│  │  ├─ BezierNodeParamDialog.tsx      # 贝塞尔单节点右键精确参数编辑器
│  │  ├─ OutputCard.tsx                 # 可编辑生成结果卡片、行号、诊断跳转与全屏弹层
│  │  ├─ NoteTrackCard.tsx              # 单轨音符流实时可视化预览
│  │  ├─ AqStreamLaneCard.tsx           # AQ & Hold 频谱 8 轨全轨道音符流实时预览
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

# 一键打包成品网页版与独立 Windows EXE（输出至 release/Regular-Text-Generator.html & .exe）
npm run build:exe
```
