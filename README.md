# FasTex Desktop (Tauri)

把 **<https://demo.phitex.org/>** 的完整 Web 构建（PhiTeX 引擎）放进一个 Rust/Tauri 外壳，生成 Windows 桌面程序 **FasTex**。

- 引擎和 UI：上游 `PhiTeX` + `PhiTeX-frontends`，本项目**只加一个平台适配层**；
- 项目文件存在磁盘：`%USERPROFILE%\Documents\FasTex\projects\<id>\`，不再只存在 IndexedDB；
- 从旧版升级：若 `Documents\FasTex` 不存在而 `Documents\PhiTeX` 存在，首次启动会自动改名迁移，旧偏好也会继续读取；
- 本地静态服务器：给页面加 `COOP`/`COEP`，让 WASM 线程（`SharedArrayBuffer`）能跑；
- 固定 origin：`http://127.0.0.1:17817`，保证 IndexedDB 的宏包缓存不因端口变化而“消失”；
- 资源嵌入 exe：`include_dir!` 把 `web/` 编进二进制（仍需系统 WebView2）；
- LaTeX 语言服务：内置 **texlab 5.26.0** sidecar，提供诊断、补全、悬停、跳转；不需要安装 TeX；
- 打包：Tauri 2 → NSIS 安装器 + 可执行文件 + 便携 ZIP。

## 目录

```
src-tauri/              Tauri 2 Rust 外壳
  src/main.rs           创建窗口、加载本地 viewer、外部链接/下载处理
  src/server/           本地服务
    mod.rs                静态文件服务、COOP/COEP、CSP、/api 令牌校验
    desktop.rs            菜单回调、窗口按钮、open-url、Overleaf 转发、LSP 信息
    store_api.rs          项目存储的 KeyValue 接口
    save.rs               另存为 .tex / ZIP / PDF 的原生对话框
  src/menu.rs           标题栏菜单动作（与 desktop/chrome/menus.json 由 build.rs 对齐校验）
  src/import.rs         打开文件夹 / .tex 文件为一个项目
  src/store.rs          项目/版本 → Documents\FasTex 的磁盘存储
  src/lsp.rs            texlab 子进程、LSP 帧解析、WebSocket 桥
  build.rs             构建时校验菜单定义与处理器一一对应
  resources/            texlab 的 GPL / 第三方声明（随安装包分发）
  tauri.conf.json       窗口、图标、NSIS、WebView2 bootstrapper
desktop/               桌面壳：窗口、页面、共享代码、上游补丁
  chrome/                标题栏与设置面板：chrome.html、chrome.css、tabs.js（菜单与页签）、
                         menus.json（菜单定义）、prefs.js（偏好设置）、split.js（源码/PDF 可拖动分界）
  panels/                每个页面一个目录，自建容器并注册到页签栏
    tables/                  LaTeX 表格设计器（生成器、解析、选项、说明板块、样式、图标）
    mathlive/                MathLive 公式编辑页
    refs/                    参考资源页（useful.html）
  shared/                跨页共用：toast.js（提示条）、bridge.js（打开链接/插入编辑器）、ui.css
  patches/               打进上游源码的补丁：web-platform.ts（磁盘项目）、lsp.ts、editor-*.txt、main-bridge.txt
  brand/                 素材：fastex-logo.png（页面 logo）、fastex-icon.png（应用图标母图）
docs/                  过程文档（不属于构建）
ui/                     占位前端（实际页面来自 web/）
web/                    组装好的 demo 构建（生成，不提交）
upstream/               PhiTeX / PhiTeX-frontends 源码快照（生成，不提交）
.cache/                 VSIX / texlab 下载缓存（生成，不提交）
scripts/                构建与工具脚本，按用途分三组
  fetch/                取上游资源（慢，偶尔跑）
    assemble-vsix.mjs     快速组装：VSIX 引擎 + demo UI，并重建桌面 UI
    mirror-demo.mjs       从 demo.phitex.org 镜像完整构建（最贴近线上）
    fetch-texlab.mjs      下载/校验 texlab 5.26.0 到 src-tauri/binaries
    sync-upstream.ps1     下载两个上游仓库的快照
  build/                生成 web/ 与发布产物
    build-ui.mjs          把 desktop 的适配层打进 web/dist/web.js
    brand-web.mjs         注入 FasTex 品牌与桌面壳（desktop/chrome/、desktop/panels/、desktop/shared/）
    vendor-mathlive.mjs   把 MathLive 拷进 web/vendor/mathlive/
    build-web-wsl.sh      在 WSL/Linux 从源码构建 build/web
    release.mjs           组装 dist/（exe、安装包、便携 zip、SHA256SUMS）
  check/                验证
    verify-app.mjs        通过 CDP 端到端检查运行中的窗口（默认只读；--typeset 另验排版）
    verify-texlab.mjs     直接用 LSP 验证 texlab 的诊断/补全/定义
    probe-cdp.mjs         临时的 CDP 探针
  start-debug.cmd       带调试端口启动 dist/FasTex.exe（沙箱内测试用）
.github/workflows/      从源码构建 web + 桌面 UI + 在 Windows 出 exe
```

