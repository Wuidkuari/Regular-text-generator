/**
 * App version & release changelog entries sourced directly from GitHub Releases
 * (https://github.com/Wuidkuari/Regular-text-generator/releases), ordered newest-first.
 */

export interface ChangelogItem {
  text: string;
  children?: string[];
}

export interface ChangelogSection {
  title: string;
  items: ChangelogItem[];
}

export interface ReleaseChangelogEntry {
  version: string;
  title: string;
  date: string;
  url: string;
  sections: ChangelogSection[];
}

export const APP_VERSION = 'v0.7.0-pre.1';
export const GITHUB_REPO_OWNER = 'Wuidkuari';
export const GITHUB_REPO_NAME = 'Regular-text-generator';
export const GITHUB_RELEASES_URL =
  `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;

const LIVE_RELEASE_CACHE_PREFIX = 'rtg:gh-release-cache:';
const LIVE_RELEASE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export type LiveReleaseFetchResult =
  | { status: 'ok'; entry: ReleaseChangelogEntry; fromCache: boolean }
  | { status: 'not_found' }
  | { status: 'error'; message: string };

/**
 * Parse a GitHub Release Markdown body (`##` / `###` headings, `-` / `*` bullets,
 * indented sub-bullets, and inline `**bold**` / `` `code` ``) into structured
 * `ChangelogSection[]` matching the built-in static changelog renderer.
 */
