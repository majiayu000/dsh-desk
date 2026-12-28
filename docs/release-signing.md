# 发布签名与完整性门禁

生产 Release 只由 `.github/workflows/release.yml` 从版本标签触发。工作流先检查 `v<package.version>` 一致性和 updater 密钥。macOS 仍要求完整 Developer ID 与公证材料；Windows Alpha 允许在没有 Authenticode 证书时生成明确标记的未签名安装包。

## 自动更新签名

Tauri updater 使用一套独立于 Apple Developer ID 和 Windows Authenticode 的 minisign 密钥。公钥固定在 `src-tauri/tauri.conf.json`；对应私钥必须同时保留在安全备份和 GitHub Actions Secrets 中。丢失私钥或密码后，已经安装的客户端无法信任使用新密钥签署的更新。

- `TAURI_SIGNING_PRIVATE_KEY`：updater 私钥完整内容
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：私钥密码

当前维护机的加密私钥位于 `/Users/apple/.tauri/dsh-desk.key`，密码保存在 macOS Keychain 的 `dsh-desk-tauri-updater` service 下。私钥和密码都不得提交到仓库、Release asset、日志或工单。

正式构建会先用私钥签署测试载荷，并以配置中的公钥验证，密钥不匹配会在打包前失败。源代码和发布契约只完整验证一次；通过后 macOS、Windows、Linux 并行生成平台更新包与 `.sig`，各自上传不可变的 workflow artifact，不直接修改 GitHub Release。最后一个受 `production` environment 保护的任务下载全部平台产物，集中生成并验证 `latest.json`，再一次性公开完整 Release。这样既不会发生并发覆盖，也不会为每个平台重复整套测试。客户端只访问 HTTPS 地址：

```text
https://raw.githubusercontent.com/majiayu000/dsh-desk/update-channel-alpha/latest.json
```

平台产物暂存时，每个 updater 包与其 `.sig` 必须在同一目录，签名文件名必须是包的原始文件名加 `.sig`。如果发现孤立的签名文件，暂存会在复制前失败；请清理旧构建产物、重新构建匹配的一对文件后再运行。

暂存会先检查整批目标文件是否已存在，以及校验和文件能否对应到本次安装包。发现这些输入问题时不会写入本批文件；修正输入或移走冲突文件后，可在同一输出目录重试。磁盘写入中断不属于该保证，重试前请检查输出目录。

发布 Release 后，独立工作流会验证所有平台资产、安装器类型和 minisign 签名，再以带旧 SHA 的 GitHub Contents API 请求更新 channel 分支。alpha/beta 使用 `update-channel-alpha`，稳定版使用 `update-channel-stable`；draft 不会进入任何客户端通道，旧版本也不能覆盖新版本。

可手动运行 `Update-capable unsigned preview` 工作流验证完整更新链路。它生成三平台未做系统身份签名的安装包，但 updater 包仍使用同一套 minisign 私钥签名；版本化资产发布到 `preview-v<version>`，通过校验的 `latest.json` 才会替换 `preview-channel`。该通道与正式 `releases/latest` 完全隔离。首次运行只建立当前版本基线；将三个版本文件同步递增后再次运行，旧预览版才能实际收到升级。