## 本地构建（Windows）

前置：Node 20+、Rust（MSVC toolchain）、WebView2 Runtime（Win10/11 一般已有）。

```powershell
npm install

# 1) 上游源码快照（用于 TeX 树、字体、shims 和后续源码构建）
npm run sync

# 2a) 快速组装：VSIX 的引擎/格式/TeX 树 + demo 的页面和 UI bundle
npm run assemble

# 2b) 或者：从线上 demo 镜像完整构建（更接近线上，但 Cloudflare 可能很慢）
# npm run mirror

# 2c) 如果 2b 没自动做：把桌面平台层打进 UI bundle
# npm run build:ui

# 3) 构建（prebuild 会自动下载/校验 texlab 到 src-tauri/binaries）
npm run build

# 只下载/更新 texlab（已存在时是 no-op）
# npm run fetch:texlab
# 离线/镜像：$env:FASTEX_TEXLAB="C:\path\to\texlab.exe"; npm run fetch:texlab

# 改了 desktop/fastex-icon.png 时，重新生成 src-tauri/icons
# npx tauri icon desktop/brand/fastex-icon.png
```

产物：

- `src-tauri/target/release/FasTex.exe`（约 108 MB，`web/` 已嵌入）
- `src-tauri/target/release/bin/texlab.exe`（约 15 MB，语言服务；位于与 FasTex.exe 同级的 `bin/` 子目录）
- `src-tauri/target/release/bundle/nsis/FasTex_0.3.0_x64-setup.exe`（约 54 MB，包含 texlab 和声明）
- 本次已复制到 `dist/`：
  - `dist/FasTex.exe` + `dist/bin/texlab.exe`（目录中可直接运行）
  - `dist/FasTex-portable.zip`（推荐的分发方式）
  - `dist/FasTex_0.3.0_x64-setup.exe`
  - `dist/SHA256SUMS.txt`

> `web/` 被 `.gitignore` 忽略。CI 会从源码构建它，所以仓库本身不需要提交这 100 MB。
>
> `npm run assemble` 用的是 VS Code 扩展包（1.0.4）里的引擎/格式/TeX 树，页面和三个 UI bundle 来自 demo；两者同属 1.0.4，页面的 `frame`/`text`/编辑重建已验证。若要求“引擎构建 hash 与线上 demo 完全一致”，用 `npm run mirror` 或 CI 的源码构建。

## 验证

