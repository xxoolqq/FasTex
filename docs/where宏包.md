# 宏包管理：本地没有的宏包会从哪里下载？

## 问题

本项目的宏包是如何管理的？比如用户引入了一个新宏包，本地没有，会从远程下载吗？如果下载，是从哪里下载的？

## 回答

结论：会自动从远程下载，来源是 PhiTeX 项目自建的宏包服务器 Shelf（不是 CTAN 或 TeX Live 镜像站），下载后缓存在本机。

### 查找顺序

编译时引擎每要一个文件（如 `tikz.sty`），按以下顺序查找（`upstream/PhiTeX-frontends/common/src/shelf.ts` 的 `resolve()`）：

1. **引擎内核自带**：格式文件、Computer Modern 等 Type 1 字体、`pdftex.map`，不下载。
2. **安装包内置的 `web/texmf/`**：LaTeX 内核和基础宏包共 741 个文件、28 个包（latex、l3kernel、graphics、tools、hyperref、amsmath、geometry、booktabs、longtable、tabularx、caption 等）。
3. **本机缓存**：之前下载过的宏包，直接读，不发请求。
4. **远程 Shelf**：前三处都没有时，按索引找到该文件所属的“包”并整包下载。一个 `.sty` 会连同它读取的 `.def/.cfg/.fd` 一起下载。

用索引抽查：`tikz`、`ctex`、`siunitx`、`babel`、`mathtools`、`fontspec` 都不在内置列表里，首次使用要联网下载。

### 从哪里下载

- 主地址：`https://v1.shelf.phitex.org/tl2026/`
- 备用地址（Cloudflare Pages）：`https://shelf-phitex-v1.pages.dev/tl2026/`
- 每次会话先向两个地址各发一个小请求（`release.json`），谁先响应就用谁，连不上再换另一个。
- 单个包的 URL 形如 `h/<包id>.pack`（gzip），例如 `tikz.sty` 对应 `h/pgf.cold-cb41c6c6e47c.pack`。
- 内容是 TeX Live 2026（`tl2026.9`，共 7159 个包）的原样文件。每个包下载后校验 SHA-256 和大小，不匹配就不使用。
- 实测两个地址都能访问，返回的 `release.json` 一致（版本 `tl2026.9`）。

### 缓存

- 下载的包存在 WebView2 的 IndexedDB 里（README 记录的数据目录是 `%LOCALAPPDATA%\org.fastex.desktop`）。
- 上限默认 300 MB，超出后按“最久未使用”淘汰，不会淘汰当前文档正在用的包。
- 菜单“工具 → 清除宏包缓存…”会清空这些包。
- 名字到包的索引随安装包内置一份，每天最多联网检查一次新版本，有新版本就更新索引。

### 断网时

- 已缓存或内置的宏包可以正常使用。
- 没缓存的宏包会下载失败，界面宏包面板里显示 `could not be fetched`，编译在缺文件处停止。

### 两点风险

- 两个地址都走 Cloudflare，目前没有国内镜像或自建镜像。如果用户网络访问不了这两个域名，未内置的宏包就用不了。
- 哈希校验绑定官方包表，不能简单地把下载地址换成别的镜像，除非镜像提供完全相同的包文件。

### 可选的后续改进

- 增加“自定义 Shelf 地址”。
- 在安装包里多内置一批常用宏包（如 `tikz`、`ctex`、`siunitx`）。

### 相关源码

| 文件 | 作用 |
| --- | --- |
| `upstream/PhiTeX-frontends/common/src/shelf.ts` | Shelf 地址、包下载与校验、`resolve()` 查找顺序 |
| `upstream/PhiTeX-frontends/common/src/resolve.ts` | 索引：文件名 → texmf 路径 → 包及其依赖 |
| `upstream/PhiTeX-frontends/common/src/packstore.ts` | 本机缓存（IndexedDB）、300 MB 上限、淘汰 |
| `upstream/PhiTeX-frontends/common/src/release.ts` | 每日检查新版本索引 |
| `upstream/PhiTeX-frontends/common/src/prefetch.ts` | 后台预取常用包 |
| `web/shelf-release.json`、`web/shelf-index.tsv.gzdata`、`web/shelf-packs.tsv.gzdata` | 内置的索引与包表（tl2026.9） |
| `web/texmf/`、`web/texmf/MANIFEST.tsv` | 内置的 LaTeX 内核与基础宏包清单 |