预览通道只上传一个 `latest.json`。[`softprops/action-gh-release` v3.1.0](https://github.com/softprops/action-gh-release/releases/tag/v3.1.0) 会先删除旧附件，再上传新文件。如果发布中断，重跑前先检查 `preview-channel` 的附件是否完整，避免并发发布。

这类预览只用于测试：macOS 仍可能触发 Gatekeeper，Windows 仍可能显示 SmartScreen 警告。没有系统证书不影响 updater 对包内容做签名校验，但不能证明发行者的 Apple/Microsoft 身份。

桌面端在生产构建启动后检查一次，也可以从应用菜单选择“检查更新…”。用户确认后才下载；签名验证通过后先停止内置 Harness runtime，再安装完整桌面包并重启。WebView capability 不包含 updater 权限。

## macOS Secrets

- `APPLE_CERTIFICATE`：Developer ID Application `.p12` 的 Base64 内容
- `APPLE_CERTIFICATE_PASSWORD`
- `APPLE_SIGNING_IDENTITY`
- `APPLE_API_KEY_CONTENT`：App Store Connect `.p8` 的 Base64 内容
- `APPLE_API_KEY`
- `APPLE_API_ISSUER`

Tauri 使用 Hardened Runtime 完成签名并先提交 `.app` 公证。DMG 生成后，发布链会再次提交 DMG 公证并 staple ticket；只有公证后的文件才会进入平台 workflow artifact 和最终 Release。发布前还必须在干净 Mac 上人工验证 Gatekeeper、签名链、公证 ticket 与内置 Node runtime；CI 成功不能替代首次实机门禁。

离线 runtime 中的 Node、ripgrep、原生 `.node` 模块和动态库都属于 Apple 公证检查范围。正式构建在 Tauri 封装前扫描所有 Mach-O：保留已有 Developer ID Application 签名，并用当前发行身份补签其余原生代码。封装后再次验证每个 Mach-O 的签名 Authority、应用公证 ticket、DMG 签名和 Gatekeeper；任一项缺失都会阻止 Release。

本地正式构建也可以把 `.p8` 路径放入 `APPLE_API_KEY_PATH`；`APPLE_API_KEY_CONTENT` 仅用于 CI。`pnpm release:macos:preview` 会明确生成 ad-hoc 预览包，不能作为正式 Release。

## Windows Secrets

- `WINDOWS_CERTIFICATE`：Authenticode `.pfx` 的 Base64 内容
- `WINDOWS_CERTIFICATE_PASSWORD`

这两个 Secret 必须同时存在或同时缺失。存在时，工作流把证书临时导入当前用户证书库，生成不入库的 Tauri Release 配置，使用 SHA-256 与 RFC 3161 时间戳签署 NSIS 安装包，并验证 Authenticode 状态。缺失时，Windows Alpha 仍构建并发布 unsigned NSIS；Release Notes 会自动显示 SmartScreen 警告，安装包仍有 SHA-256、GitHub OIDC 构建证明和独立的 Tauri updater 签名。

未签名模式仅表示 Windows 无法验证发布者身份，不会关闭 updater 内容验签。项目进入稳定发布阶段后，应接入 SignPath、Microsoft Artifact Signing 或其他受信任签名服务。

## Linux

Linux AppImage 与 deb 会生成 SHA-256，并由 GitHub OIDC artifact attestation 记录构建来源。它不等同于发行版仓库的 GPG 签名；进入 apt/rpm 仓库时必须再按仓库密钥和元数据规范签名。

Linux 构建在 Tauri 打包前将官方 `AppRun-x86_64` 缓存设置为 `0755`。当前 bundler 下载时使用的 `0770` 会被复制到 `AppRun.wrapped`，导致 root 挂载、普通用户运行的 Firejail/AppImage 目录测试返回 `Permission denied`，详见 [Tauri #16155](https://github.com/tauri-apps/tauri/issues/16155)。权限修复发生在打包和 updater 签名前，不修改已签名安装包。

离线 runtime 准备先在资源输出目录旁构建候选并完成检查，再替换原有的生成文件。部署结果缺少必要文件、原生模块检查失败或内置 pnpm 版本不匹配时，命令以非零状态退出，保留上一次生成的 runtime，且不会继续发布。此保证不涵盖替换期间的磁盘故障；失败后请修复问题并重新准备 runtime，不能将旧文件当作新版本的成功产物。

Ubuntu x64 的 runtime 准备阶段保留 Koffi 和 `@deepseek-ai/node-addon-system-linux-x64` 的 glibc 二进制，并移除不适用的 musl 变体，避免 linuxdeploy 对 musl 库执行 `ldd` 时终止打包。

Linux CI、正式 Release 与 unsigned preview 在上传前运行 `scripts/test-appimage.sh`：以 root 解包成品，再由普通用户检查启动器与内置 Node，并在 Xvfb 中确认窗口出现且程序持续运行。失败会阻止后续校验和生成与上传。Linux CI 与发布构建统一使用 Ubuntu 22.04，直接验证发布基线。此检查需要 Linux x86_64、免密 sudo、squashfs-tools、xvfb、x11-utils 和 dbus-x11；它覆盖安装包启动，不替代模型配置和首次任务的人工验收。

## 发布前人工检查

1. 在无 Node/npm/pnpm 的全新系统用户下安装。
2. 验证签名主体、时间戳、公证或 Authenticode 状态；unsigned Windows Alpha 核对 Release 警告、SHA-256 与构建证明。
3. 完成模型配置、首次任务、工具审批和重启恢复。
4. 验证卸载后没有进程与监听端口残留。
5. 核对 SHA-256、兼容矩阵、许可证清单和已知问题。
6. 在 GitHub `production` environment 审批构建产物；审批后汇总任务才会公开 Release。
7. 从上一个正式版本检查更新，验证提示、签名下载、runtime 停止、安装和重启后的版本。
8. 将 `latest.json` 中的签名临时替换为无效值，在隔离测试 Release 中确认客户端拒绝安装。

## 公开下载文案的离线证据

`docs/release-evidence.json` 保存最近一次人工核对的公开 Release 元数据子集、标签对应 `package.json` 的版本与 Harness 固定版本，以及同一提交的发布工作流结果。它只驱动 README 中英文与兼容矩阵的 `release-evidence` 区块，不参与构建、签名、发布或 updater 决策。当前源码组合仍来自仓库 `package.json`，允许它领先于已发布版本。

发布新版本后：

1. 读取 `GET /repos/majiayu000/dsh-desk/releases/tags/<tag>`，确认 `draft: false`，记录 `tag_name`、`published_at`、`html_url` 和全部资产的 `name/state/browser_download_url`。不要把草稿、预览通道或仅递增的包版本当作公开发布。
2. 从该 tag 的 Git ref 取得准确提交，读取该提交的 `package.json`，更新 `build.commit/version/harnessVersion`。不要从已有前进的 main 复制版本。
3. 核对同一提交的 Release workflow 和 jobs，更新 `workflow` 的运行 ID、提交、状态、结论，以及 macOS 验证和 updater validate 的实际步骤结果。缺失、跳过或失败都不能填成成功。`windows_signing_notice` 只复制该 Release Notes 的 Windows 签名说明；没有明确说明时留空，表中显示未知，不能从 `.sig` 推断 Authenticode。
4. 更新 `observedAt`，运行 `pnpm docs:release-evidence`，复核生成差异，再运行 `pnpm test:release-evidence`。已发布过的旧 run/tag 保留在历史证据中，不做全文替换。

三份文档的区块标记会在写入前全部检查。如果标记缺失、重复或顺序错误，修复标记后再运行；这类错误不会改写其他文档。此保证不涵盖写入期间的磁盘故障。

这些命令只读取仓库文件，离线且可重复；CI 不依赖 GitHub API 可用性或令牌。缺少安装包资产时不会生成该包的下载链接；缺少签名步骤证据时显示未知。该快照无法自动发现下一次发布，也无法检测观察后删除的资产，维护者必须在发布完成后刷新；网络或 API 失败不构成刷新成功。保存的 CI 结果不是本次独立下载、验签或实机测试。