应用内置了 WebView2 远程调试入口（只在设置了环境变量时）：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9334"
.\src-tauri\target\release\FasTex.exe
node scripts/check/verify-app.mjs 9334
```

检查项（默认只读，共 32 项）：

- 标题栏与编辑器已挂载；七个菜单及每项与 `desktop/chrome/menus.json` 完全一致
- `/api/` 只服务页面自身：页面自己的请求得 200，带别的站点 `Origin` 的请求得 403
- 表格设计器的三个拆分模块：CSV（含引号内逗号）、LaTeX 回读、列格式、数字格式、代码高亮
- 表格页签：3×3 网格、输出选项面板、说明板块 8 节；选项面板改 Booktabs 会重写规则、折叠时给出摘要
- 单元格边框是 1px（与站点一致），且实线覆盖处不再叠加网格的虚线
- 表格对话框（新建 / 粘贴）能打开并取消，查找替换能打开、搜索、关闭
- 表格菜单栏绘制的每一项与 `menus.js` 的结构一致，且每个动作名都有处理函数、没有多余处理函数
- 最近表格能恢复：预置一条记录后，尺寸、文本与 booktabs 样式（`\toprule`）都生效
- 每个页签由各自的模块注册（标题栏不列举页面）
- 偏好设置：帮助 → 偏好设置… 打开左右两栏的模态框，左栏“通用”，右栏引擎可选并写回配置，
  Esc 关闭；测试后恢复原值
- 偏好设置里的项目保存位置：行内“更改…”可用，且该接口只接受 POST（GET 得 405，避免自动测试弹出原生目录框）
- 源码与 PDF 之间的分界：位于两者之间，方向键可改变两边宽度，双击恢复 45%
- 参考资源页签：`panels/refs/useful.html` 载入 28 张卡片（含 MolDraw）
- 无未捕获异常

加 `--typeset` 还会插入一个标记词并核对 `frame.text`（会改动当前文档，默认不跑）。

## 菜单栏

标题栏菜单由页面绘制（`desktop/chrome/menus.json` 是唯一定义，`src-tauri/build.rs` 校验它和 `src/menu.rs` 一一对应）：

| 菜单 | 项目 | 功能 |
|---|---|---|
| **文件** | 新建 | 新建一个空白 `main.tex` 项目 |
| | 打开项目文件夹… | 选择一个 LaTeX 项目文件夹，导入到 `Documents\FasTex\projects` 并打开 |
| | 打开 .tex 文件… | 选择一个 `.tex` 文件，复制成新项目并打开 |
| | 保存 | 立即把当前项目保存到磁盘 |
| | 另存为… | 把当前编辑器里的 `.tex` 保存为选择的 `.tex` 文件（原项目不变） |
| | 退出 | 关闭应用 |
| **插入** | 图像 | 在光标处插入 `\includegraphics[width=0.8\linewidth]{}` |
| **工具** | 打开项目文件夹 | 在资源管理器中打开项目根目录 |
| | 重新加载界面 | 刷新 WebView |
| | LaTeX 智能提示（texlab） | 开关语言服务；设置保存在偏好里 |
| | 清除宏包缓存… | 清空 IndexedDB 的 Shelf/core 缓存 |
| | 参考资源 | 打开“参考资源”页签（内置的 `desktop/panels/refs/useful.html`：常用 LaTeX 网址收藏，链接用默认浏览器打开） |
| **公式** | 插入行内公式 / 行间公式 / equation 环境 / 分式 / 根式 | 在 CodeMirror 光标处插入对应 LaTeX |
| **MathLive** | 打开公式编辑器 | 切到 MathLive 标签页（见下） |
| **帮助** | 偏好设置… | 打开设置面板：左栏“通用”，右侧可设置新建文档的默认 LaTeX 引擎与项目保存位置 |
| | 关于 FasTex / demo.phitex.org / 文档 | 打开信息或网页 |

- 菜单是 Rust 侧的 `tauri::menu` 原生菜单；
- 页面侧通过 `window.phitexDesktop` 暴露 `newProject` / `save` / `openProject` / `insert` / `clearCache`；
- `scripts/build/build-ui.mjs` 会把 `desktop/patches/main-bridge.txt` 和 `desktop/patches/editor-insert.txt` 插入上游源码，所以 `npm run sync` 后重新构建不会丢菜单桥。

## 源码与 PDF 的分界

编辑器与右侧 PDF 之间有一条可拖动的分界（`desktop/chrome/split.js`），不改上游源码：

- 左右拖拽改变两边宽度，双击恢复默认 45 / 55；分界获得焦点后也可用 ←/→（Shift 加大步长）调整；
- 比例存在页面的 localStorage（`fastex.split`），下次打开窗口沿用；两边都保底一个可读宽度（源码 220px、PDF 260px）；
- 窗口窄于 760px 时页面本身改为上下排列，分界自动隐藏，宽度回到页面的默认规则。

## 标签页与 MathLive 公式编辑器

窗口顶部有三个标签：**编辑器**（默认）、**表格** 和 **MathLive 公式**。菜单 `表格 → 设计表格` 切到表格页，`MathLive → 打开公式编辑器` 切到公式页。

- MathLive（<https://github.com/arnog/mathlive>，MIT）离线内置在 `web/vendor/mathlive/`，断网可用；
- 编辑器里输入公式时，下方实时显示对应的 LaTeX；
- 「插入到光标处」（或 `Ctrl+Enter`）把 LaTeX 插到 CodeMirror 上次的光标位置，并自动切回编辑器看排版结果；
- 「复制 LaTeX」把公式复制到剪贴板。

实现位置：`scripts/build/vendor-mathlive.mjs` 负责拷贝资源，`desktop/panels/mathlive/mathlive.js` 是公式编辑页（`scripts/build/brand-web.mjs` 会把它和标签栏样式注入 `web/index.html`）。

## LaTeX 表格设计器

菜单 `表格 → 设计表格` 打开，界面参照 <https://www.tablesgenerator.com/latex_tables> 的表格页，功能只保留 **LaTeX 表格生成**，全部离线。

- 顶部菜单：文件 / 编辑 / 表格 / 列 / 行 / 单元格 / 帮助；下方是图标工具栏；
- 网格支持拖选、Shift 扩选、Tab/Enter 换格、从 Excel 粘贴（Tab/换行自动扩表）；
- 列头、行头可点击整列/整行，右键弹出对应菜单；
- 合并/拆分单元格（`\multicolumn` / `\multirow`），逐单元格水平对齐与垂直对齐；
- 单元格编辑器支持 `\textbf{}` / `\textit{}` / `\underline{}`（Ctrl+B/I/U）；
- 输出选项：表格样式（标准 / booktabs / 无边框）、标题位置、居中、landscape、跨双栏、字号、行高、列间距、完整文档、转义特殊字符、代码排版；
- 输出区可复制，或插入到编辑器光标处；也可导出 `table.tex`。

源码在 `desktop/panels/tables/`，按职责分文件：

数据与行为分开：`state.js` 是唯一可变状态（`model` 网格、`opts` 选项），
其余模块只导出函数；需要改网格的模块通过参数拿到操作（如 `applyParsed`、
`setSelection`），不自己实现。

| 文件 | 职责 |
|---|---|
| `state.js` | 共享状态：`model`（网格）、`opts`（输出选项），均原地修改 |
| `table-model.js` | 纯函数生成器（可单独 `node --test` 式调用） |
| `latex-tables.js` | 页面：网格渲染、选区、编辑、动作、菜单接线、工具栏、启动 |
| `menus.js` | 菜单结构（标签、图标、顺序、快捷键）与解析器；只认动作名 |
| `options.js` | 输出选项面板（`createOptions({el, ownerCell, record, render, updateCode})`） |
| `find.js` | 查找替换（`createFindReplace({el, cellAt, setSelection, record, render, say})`） |
| `dialogs.js` | 新建 / 粘贴 / 导入 LaTeX / 导入 CSV-Excel / 快速帮助（`createDialogs({...})`） |
| `files.js` | 自动保存、最近表格、CSV 导出（`createFiles({say, download, ...})`） |
| `parse.js` | CSV / LaTeX 回读 |
| `xlsx-import.js` | `.xlsx` / `.xlsm` 工作簿读取（自带 unzip + XML 扫描） |
| `number-format.js` | 数字格式 |
| `highlight.js` | 代码高亮 |
| `guide.js` | 说明板块（`createGuide({el})`） |
| `links.js` | 打开站内链接（`openSitePage`） |
| `latex-tables.css`、`assets/` | 样式、图标字体与精灵 |

图标来自 <https://www.tablesgenerator.com> 使用的 Font Awesome 3.2.1 webfont（SIL OFL 1.1），以及同站的两个 SVG 精灵（合并/拆分单元格）。`scripts/build/brand-web.mjs` 会把 `desktop/panels/tables/` 整个复制进 `web/panels/tables/`，并按 `assets/icon-glyphs.json` 生成 `icons.css`。

## LaTeX 语言服务（texlab）

- 内置 **texlab 5.26.0**，打包为 `bin/texlab.exe`（与 FasTex.exe 同级的子目录），以 sidecar 方式运行，每个项目一个进程；
- 能力：语法/引用诊断、命令/环境/宏包补全、`\ref`/`\cite` 补全、悬停、同文件跳转；
- **不需要安装 TeX 发行版**：编译和 PDF 预览仍然由 PhiTeX 的 WASM 引擎完成；
- texlab 的 `latexmk` 构建、chktex、正向/反向搜索默认关闭（这些才需要本机 TeX）；
- 悬停文档依赖命令/宏包资料；没有 TeX 时可能为空，属于预期情况；
- 跨文件跳转/重命名尚未接入（下一步）；
- 可在 **工具 → LaTeX 智能提示（texlab）** 开关；偏好保存在
  `%APPDATA%\org.fastex.desktop\preferences.json`；
- 日志：`%LOCALAPPDATA%\org.fastex.desktop\logs\texlab.log`。

实现方式：

```text
页面 CodeMirror 6 + @codemirror/lsp-client
        │  ws://127.0.0.1:<随机端口>/lsp?token=…
