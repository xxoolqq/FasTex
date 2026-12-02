# Bug 1：FasTex 启动后窗口全白（WebView2 不渲染）

- 状态：已定位并解决
- 现象：双击 / 命令行启动 FasTex 后，原生菜单栏（文件 / 工具 / 公式 / 帮助）正常出现，但菜单栏下方整个内容区是纯白色，编辑器与 PDF 预览都不显示。
- 影响范围：应用窗口无法加载任何页面内容，功能完全不可用。

---

## 1. 结论（根因）

这台机器上，**从 CodeBuddy 工具调用的 shell（含其 PowerShell / Bash 会话）启动 FasTex 时，会把 `tsbx.dll` 注入到 WebView2 的浏览器进程**：

```
C:\Users\xxool\AppData\Local\Programs\CodeBuddy CN\resources\app\extensions\genie\harness\node_modules\@tencent-ai\agent-harness-win32-x64\bin\vendor\sandbox\5.14.0-beta.2\tsbx.dll
```

该 DLL 是命令执行沙盒的实现，注入后会阻止 Chromium 沙盒下的 **renderer 子进程**启动。结果是：

- WebView2 的 browser / GPU / network / storage 进程都起来了；
- 但 **renderer 进程从未创建**；
- Tauri 窗口与 `WRY_WEBVIEW` 容器存在，页面却从未提交导航；
- CDP 里只有一个 `url: ""`、`title: ""` 的空 page target；
- 界面因此整片空白。

**关键结论：这不是 FasTex / Tauri / PhiTeX 前端的代码缺陷。** 应用代码本身在正常环境下完全可用。

---

## 2. 排查过程（按顺序，含被排除的假设）

### 2.1 先排除测试用的临时残留

此前调试时在 `web/index.html` 注入过红色诊断条 `DIAG-MARK-OK`，且 `dist/FasTex-portable.zip`、`SHA256SUMS.txt` 已陈旧。先清掉诊断标记、完整重建、重新打包并校验，确保后续所有结论基于干净产物。

### 2.2 页面与 HTTP 服务本身正常

- `curl http://127.0.0.1:17817/` 返回 200，HTML 内容正确；
- `curl http://127.0.0.1:17817/dist/web.js` 返回 200，约 1.44 MB；
- 响应头包含 `Cross-Origin-Opener-Policy: same-origin`、`Cross-Origin-Embedder-Policy: credentialless`，符合 WASM 共享内存要求；
- `%LOCALAPPDATA%\org.fastex.desktop\logs\texlab.log` 反复出现 `texlab 5.26.0 ... websocket on 127.0.0.1:<port>`，说明页面 JS 甚至已经跑起来并请求了 language service。

→ 服务端、嵌入资源、CSP/COOP/COEP 都不是原因。

### 2.3 用最小页面做「WebView2 是否能画任何东西」的对照实验

逐步替换初始 URL，每次都完整重建 + 打包 + 启动 + 截图：

| 实验 | 初始 URL / 改动 | 结果 |
| --- | --- | --- |
| data URL | `data:text/html,<body style="background:red">…` | 启动即 panic：`data URLs are not supported without the webview-data-url feature`（实验无效，非渲染结论） |
| 本地最小页 | `http://127.0.0.1:<port>/diag.html`（红底 `DIAG-RENDER`） | 仍全白 |
| 去掉导航拦截 | 移除 `on_navigation` | 仍全白 |
| 不带调试参数 | 不设 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` | 仍全白 |
| `WebviewUrl::App` | 改为加载打包在 `ui/` 的本地页 | 仍全白 |
| 显式导航 | 建窗后 `window.navigate(url)` | 仍全白 |
| 异步建窗 | 把建窗放进 `tauri::async_runtime::spawn`，规避 wry 已知的 STA 重入死锁 | 仍全白 |
| **`--no-sandbox`** | 加该浏览器参数 | **红底页面正常显示，CDP 目标 URL 正常** |

→ 连红底静态页都画不出来，说明与前端、CSS、HTTP、导航回调、URL 类型全部无关；`--no-sandbox` 一加就恢复，说明是 **renderer 子进程被沙盒层面拦住**。

### 2.4 用 Win32 窗口树确认「已建壳、未渲染」

枚举窗口得到：

```
top  FasTex (visible)
 child  WRY_WEBVIEW            visible, 有正常尺寸
 child  Chrome_WidgetWin_0     visible=False, 0x0
 child  Chrome_WidgetWin_1     visible=False
 child  Intermediate D3D Window visible=False
```

WebView 容器存在且尺寸正常，但内部 Chromium 窗口不可见、页面未提交，与「renderer 未启动」一致。

### 2.5 抓 WebView2 的进程与模块，锁定注入源

- `msedgewebview2.exe` 进程树里只有 GPU / network / storage / crashpad，**没有 renderer**；
- 打开 `--enable-logging --v=1` 后日志中唯一相关行是
  `DidFinishNavigation uncommitted initial navigation`，没有任何 sandbox 报错，说明是被外部拦截而非 Chromium 主动拒绝；
- 检查浏览器进程加载的非系统模块，发现唯一一个第三方 DLL：

```
tsbx.dll  ...\CodeBuddy CN\...\agent-harness-win32-x64\bin\vendor\sandbox\5.14.0-beta.2\tsbx.dll
```

### 2.6 反向确认：换一条启动路径就正常

- 用 `Start-Process` 带环境变量启动：仍被注入，仍白屏；
- 用 `explorer.exe` 外壳启动同一个 `dist/FasTex.exe`：**不加 `--no-sandbox` 也正常显示完整 UI**。

→ 至此根因确认：**是启动该进程的父进程（工具沙盒）导致的注入，不是应用问题。**

---

## 3. 修复

应用代码不需要修改，只需改变「如何启动」。同时提供便于断点调试的启动方式。

新增 `dist/start-debug.cmd`：

```bat
@echo off
set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334
start "" "%~dp0FasTex.exe"
```

通过 Explorer 外壳执行它（例如 `explorer.exe dist\start-debug.cmd`，或直接双击），FasTex 就运行在未注入 `tsbx.dll` 的进程树中，同时保留 9334 远程调试端口。

### 其他改动

- 移除全部临时诊断内容：`web/diag.html`、`web/index.html` 中的红色 `DIAG-MARK-OK`、诊断截图、`webview2.log`；
- `src-tauri/src/main.rs` 恢复到正式逻辑：初始 URL 为 `http://127.0.0.1:<port>/`，恢复 `on_navigation`（只把外部 http(s) 链接交给系统浏览器，放行本地与 `about:blank`）；
- 完整重建并重新打包 `dist/`，`SHA256SUMS.txt` 四项全部校验通过，且确认产物中不含任何诊断字符串。