export function parseReleaseMarkdownToSections(markdown: string): ChangelogSection[] {
  const normalized = (markdown || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const sections: ChangelogSection[] = [];
  let currentSection: ChangelogSection | null = null;
  let lastTopItem: ChangelogItem | null = null;

  const ensureSection = (title = '更新内容'): ChangelogSection => {
    if (!currentSection) {
      currentSection = { title, items: [] };
      sections.push(currentSection);
    }
    return currentSection;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    // Skip horizontal rules
    if (/^[-*_]{3,}$/.test(trimmed)) continue;

    // Heading (`## 新增功能`, `### 修复`, etc.)
    const headMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headMatch) {
      const headingText = headMatch[1].trim();
      if (headingText) {
        currentSection = { title: headingText, items: [] };
        sections.push(currentSection);
        lastTopItem = null;
      }
      continue;
    }

    // Bullet item (detect indentation for sub-bullets)
    const bulletMatch = rawLine.match(/^([ \t]*)(?:[-*•]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      const indent = bulletMatch[1].replace(/\t/g, '  ').length;
      const bodyText = bulletMatch[2].trim();
      if (!bodyText) continue;
      const sec = ensureSection();
      if (indent >= 2 && lastTopItem) {
        if (!lastTopItem.children) lastTopItem.children = [];
        lastTopItem.children.push(bodyText);
      } else {
        const item: ChangelogItem = { text: bodyText };
        sec.items.push(item);
        lastTopItem = item;
      }
      continue;
    }

    // Plain paragraph line
    const sec = ensureSection();
    const item: ChangelogItem = { text: trimmed };
    sec.items.push(item);
    lastTopItem = item;
  }

  return sections.filter((s) => s.items.length > 0);
}

interface CachedReleasePayload {
  fetchedAt: number;
  entry: ReleaseChangelogEntry;
}

function readCachedLiveRelease(tag: string): CachedReleasePayload | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${LIVE_RELEASE_CACHE_PREFIX}${tag}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedReleasePayload;
    if (parsed && parsed.entry && Array.isArray(parsed.entry.sections)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedLiveRelease(tag: string, entry: ReleaseChangelogEntry): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: CachedReleasePayload = { fetchedAt: Date.now(), entry };
    window.localStorage.setItem(`${LIVE_RELEASE_CACHE_PREFIX}${tag}`, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Fetch the live GitHub Release notes for `tag` (typically `APP_VERSION`) via GitHub's
 * public CORS-enabled REST API, with 10-minute localStorage caching and offline fallback.
 */
export async function fetchGitHubReleaseChangelog(
  tag: string,
  forceRefresh = false
): Promise<LiveReleaseFetchResult> {
  const cached = readCachedLiveRelease(tag);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < LIVE_RELEASE_CACHE_TTL_MS) {
    return { status: 'ok', entry: cached.entry, fromCache: true };
  }

  const apiUrl = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/tags/${encodeURIComponent(tag)}`;
  try {
    const resp = await fetch(apiUrl, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (resp.status === 404) {
      return { status: 'not_found' };
    }
    if (!resp.ok) {
      if (cached) return { status: 'ok', entry: cached.entry, fromCache: true };
      return {
        status: 'error',
        message: resp.status === 403 ? 'GitHub API 请求频率受限，请稍后重试' : `HTTP ${resp.status}`,
      };
    }
    const data = (await resp.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      published_at?: string;
      created_at?: string;
      html_url?: string;
    };
    const sections = parseReleaseMarkdownToSections(data.body ?? '');
    const dateRaw = data.published_at || data.created_at || '';
    const date = dateRaw ? dateRaw.slice(0, 10) : '';
    const entry: ReleaseChangelogEntry = {
      version: data.tag_name || tag,
      title: (data.name || `${tag} 更新说明`).trim(),
      date: date || '最新',
      url: data.html_url || `${GITHUB_RELEASES_URL}/tag/${encodeURIComponent(tag)}`,
      sections:
        sections.length > 0
          ? sections
          : [{ title: '更新说明', items: [{ text: '暂无文字说明，请点击右上角前往 GitHub 查看。' }] }],
    };
    writeCachedLiveRelease(tag, entry);
    return { status: 'ok', entry, fromCache: false };
  } catch {
    if (cached) return { status: 'ok', entry: cached.entry, fromCache: true };
    return { status: 'error', message: '无法连接 GitHub（离线或网络受限）' };
  }
}

export const CHANGELOG_RELEASES: readonly ReleaseChangelogEntry[] = [
  {
    version: 'v0.6.0',
    title: 'v0.6.0 更新说明',
    date: '2026-12-30',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.6.0',
    sections: [
      {
        title: '新增功能',
        items: [
          {
            text: '**音符间距变速**',
            children: [
              '将目标音符拆分至独立音符流，以 **首个音符击打时刻** 为分界线，分两段独立调控 **音符间距比例曲线**（支持负值）与 **整体变速曲线**（支持直接调控 SV 与指定参照音符的音符位置调控）。',
              '支持「第一个音符被击打后变速与前一段变速结束时一致」锁速同步、**变速前操作**（音符流开头 / 音符流之前）与离散采样 / SV 函数拟合，完整联动全轨道音符流预览。',
            ],
          },
          {
            text: '**AQ 变速全面增强**',
            children: [
              '新增 **采用 SV 函数过渡**（可分别指定前段升速 / 后段降速 Alpha 内置函数，按积分自动换算峰值保持突进路程一致）与 **全局 SV**。',
              '新增 **Note 分组**（位于「更多设置」中「应用音符类型」上方），支持勾选 **「空槽也计入分组」** 按纯槽位分组并在每组首个音符应用变速。',
              '新增 **按固定间隔应用变速**（位于「更多设置」下方），勾选后「更多设置」失效并按指定拍数比值或秒数间隔统一触发变速；可选 **「对 slide 也应用变速」**，按 Slide 归一化时值自动校准同步顿挫并跳过会超界或过短的 Slide。',
            ],
          },
          {
            text: '**预制 SV 全面支持原谱 SV 复合叠加**：**AQ / Arg / 音符间距变速** 检测到输入谱面包含 `<SV*...>` 时，在输入框下方自动出现叠加方式开关（默认 **乘法**，可切换 **加法**），完整兼容多音符流且对无 SV 原谱零影响。',
          },
          {
            text: '**一键整理谱面新增「整理（近似）SV」**：在「整理谱面」中可调节 `0%–100%` 允许音符位置误差，基于物理轨迹积分误差门控，以字数最少为目标自动执行短 SV 函数转定值、密集采样拟合 Alpha 过渡函数、冗余小数精度压缩、重复 SV 清理与空槽分音合并（`0%` 为纯无损精简，严格保持所有音符击打时机不变）。',
          },
          {
            text: '**个人预设库与个性化设置**',
            children: [
              '左面板顶部新增 **「预设」** 入口（个人预设库），支持收藏当前完整配置、加载、覆盖、重命名与删除。',
              '设置面板新增 **音效开关与 `0%–100%` 音量调节**、**用户名**、**状态保留模式**（关闭 / 仅刷新 `sessionStorage` / 持久保留 `IndexedDB`）、`Ctrl+S` 手动保存提示、可选 **定时自动保存**、未保存离开页面提醒、历史记录与界面习惯持久化、**一键清空本地缓存**，以及 **版本号与更新日志**。',
            ],
          },
        ],
      },
      {
        title: '优化与修复',
        items: [
          {
            text: '**多主题视觉精修**：全面优化 **浅色模式**、**Alpha 深色** 与 **Alpha 浅色** 的对比度、开关滑块、输入容器与进度条样式。',
          },
          {
            text: '**Arg 变速与界面细节修复**：Arg 预行进音符位置调控支持自由指定第 N 个音符作为参照；统一全模块 `Ctrl + Enter` 提示样式、修复选项框文字溢出，并更新 `RTG2:` V3 导入/导出覆盖全部新增参数。',
          },
        ],
      },
    ],
  },
  {
    version: 'v0.5.2',
    title: 'v0.5.2 更新说明',
    date: '2026-12-29',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.5.2',
    sections: [
      {
        title: '新增与优化',
        items: [
          {
            text: '**一键 arg 变速全面升级**：',
            children: [
              '合并「整体解压」与「独立推进」模式：将 **预行进时长** 设为 `0` 即为各组独立推进；默认预设更像Arg了。',
              '「预行进结束后应用SV」在勾选「与预行进SV调控的结束值一致」时不再额外输出冗余 SV 指令；「提前变速时长」更名为 **「变速时长」**。',
              '新增 **「预行进前操作」**：支持「音符流开头」（在非主音符流 `@{分音}` 后追加效果指令，默认 `<ALPHA*0><ALPHAV*1>`，禁止含槽位/音符）与「音符流之前」（在非主音符流 `@` 后前置单行谱面段落，默认 `{1}<SV*9999>,`，自动计入总时长），两个输入框均带 Alpha 语法染色与实时校验。',
              '预行进曲线面板与主变速曲线面板在编辑/选中时高亮边框，右侧曲线编辑器标题同步显示当前编辑对象。',
            ],
          },
          {
            text: '**整理谱面新增「清空继承」**：',
            children: [
              '支持在「一键整理谱面 → 整理谱面」中一键清空全部继承，或分别按需清除 **贴图继承**（`~[文件]`）、**星星轨迹继承**、**Touch 偏移继承**（任意非 C Touch `touch~[数字]`）与 **其他继承**（？）。',
            ],
          },
          {
            text: '**页面布局优化**：设置按钮独立悬浮固定于页面左上角，不再占用主面板排版空间。',
          },
        ],
      },
      {
        title: '修复',
        items: [
          {
            text: '**单行音符流语法染色**：单行 `@` 紧跟的首个 `{分音}` 现与 `@` 使用同一标记色渲染，与 MajdataAlpha Edit 保持一致。',
          },
          {
            text: '**BPM 转换完整支持 `#` 与 `##` 星星**：修复改 BPM 时忽略 `#` / `##` 写法星星与并行 `*` 分支星星启动拍的问题，同时正确跳过嵌套 `~[...]` 继承括号。',
          },
          {
            text: '**V3 配置导入/导出**：已同步支持「预行进前操作」与「清空继承」设置。',
          },
        ],
      },
    ],
  },
  {
    version: 'v0.5.1',
    title: 'v0.5.1 更新说明',
    date: '2026-12-26',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.5.1',
    sections: [
      {
        title: '新增功能',
        items: [
          {
            text: '**一键 arg 变速**：',
            children: [
              '默认提供 Arghena 预设（`(185){16}` + `<SV*(0,1,1:1,expoin)>`），支持按槽位数分组拆分独立 `@` / `@*...*@` 音符流、按目标音符类型筛选迁移，并原样保留主音符流与防换行分隔注释行。',
              '支持 **整体解压** 与 **独立推进** 两种行进模式：整体解压支持独立配置的 **预行进时长**、折叠式 **编辑预行进 SV 曲线** 以及 **预行进段统一应用定值 SV**。',
              '同时支持 **直接调控 SV** / **音符位置调控** 与 **SV 函数** / **离散采样**，并基于统一有理时间轴精准同步 `*V` 实时音符效果（不重复复制全局显示/滤镜效果）。',
            ],
          },
          {
            text: '**多主题外观系统（左上角设置菜单，配色暂未未完全适配）**：',
            children: [
              '新增 **浅色模式**、**Alpha 深色** 与 **Alpha 浅色**（复刻 MajdataAlpha Edit 桌面端配色与紧凑风格），共 4 套主题并自动持久化，全面适配单音符/全轨道音符流预览及全部子面板。',
            ],
          },
          {
            text: '**整理谱面新增「清除注释」**：',
            children: [
              '在「一键整理谱面 → 整理谱面」中可一键清除全部 `||...` 单行注释与 `|*...*|` 块级注释。',
            ],
          },
        ],
      },
      {
        title: '优化与修复',
        items: [
          {
            text: '**全模块单行音符流压缩**：所有输出音符流的功能在未超出字数限制时自动采用紧凑单行 `@` 写法，并修复单行 `@` 标记语法染色与跨流全局效果误复制问题。',
          },
          {
            text: '**BPM 转换修复**：BPM 翻倍 / 减半 / 任意 BPM 转换现会完整隔离单行 `@` 与多行 `@*...*@` 音符流（不再出现 `@` 错位或裸 `@,`），并在原位置完整保留谱面注释。',
          },
          {
            text: '**V3 配置导入/导出**：已同步支持一键 arg 变速（含预行进曲线）与清除注释设置。',
          },
        ],
      },
    ],
  },
  {
    version: 'v0.5.0',
    title: 'v0.5.0 更新内容',
    date: '2026-12-26',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.5.0',
    sections: [
      {
        title: '新增功能',
        items: [
          {
            text: '**写谱妙妙工具 → 更多工具：拍位互换以及更多预制 SV / 特效**',
            children: [
              '支持 **2↔4 拍对换 / 1↔3 拍对换 / 整小节倒序 / 不对换**，支持 **截断跨拍 Hold** 与自定义缩进时值。',
              '内置 6 种突变预制 SV 与 `FLASH / GLITCH / NEON` 可选突变滤镜。',
              '新增 **交替切换音符流**（非 SV）：主/副音符流以 `<ALPHAV*0/1>` 与 `<FAKE*TRUE/FALSE>` 交替显隐，支持「提前切换至下一条音符流」、顶部共用单一精简 BPM、自动抽离跨拍/顶拍真 Slide 与真 Hold 至最少并行实音符流、自动剥离假 Slide 轨道。',
            ],
          },
          {
            text: '**独立插件：音视频 / 封面拍位交换工作台** 公式化视频一键生成（',
            children: [
              '**音频拍位交换**：纯前端离线导出，默认生成 **MP3**，可选 **WAV**，支持边界防爆音淡化与片段截取。',
              '**PV 视频拍位交换**：纯前端离线导出，默认生成标准 **MP4（WebCodecs H.264 + AAC/Opus）**，支持回退及 **WebM** 切换。',
              '**可缩放双轨波形对比器**：支持 `1×–100×` 缩放、Peak/RMS 双层波形、实时 BPM/Offset 节拍与小节线标注、拖拽/滑条平移与原曲/交换后 A/B 同步试听。',
              '**封面 4 等距竖切重排**：上传封面图后按当前拍位顺序实时竖切重排预览，支持原尺寸导出 `.PNG` / `.JPG`。',
            ],
          },
          {
            text: '**写谱妙妙工具 → 更多工具：FAKE 超界修复**',
            children: [
              '自动检测 `<FAKE*True>`（含指定音符类型），结合谱面实际 `HS / SV / SPAWN / DESTROY / BOUNCE / ALPHA / ALPHAV` 与 View 流速（默认 `7.5`），按音符真实存活窗口与 `*` 多分支并行 Slide 时长精确计算消隐与恢复时机。',
              '优先使用分类型 `<ALPHAV*type=0>` 与 `<ALPHAV*type=NULL>`（原谱存在分类型过渡函数时自动接续），冲突假音符按区间图打包分流至最少条并行 `@* ... *@` 音符流；全程自动清理全程不可见假音符、剪枝无效空槽特效并合并空分音。',
            ],
          },
          {
            text: '**一键整理谱面新增 BPM 转换 & 预览切换**',
            children: [
              '新增 **BPM 翻倍 / BPM 减半 / 改为任意 BPM**，自动遵守最大分音限制并提示近似偏移；默认联动重算 Hold/Slide 时值与星星启动拍。',
              '整理谱面支持切换 **单音符 / 全轨道** 音符流预览。',
            ],
          },
        ],
      },
      {
        title: '优化与修复',
        items: [
          { text: '单轨音符流预览改为仅预览至该音符击打完毕时刻。' },
          {
            text: '优化全屏贝塞尔曲线编辑器关闭防误触（拖出浮窗松手不再误关）、右键菜单悬停响应及全站主题一致性。',
          },
          {
            text: '修复不同 `@* ... *@` 音符流间误报同槽位效果重叠警告的问题，新增支持绝赞 Touch（如 `B3b`）与 EX Touch（？哈吉迷你你加了什么）语法校验。',
          },
        ],
      },
    ],
  },
  {
    version: 'v0.4.1',
    title: 'v0.4.1 更新内容',
    date: '2026-12-21',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.4.1',
    sections: [
      {
        title: '新增功能',
        items: [
          {
            text: '**音符位置调控新增 Slide 模式**：',
            children: [
              '基于 MajdataViewAlpha 归一化 Slide SV 积分精确调控滑星 `0~1` 进度，默认指定 `Slide` 类型。',
              '自动生成 `{4}1-5[时值],` 测试星星，超出 `[0, 1]` 区间的曲线渲染为虚线。',
              '新增 **「使用在负流速时翻转的 ANGLEV 指令」**，在正负流速切换时自动输出基准角与 180° 翻转角，以解决继承星星轨迹音符在负流速时贴图倒置问题。',
            ],
          },
          {
            text: '**音符流预览支持 Slide 进度可视化与星头/星轨独立点选**：',
            children: [
              '完整星星（如 `1-5[1:1]`）拆分为独立的 Star 头与 Slide 轨道体，可通过光标位置或 `< 1/2 >` 独立切换预览。',
              'Slide 预览采用箭头轨道，实时响应 `ANGLEV` 翻转；超界时滑星停留在 `HEAD 0` / `TAIL 1` 边界并由发光亮点沿虚拟路径继续运动。',
            ],
          },
          {
            text: '**全屏曲线编辑器网格增强与单节点参数编辑**：',
            children: [
              '全屏模式支持自定义 **横格 / 纵格** 数量，音符位置调控下额外支持按 **分音** 绘制横轴网格；图幅下方与右侧新增独立可拖拽的 **横向 / 纵向 `0~1` 格偏移条**，精准联动网格吸附且不改变坐标与已有节点。',
              '右键单个贝塞尔节点新增 **「编辑节点参数...」**，支持精细查看并修改时间 `t`、归一化 `y`、映射值、手柄模式与左右控制杆 `dx/dy`。',
            ],
          },
          {
            text: '**频谱模拟升级**：',
            children: [
              '新增 **Tap 模式**（支持 Hold / Tap 切换）、**线性 / 对数轨道频率映射** 与 **统一所有轨道最大高度** 选项；快捷分音更新为 `32 / 64 / 128 / 512 / 1024`。',
              '全屏展开音频选取时同步展开 **192 频段真分辨率实时原始 FFT 频谱图** 与起止频率选取拖拽。',
              '8 轨预览在音符可达区间超出 `[-5.4, +5.4]` 时自动开放外侧可达区域供滚轮缩放查看。',
            ],
          },
          {
            text: '**全局空格键播控与防翻页**：',
            children: ['焦点不在文本输入框时按下空格键自动切换播放/暂停，并阻止页面意外下翻滚动。'],
          },
        ],
      },
      {
        title: '优化与修复',
        items: [
          { text: '优化贝塞尔单节点参数编辑面板渲染性能，消除高分辨率全屏下的输入卡顿。' },
          { text: '修复 Slide 抵达终点时出现意外圆形判定环的问题。' },
        ],
      },
    ],
  },
  {
    version: 'v0.4.0',
    title: 'v0.4.0 更新内容',
    date: '2026-12-20',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.4.0',
    sections: [
      {
        title: '写谱妙妙工具',
        items: [
          {
            text: '**新增「hold 模拟频谱」**（测试）：',
            children: [
              '支持拖入/选取本地音频文件，内置高精度波形片段选取（支持全屏展开、按住追踪黄色播放线、`■` 重播、播放中拖拽边界松手智能续播/界外暂停重置）。',
              '音频模块内嵌 **96 频段实时原始 FFT 频谱图**，支持直接拖动左右滑柄调节起止频率。',
              '内置圆形转盘调节「频谱轨道起点」与「反转（逆时针）」，支持 16 轨（`1-8`、`1d-8d`）开关、音频偏移、最大高度、渐入/渐出时长、AE 风格持续时间平均化、按槽位/按字数换行，以及插在分音后的头部初始效果，每轨自动以 `@* ... *@` 包裹输出。',
            ],
          },
          {
            text: '**音符位置调控增强**：',
            children: [
              '新增 **Hold 尾判** 调控模式，自动在首槽生成对应时长的 Hold 并调控尾判轨迹。',
              '新增 **使用 SV 函数** 模式，指定最高分音后自动以最少 MajdataAlpha 原生 `<SV*(v0,v1,den:num,func)>` 过渡拟合目标曲线。',
            ],
          },
          {
            text: '**一键转换成 aq 变速增强**：',
            children: [
              '新增 **星星在其他 note 击打时突进** 选项（同槽多条星星自动合并去重）。',
              '修复 `@` / `@*...*@` 音符流转换时 `@` 被错移至分音后的问题。',
            ],
          },
          {
            text: '**一键整理谱面增强**：',
            children: [
              '**仅保留特效** 支持按音符类型（`Tap/Hold/Star/Slide/Touch/TouchHold/噪域`）与属性组合（`双押/绝赞/保护套/地雷/烟花/D区`）精准筛选清除，单选 Star/Slide 时支持完整星星与无头星星/旋转星星头自动互转。',
              '**整理谱面** 新增 **过高分音近似至指定值以下**，支持无损合并与最小偏移网格近似，并展示最大音符偏移（ms）。',
            ],
          },
        ],
      },
      {
        title: '曲线编辑器与交互体验',
        items: [
          {
            text: '**自由贝塞尔编辑**：支持空白处框选多节点、批量拖拽、`Ctrl+C`/`Ctrl+V` 跨曲线复制粘贴、`Ctrl+Z`/`Ctrl+Y` 撤销重做、节点右键菜单，以及将内部节点拖出左右边界松手删除。',
          },
          {
            text: '**真分辨率全屏曲线编辑器**：仅在自由编辑模式可用，提供动态细网格与 **网格吸附** 开关。',
          },
          { text: '修复采样点悬停提示不消失及新建节点后快速拖动误触发双击删除的问题。' },
        ],
      },
      {
        title: '语法检查与编辑器修复',
        items: [
          {
            text: '支持嵌套括号皮肤继承（如 `1$~[5d-1d[2:1]]`）与 `/` 跨行同押续写；修复全站编辑器长文本光标偏移，自适应行号列宽。',
          },
          {
            text: '手动二次编辑生成结果后实时重新校验超限分音等规则，并统一所有按钮、复选框与 `Ctrl+Enter` 快捷键样式。',
          },
        ],
      },
    ],
  },
  {
    version: 'v0.3.2',
    title: 'v0.3.2 更新说明',
    date: '2026-12-16',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.3.2',
    sections: [
      {
        title: '新增功能',
        items: [
          {
            text: '**写谱妙妙工具 · 一键整理谱面**',
            children: [
              '**一键清空谱面**：清空全部音符与特效，保留 `(BPM)`、`{分音}`、换行符、音符流标记（`@` / `@*` / `*@`）、段落色标（`@RRGGBB` / `@NULL`）及注释（`||` / `|*...|`）。',
              '**清空谱面特效**：支持清空全部或按分类勾选指定 Alpha 指令，支持按音符对象部分剥离（如 `<SV*tap=0,hold=0>` 仅清除 `tap` 时保留 `<SV*hold=0>`）。',
              '**仅保留特效**：清除所有槽位音符，完整保留特效与结构标记。',
              '**整理谱面**：支持 **移动分音符号至段首**（单行 `@` 音符流拆行时自动升级为 `@*...*@`）及 **逐行换行设置**（按槽位 / 按字数换行，不破坏谱面原有换行，仅对每行分别应用）。',
            ],
          },
          {
            text: '**AQ 变速 · Slide 按每小节突进**',
            children: ['在「更多设置」新增 **Slide 按每小节 N 拍突进**，从 Slide 启动拍起在持续时间内按拍插入 SV。'],
          },
          {
            text: '**编辑器行号与点击报错跳转**',
            children: [
              '结果栏（含普通/Alpha 模式及全屏弹层）、AQ 输入框与整理谱面输入框左侧新增行号显示，软换行时行号仍与逻辑行像素对齐。',
              '语法错误与警告支持点击直接跳转至对应位置并高亮选中出错片段。',
            ],
          },
          {
            text: '**`RAND()` 参数升级**',
            children: ['参数顺序调整，支持空逗号省略默认值、`domain=[]` 定义域区间（`[0, 1]` 内）及 `range=[]` 输出取值范围。'],
          },
        ],
      },
      {
        title: '问题修复',
        items: [
          {
            text: '修复 Simai 音符修饰符写在 `[时值]` 前或后（如 `4-8-2b[16:3]`、`5bs1s5b[4:1]`、`1h[1:1]b`、`1[1:1]hb`、`B1h[4:1]f`）时被误报语法错误及解析遗漏的问题。',
          },
          { text: '修复地雷 Touch（如 `B1m`、`A2m`、`Cm`、`B1fm`）被误判为无法识别语法的问题。' },
          { text: '修复 `{分音}` / `(BPM)` 前存在 `<SPAWN*...>` 等 Alpha 效果指令时误报“未处于该项开头”警告的问题。' },
          { text: '修复 AQ 与谱面整理左侧输入框在长谱面滚动时因底层高亮与滚动条宽度不一致导致的编辑光标与显示行偏移问题。' },
        ],
      },
      {
        title: '下载说明',
        items: [
          { text: '**正则文本生成器.html**：单文件离线网页版，下载后双击浏览器直接打开使用。' },
          { text: '**正则文本生成器.exe**：Windows 独立桌面版，无需配置运行环境，双击即用。' },
        ],
      },
    ],
  },
  {
    version: 'v0.3.1',
    title: 'v0.3.1 更新说明',
    date: '2026-12-12',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.3.1',
    sections: [
      {
        title: '新增功能（AQ 变速模块）',
        items: [
          {
            text: '新增可折叠 **「更多设置」** 面板（整合应用音符类型与以下三项进阶设置，支持配置导入/导出与历史记录）：',
            children: [
              '**最近待击打音符与判定线距离**：支持 `不改变` / `0` / `自定义` 三种模式，可按比例缩放待击打音符与判定线的停驻距离（支持负值超界）。',
              '**在长条尾判应用变速（默认开启）** & **Hold 按每小节 N 拍突进**：两者独立生效，自动合并重合变速点；支持异分音精确切分及异 BPM 向下近似。',
              '**在星星启动拍应用变速**：将 Slide 启动拍纳入变速点，支持多分支 `*`、自定义等待拍/秒数与重合自动去重，无法整除时向下近似至启动前最近拍位。',
            ],
          },
        ],
      },
      {
        title: '优化与修复',
        items: [
          {
            text: '修复 Alpha 模式（含 AQ、模板生成、音符位置调控）下超长生成结果文本失去语法染色的问题，改为按滚动视口实时窗口化染色，长谱面滚动依然流畅且全程完整高亮。',
          },
          { text: '将「恢复音符间距比例」文案调整为「保持音符间距比例」，并修复窄屏下 AQ 三列布局响应式异常。' },
        ],
      },
    ],
  },
  {
    version: 'v0.3.0',
    title: 'v0.3.0 更新说明',
    date: '2026-12-10',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.3.0',
    sections: [
      {
        title: '新增功能',
        items: [
          {
            text: '**写谱妙妙工具（Alpha 模式）**',
            children: [
              '**音符位置调控**：通过曲线或函数直接编排音符运动轨迹，自动逆积分生成 `<SV*...>` 序列；支持多选音符类型、纵轴翻转及函数终点自动对齐 `DESTROY`。',
              '**一键转换成 aq 变速**：将任意 Simai 谱面段落转换为类 Astral Quantization 静止瞬移变速，支持音符间距调节、恢复原间距比例、多种换行方式及末尾恢复 `SV*1`。',
            ],
          },
          {
            text: '**音符流预览**',
            children: [
              '**单轨预览**：在生成结果中点击音符即可预览完整谱面时长内的运动轨迹与各类 Alpha 效果（含正六边形 Hold 与槽位高亮联动），默认聚焦 `APPEAR` ~ `DESTROY`，支持 `Ctrl+滚轮` 缩放与滚动。',
              '**AQ 全轨道预览**：8 轨（含 D 轨）紧凑全谱符号化预览，采用可见区裁剪引擎，整曲数千音符流畅 60fps 播放。',
            ],
          },
          {
            text: '**`RAND()` 随机数函数**：支持频率、多种过渡模式、`range=[a,b]` 定义域与同编号一致种子，括号内支持 `Tab` 补全与随机种子导出复现。',
          },
        ],
      },
      {
        title: '优化与修复',
        items: [
          { text: '合并 `y` 变量至 `x`，支持右键自定义重命名与跨变量引用；未使用变量报错不再阻断生成；切回普通模式时 `RGB` 转为白色 `RRGGBB` 整体单元。' },
          { text: '自由编辑曲线全模式支持起止点单侧调节杆；生成结果区新增独立「自动刷新结果」开关。' },
          { text: '全面采用与 MajdataAlpha 一致的语法染色与 `Tab` 补全/`Ctrl+Z` 撤销，修复 Simai 弧形 Slide（`<`、`>`）与效果指令混淆导致的误报。' },
          { text: '历史记录支持同配置原地刷新种子与居中分栏展开；配置导入导出升级为全模式 V3 压缩格式，并大幅优化整曲大文本的渲染与预览性能。' },
        ],
      },
      {
        title: '下载说明',
        items: [
          { text: '**`Regular-Text-Generator.html`**：单文件离线网页版，下载后浏览器直接打开即可使用。' },
          { text: '**`Regular-Text-Generator.exe`**：Windows 独立桌面版（需系统已内置 Edge WebView2）。' },
        ],
      },
    ],
  },
  {
    version: 'v0.2.0',
    title: 'v0.2.0 更新日志',
    date: '2026-12-05',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.2.0',
    sections: [
      {
        title: '新增功能',
        items: [
          {
            text: '**Alpha 语法模式（MajdataViewAlpha 全指令支持）**：',
            children: [
              '完整收录 56 条官方效果指令并按「音符 / 显示 / 滤镜 / 媒体」四类归档。',
              '光标聚焦效果内部时在光标右下方自动弹出语法提示与补全菜单，支持 `Tab` 键智能补全（自动避免重复 `*` 与 `>`）。',
              '模板与生成结果双层语法检测：精准区分错误（红色叹号）与警告（黄色叹号，如槽位覆盖、换行打断、嵌套 Alpha 函数提示等），结果区支持长报错/警告折叠与展开。',
              '数值上下限校验与强制钳位开关（超限结果标红高亮），以及 Alpha 模式下 `{}` 开头模板自动换行支持。',
            ],
          },
          {
            text: '**多变量与 RGB 色彩系统**：',
            children: [
              '支持动态增删多组 `x`、`y`、`RGB` 变量；删除被公式引用的变量时自动弹窗确认并安全清理引用，避免后续变量错位绑定。',
              '**RGB 分通道编辑**：支持 `R / G / B` 独立曲线与函数表达式，新增横轴自变量 `t`，支持全三通道同时使用函数并自动检测循环引用。',
              '**RGB 渐变过渡模式**：支持起点/终点 `RRGGBB` 色彩代码输入（兼容 `#` 前缀与大小写）、多种色彩空间渐变算法、实时 RGB 彩色渐变曲线预览、`Progress = f(t)` 函数模式，以及一键「转换为分通道编辑」。',
            ],
          },
          {
            text: '**界面动效与交互音效**：',
            children: ['新增入场动画、交互微动效、彩虹扫光 Alpha 开关动画与可开关的简洁 UI 交互音效。'],
          },
        ],
      },
      {
        title: '优化与修复',
        items: [
          { text: '优化自由编辑贝塞尔曲线拖拽体验：超界后平滑切换线性坐标增长与自然回拉，修复极端幂次拟合过冲问题。' },
          { text: '优化数值输入框编辑体验，允许清空与输入中间态（如 `0.`、`-`），失焦/回车时再校验规范化。' },
          { text: '参数配置区优化排版分隔；导出文件名统一为 `regular text output.txt`。' },
          { text: '新增 GitHub Actions 自动构建与发布工作流，推送版本标签即可自动打包网页单文件与 Windows 桌面 EXE。' },
        ],
      },
      {
        title: '附件说明',
        items: [
          { text: '**`Regular-Text-Generator.html`**：单文件离线网页版，下载后双击即可在浏览器中使用。' },
          { text: '**`Regular-Text-Generator.exe`**：Windows 独立桌面版（基于 Edge WebView2），开箱即用。' },
        ],
      },
    ],
  },
  {
    version: 'v0.1.0',
    title: '正则文本生成器 v0.1.0',
    date: '2026-12-05',
    url: 'https://github.com/Wuidkuari/Regular-text-generator/releases/tag/v0.1.0',
    sections: [
      {
        title: '下载说明',
        items: [
          { text: '**Windows 桌面版**：下载 `正则文本生成器.exe`，双击即可运行，首次下载 .exe 时可能会弹出“未知发布者”提示，点击“仍要运行”即可。' },
          { text: '**离线网页版**：下载 `正则文本生成器.html`，直接用任意浏览器打开即可离线使用。' },
        ],
      },
      {
        title: '主要功能',
        items: [
          { text: '通用关键词模板编辑器（支持插入变量）' },
          { text: '36 种编号缓动预设 + 自由贝塞尔曲线编辑' },
          { text: '支持变量独立曲线以及数学表达式模式' },
          { text: '支持按项 / 按字数双模式换行、结果自由编辑与全屏展开、历史记录重载、参数导入导出' },
        ],
      },
    ],
  },
];