Rust src/lsp.rs（token/Origin 校验、LSP 帧解析、进程管理）
        │  stdio
bin/texlab.exe（与 FasTex.exe 同级的 bin/ 子目录；旧版同目录布局仍兼容）
```

- texlab 以 GPL-3.0 分发；FasTex 是 AGPL-3.0，二者兼容。安装包内附
  `resources/GPL-3.0.txt`、`resources/THIRD_PARTY_NOTICES.md`，源码地址见声明；
- 验证语言服务本身（不启动窗口）：

```powershell
npm run verify:texlab
```


## pdfLaTeX + ctex（CJK.enc 已知问题）

旧版 PhiTeX 的 WASM host 把 `\input CJK.enc` 按字体编码格式（`enc`）查找，而它实际在
`tex/latex/cjk/texinput/CJK.enc`（TeX 的 `tex` 格式）里，于是报：

```text
I can't find file (.../CJK.sty, line 544, ...)
```

这不是文档源码的问题。修复在 `patches/phitex-cjk-enc.patch`：

- `Host::locate` 用于 TeX 自己的 `\input`/`\openin`，固定走 `tex` 格式；
- 新增 `Host::locate_font`，字体侧仍按扩展名选择 TFM/VF/map/enc；
- `relocate` 按 finder key（`FONT_KEY`）区分两者。

CI 的 `web` job 在构建引擎前会自动应用该 patch。0.2.1 的 `web` 已用补丁重建了
**core + formats**，pdfLaTeX 下不再报 `CJK.enc`；随后若提示 `fandol`/`unisong30`
字体缺失，那是 pdfTeX 无法使用 OpenType Fandol 字体（或缺少 CJK 位图字体），改用：

```latex
\usepackage[UTF8,fontset=fandol]{ctex}
```

并选择 **XeLaTeX**，即可正常排版中文。

## 项目在磁盘上

项目不再存 IndexedDB，而是：

```text
%USERPROFILE%\Documents\FasTex\projects\<项目 id>\
  project.json              name/main/engine/updated，以及文件清单
  main.tex                  ← 真正的 .tex 文件，可直接用别的编辑器改
  phitex-logo.pdf           ← 二进制文件（图片、PDF）原样保存
  .phitex\versions\<at>.json  ← Compare 用的版本快照