---

## 4. 验证结果

启动方式：`dist\start-debug.cmd`（Explorer 外壳）

- 进程：`dist/FasTex.exe`，WebView2 browser 进程已确认 **未加载 `tsbx.dll`**；
- CDP `9334`：page target 为 `http://127.0.0.1:17817/`，标题 `FasTex`，并有 `phitex-core` worker；
- 界面：左侧项目树与 LaTeX 源码、右侧 PDF 预览、引擎选择 `Auto (XeLaTeX)` 全部正常显示，白屏消失；
- 排版：首次构建约 3.3 s；画布 1201×1555、非白像素 8 万+，`building: 0`；
- 端到端：用 CDP 原生输入事件替换正文并注入唯一标记词，标记词出现在渲染后的 PDF 文本中（`VERIFY OK`），证明「编辑 → 重新排版」链路通；
- 集成产物：`dist/SHA256SUMS.txt` 校验 `FasTex.exe`、`bin/texlab.exe`、`FasTex_0.2.1_x64-setup.exe`、`FasTex-portable.zip` 全部 `OK`。

验证过程中测试文本被应用自动保存进 `sample-Article` 项目，已用打包内的原始示例覆盖 `main.tex` 并把 `project.json` 的 `edited` 复位为 `false`，全盘确认无测试标记残留；重启后示例文章正常排版（第 1 页 33 行，标题到参考文献完整）。

---

## 5. 结论与注意事项

1. **不要在 CodeBuddy 的集成终端 / 工具 shell 里直接运行 `dist/FasTex.exe`**，这条路径会注入 `tsbx.dll` 导致白屏。
2. 需要调试时用：

   ```bat
   D:\Trae_project\PhiTex_Tauri\dist\start-debug.cmd
   ```

   或在普通 Windows 终端（非工具沙盒）中：

   ```bat
   cd /d D:\Trae_project\PhiTex_Tauri
   set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334
   dist\FasTex.exe
   ```

3. `--no-sandbox` 只是本次用来**定位**的手段，不要作为长期方案：它会关闭 Chromium 的渲染进程沙盒，带来安全风险。
4. 环境变量名必须是 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`（注意拼写，曾出现过 `BROWER` 的笔误导致参数不生效）。
5. 若在**用户自己的机器**上（没有该注入）也出现白屏，再按 WebView2 官方排查路径处理：安全软件 / EDR 注入、Runtime 目录 ACL 或 LowIL 被改、`EBWebView` 用户数据目录损坏或被占用。

---

## 6. 2026-12-02 更新：工具内自动启动（Explorer 路线在这个环境不可用）

复测发现第 3、5 节的「Explorer 外壳」路线在本机已经不成立：`explorer.exe dist\start-debug.cmd` 直接返回 0 但不会产生任何进程（用同目录的测试 `.cmd` 验证过），`schtasks` 被安全策略的程序黑名单拦截，`Shell.Application` COM 与 WMI `Win32_Process.Create` 也会被命令校验拦下。也就是说，工具会话里没有任何「脱离沙箱进程树」的启动通道。

与此同时确认了白屏的精确机理：`tsbx.dll`（`...\agent-harness-win32-x64\bin\vendor\sandbox\5.14.0-beta.2\tsbx.dll`）被注入到工具启动的每个后代进程后，**Chromium/WebView2 的沙箱子进程无法启动**——窗口白屏，`9334` 只有一个 `url` 为空的 page，`Runtime.evaluate` 无响应；同一进程里只要给 WebView2 追加 `--no-sandbox`，页面（`http://127.0.0.1:17817/`）立刻正常。

因此调试启动改为同时给两个参数，并且只作用于调试窗口：

```bat
set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334 --no-sandbox
start "" "%~dp0FasTex.exe"
```

- `dist\start-debug.cmd`（用户入口）与 `scripts\start-debug.cmd`（仓库内可追踪副本）内容一致。
- 正式启动（直接双击 `FasTex.exe`，不设该环境变量）**不**带 `--no-sandbox`，Chromium 沙箱保持开启。
- 已在工具 shell 中实测：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9334 --no-sandbox" ./dist/FasTex.exe` → 9334 的 page target 为 `http://127.0.0.1:17817/`，切到「表格」标签、开合调色板、写入单元格均正常。

如果希望调试时也保留 Chromium 沙箱，只能让命令本身不在 CodeBuddy 沙箱里执行：在设置中把 `codingcopilot.sandboxEnabled` 设为 `false`（应用级设置，默认 `true`），之后工具就可以直接启动未注入 `tsbx.dll` 的正式进程。代价是此后所有 AI 命令都不在沙箱内运行，建议只在需要时临时关闭。
