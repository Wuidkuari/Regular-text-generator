# 正则文本生成器 · Regular Text Generator

_本项目由 Gemini 4 Neon 模型生成，可用于 maimai 自制社区制谱器 MajdataAlpha ( 项目地址 https://github.com/Jian04/MajdataViewAlpha ) 协助制谱。_

基于缓动曲线与数学函数表达式的通用模板文本生成工具，采用暗黑霓虹风格界面，同时支持 **在线网页版 / 单文件离线网页** 与 **Windows 独立桌面程序（EXE）** 运行。

## 核心特性

- **通用关键词模板编辑器**
  - 支持自由输入任意重复文本模板（完整保留连续空格，屏蔽误按回车），通过 **`插入x`** / **`插入y`** 按钮插入着色且带间距的变量占位符，手打普通字母 `x` / `y` 不会被混淆。
- **双通道独立曲线 + `y = f(x)` 函数表达式**
  - **`变量 x`** 与 **`变量 y`** 可各自独立配置缓动曲线、起点/终点映射值与自由编辑曲线。
  - **`变量 y`** 支持切换 **`函数 f(x)`** 模式，内置语法高亮表达式编辑器（支持 `+ - * / % ^`、隐式乘法、括号、`x / t / pi / tau / e` 与 24 个常用数学函数），提供着色快捷函数按钮、悬浮语法注释及全部函数展开栏。
- **36 种编号缓动预设 & PR/AE 风格自由贝塞尔编辑**
  - 涵盖 `Linear`、`SmoothStep`、`SmootherStep`、`PowerIn/Out/InOut`（无上限可调幂次）、`Quad ~ Quint`、`Sine`、`Expo`、`Circ`、`Back`、`Elastic`、`Bounce`。
  - 开启 **`自由编辑曲线`** 后，可在曲线上点击无损加点、自由拖拽节点（支持端点纵轴拖拽及内部点自由穿越相邻点）与调节杆（按住 `Alt` 断开对称，双击删点）。
  - 曲线图提供 **`Raw`**（原始值）与 **`Mapped`**（映射值）双纵轴、渐变采样点以及严格线性时间 `t` 匀速播放条。
- **灵活换行、自由编辑、历史记录与配置分享**
  - 支持 **`按项`**（含 `2 / 4 / 8 / 16` 预设）与 **`按字数`**（可选 `保留完整项`）双模式换行。
  - 生成结果区支持自由二次编辑与右下角**全屏展开**，修改模板/参数或重新生成时自动刷新。
  - 独立 **`历史生成`** 卡片记录主动生成的快照，支持点击一键重载配置与结果。
  - 支持将全套参数压缩导出为简洁的 `RTG1:...` 代码至剪贴板，并随时导入复现。

## 项目结构

```text
正则文本生成器/
├─ src/
│  ├─ config/uiText.ts          # 集中管理的 UI 显示文案（纯展示层，可直接修改）
│  ├─ easings/easings.ts        # 36 种编号缓动预设与分段三次贝塞尔求解/细分算法
│  ├─ core/
│  │  ├─ generator.ts           # 模板 AST 解析、双通道采样、双模式换行与文本生成
│  │  ├─ mathExpr.ts            # 安全数学表达式解析求值器与快捷函数元数据
│  │  └─ configCodec.ts         # 参数配置压缩导出与导入（RTG1 格式）
│  ├─ components/
│  │  ├─ ConfigPanel.tsx        # 左侧参数配置卡片
│  │  ├─ TemplateEditor.tsx     # 关键词模板富文本编辑器
│  │  ├─ FormulaEditor.tsx      # 语法高亮函数表达式编辑器与快捷函数栏
│  │  ├─ HistoryCard.tsx        # 独立历史生成与点击重载卡片
│  │  ├─ CurveCard.tsx          # 高帧率缓动曲线预览与自由贝塞尔编辑器
│  │  └─ OutputCard.tsx         # 可编辑生成结果卡片与全屏展开弹层
│  ├─ utils/platform.ts         # 网页端 / 桌面端剪贴板与文件保存桥接
│  ├─ styles/theme.css          # 暗黑霓虹视觉样式
│  ├─ App.tsx
│  └─ main.tsx
├─ desktop/
│  ├─ app.py                    # PyWebView (Edge WebView2) 本地桌面窗口入口
│  ├─ build_exe.py              # 一键打包单文件网页版与独立 Windows EXE 脚本
│  └─ app.ico                   # 应用图标
├─ .github/workflows/deploy.yml # GitHub Pages 自动构建部署工作流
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

## 部署到 GitHub Pages

本仓库已内置 [.github/workflows/deploy.yml](.github/workflows/deploy.yml)。将代码推送到 `main` 分支后，在 GitHub 仓库的 **Settings → Pages → Build and deployment → Source** 中选择 **GitHub Actions**，即可自动构建并上线在线网页版。