```

- 可用 `FASTEX_PROJECTS_DIR`（兼容旧的 `PHITEX_PROJECTS_DIR`）改根目录（默认 `%USERPROFILE%\Documents\FasTex`）；
- 也可在 **帮助 → 偏好设置…** 中更改项目保存位置：任何一个文件夹都可以选，空目录直接作为项目根，已有内容的文件夹会使用其中的 `projects` 子目录（不动它自己的文件）；更改只写入偏好、不移动磁盘上的现有项目，重启应用后生效（旧位置的项目可用文件菜单的“打开项目…”重新打开，会复制到新位置）；偏好保存在 `%APPDATA%\org.fastex.desktop\preferences.json`；
- 同一面板的“通用”里可设置新建文档的默认引擎（Auto / pdfLaTeX / XeLaTeX），只影响之后新建或导入的文档，当前文档的引擎仍在编辑器工具栏切换；
- `project.json` 只是元数据；`.tex`/图片以磁盘文件为准，外部编辑后重启应用会读回；
- 删除项目会删除整个项目目录；
- 宏包缓存、core 状态仍在 IndexedDB（`%LOCALAPPDATA%\org.fastex.desktop`），清 WebView2 数据只丢缓存，不丢项目；
- 旧的 IndexedDB 项目**不会自动迁移**；需要的话先在旧版本导出 ZIP，再导入。

实现方式：`desktop/patches/web-platform.ts` 只替换 `platform().kv` 中 `web.projects` / `web.versions` 两处，`store.ts` 和 demo UI 不改；Rust 的 `store.rs` 通过本地 `/api/store` 读写磁盘。

## 持续跟进上游

本项目的原则：**不 fork、不 vendoring**。

- `npm run sync` 下载 `accl-kaust/PhiTeX` 与 `accl-kaust/PhiTeX-frontends` 的 `main` 快照到 `upstream/`；
- `.github/workflows/build.yml` 每周/手动运行：
  1. Ubuntu：按上游 `deploy-demo.yml` 的方式构建 `build/web`（Rust→WASM、formats、Shelf、minted），再运行 `scripts/build/build-ui.mjs` 把磁盘项目适配层打进去；
  2. Windows：把 `build/web` 放进 `web/`，运行 `npm run build`，上传 exe。
- 上游 UI/引擎更新 **不需要合并代码**，下一次构建自动带上；
- 需要稳定发版时，把 `.github/workflows/build.yml` 里 `actions/checkout` 的 `ref: main` 固定到 tag/commit。

本地 `npm run assemble` 会自动运行 `build-ui`（如果 `upstream/PhiTeX-frontends` 存在）；`npm run mirror` 是纯线上快照，之后要再跑一次：

```powershell
npm run mirror
npm run build:ui
npm run build
```

源码构建走 CI 或 WSL：

```bash
# WSL/Ubuntu，先 npm run sync
wsl bash scripts/build/build-web-wsl.sh
npm run build:ui
npm run build
```

## 为什么需要本地服务器

`demo.phitex.org` 的 `core.wasm` 是 `wasm32-wasip1-threads`，需要：

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

`tauri://` / `file://` 不带这些头。`server.rs` 在 `127.0.0.1:17817` 提供 `web/`，并设置头；页面因此 `crossOriginIsolated === true`。

端口被占用时会尝试 `17818..17827`；固定端口是为了 IndexedDB 的 origin 稳定，正常情况下不会换。

## 已知事项

- 首次编译某个引擎/宏包时仍需联网从 Shelf 拉取；之后缓存。清空 WebView2 数据只丢缓存，项目在 `Documents\FasTex`。
- 页面里的“下载 ZIP/PDF”、上传 ZIP、打印依赖 WebView2 的默认行为；`on_download` 对 `blob:` 下载保留 WebView2 的默认命名，对 http(s) 下载保存到 `Downloads`。
- 本项目按 **AGPL-3.0-only** 分发（因为它包含/链接 AGPL 的 PhiTeX 构建）；保留上游 `LICENSE`/`NOTICE`。
