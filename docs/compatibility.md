# DSH Desk 兼容矩阵

[![CI](https://github.com/majiayu000/dsh-desk/actions/workflows/ci.yml/badge.svg)](https://github.com/majiayu000/dsh-desk/actions/workflows/ci.yml)
[![Upstream compatibility](https://github.com/majiayu000/dsh-desk/actions/workflows/compatibility.yml/badge.svg)](https://github.com/majiayu000/dsh-desk/actions/workflows/compatibility.yml)

DSH Desk 将桌面壳、Node、DeepSeek Harness 和 Web UI 作为一个固定版本集合验证。运行时不会解析 `latest`，也不会在失败后静默换用未知版本。

## 当前固定组合

<!-- build-versions:start -->
本仓库开发版本：DSH Desk `0.1.0-alpha.16` × Harness `0.2.1-rc.5`（来自当前 `package.json`；公开下载以已发布证据为准）。
<!-- build-versions:end -->

“本仓库契约”验证 Node 24 与上述固定组合的三平台 CI：TypeScript/Rust 构建、固定 DSH 版本、严格 loopback 就绪 URL（含启动 token）、HTTP 2xx/3xx 健康检查、离线 runtime 与插件 parity。合入后的公开运行以 [CI workflow](https://github.com/majiayu000/dsh-desk/actions/workflows/ci.yml) 为准。

`0.1.2-rc.1` 开始 Web 根路径需要一次性 launch token，无 token 的 `GET /` 返回 HTTP 401。桌面壳解析 `dsh web:` 行中的 token URL，并对该 URL 做不跟随跳转的健康探测。当前仓库锁定版本见上方组合；每日候选检查继续探测 npm `latest`，不会因此改写锁定版本。

2026-10-21 决定采用 `0.2.1-rc.2`，使开发版宿主与本轮社区插件声明的精确版本一致。此次同时升级 Tauri JavaScript API、CLI、Rust runtime/build 和 dialog 依赖。验收包含固定版本启动、首次模型配置、打包 runtime 和插件 add/why/update/remove；三平台结果以该升级提交的 CI 为准，任一平台失败都不能据此发布桌面版本。Registry 收录保留各插件的宿主版本和平台限制，不将 manifest 检查等同于完整功能或安全验收。已发布安装包仍以以下发布证据为准。

2026-11-03 升级到 `0.2.1-rc.5`（替代 Dependabot #111）。上游此区间主要改进对话中思考内容的展示；固定 Web Profile 自带的官方插件同步为 `0.2.1-rc.5`。验收口径与上一条相同，以该提交的三平台 CI 为准。

官方插件入口复用当前 Harness Web UI：返回主窗口后从侧栏选择「插件」。固定版本 `0.2.1-rc.5` 没有公开插件面板 URL，Desk 不拼接深链、不重载会话页面，也不把新版官方名单复制到固定版本目录。

桌面开发版将 Tauri JavaScript API 与 Rust 核心同步到 `2.13`，对话框的两端同步到 `2.9`。macOS／Linux 的启动页和窗口恢复使用 Tauri 2.13 的 `tauri://localhost/` 根路径。

### 已发布证据

<!-- release-evidence:start -->
已记录的公开版本：[`v0.1.0-alpha.16`](https://github.com/majiayu000/dsh-desk/releases/tag/v0.1.0-alpha.16)，发布于 2026-11-12T06:50:35Z。

| 平台 | 已记录下载资产 | 签名证据 |
|---|---|---|
| macOS Apple Silicon | [DMG](https://github.com/majiayu000/dsh-desk/releases/download/v0.1.0-alpha.16/DSH.Desk_0.1.0-alpha.16_aarch64.dmg) | 发布 CI 已通过 Developer ID / 公证 / staple 检查 |
| macOS Intel | [DMG](https://github.com/majiayu000/dsh-desk/releases/download/v0.1.0-alpha.16/DSH.Desk_0.1.0-alpha.16_x64.dmg) | 发布 CI 已通过 Developer ID / 公证 / staple 检查 |
| Windows x64 | [NSIS](https://github.com/majiayu000/dsh-desk/releases/download/v0.1.0-alpha.16/DSH.Desk_0.1.0-alpha.16_x64-setup.exe) | Alpha 未做 Authenticode 签名（SmartScreen 提示）；updater 验签已通过发布 CI |
| Linux x64 | [AppImage](https://github.com/majiayu000/dsh-desk/releases/download/v0.1.0-alpha.16/DSH.Desk_0.1.0-alpha.16_amd64.AppImage) / [deb](https://github.com/majiayu000/dsh-desk/releases/download/v0.1.0-alpha.16/DSH.Desk_0.1.0-alpha.16_amd64.deb) | updater 验签已通过发布 CI |

发布版本的 [package.json](https://github.com/majiayu000/dsh-desk/blob/954c8f6903b81fa384999e68ef35bfb14a91f000/package.json) 固定 DSH Desk `0.1.0-alpha.16` 与 Harness `0.2.1-rc.5`。[发布运行](https://github.com/majiayu000/dsh-desk/actions/runs/43147145743)：`completed/success`。

证据观察时间：2026-11-12T08:54:31Z。此表检查已保存的公开元数据；不代表本次独立下载验签，也不保证资产持续在线。updater 签名不能证明 Windows Authenticode 身份。
<!-- release-evidence:end -->

### 历史证据

`v0.1.0-alpha.13` 已于 2026-08-21 发布（Harness `0.1.0-rc.6`）。之后的发布版本见上方已发布证据。

`v0.1.0-alpha.12` 已完成端到端发布验证：preflight、macOS arm64/x64、Windows x64、Linux x64、
`Publish atomic release` 以及嵌套的 update-channel validate/publish 全部成功，共发布 18 个安装包、
updater、签名、SHA-256 与 `latest.json` 资产；`update-channel-alpha` 原子更新到
`0.1.0-alpha.12`（提交 `69d55f51c94765c8fea7b0c5ada4c852211a8cbc`），通道含 9 个平台键：
[Release v0.1.0-alpha.12](https://github.com/majiayu000/dsh-desk/releases/tag/v0.1.0-alpha.12) ·
[Release Actions #31999103490](https://github.com/majiayu000/dsh-desk/actions/runs/31999103490)。
macOS 含 Developer ID 签名、notarization 与 DMG 内容验证；Windows 为无签名的 Alpha 安装包。
验收清单见 [Issue #34](https://github.com/majiayu000/dsh-desk/issues/34)。

三平台无系统签名 Preview 曾在同一公开运行中完成构建并上传 DMG、NSIS、AppImage 与 DEB：
[GitHub Actions #31864820646](https://github.com/majiayu000/dsh-desk/actions/runs/31864820646)。
当时的“已验证”表示固定 runtime、应用构建和安装包生成通过，不表示安装包已经获得 Apple
Developer ID 或 Windows Authenticode 签名。

独立的测试更新通道也已完成三平台更新包生成、更新签名校验、清单发布，以及 macOS
`0.1.0-alpha.2` 到 `0.1.0-alpha.3` 的下载、安装、进程退出、自动重启和版本切换验证：
[GitHub Actions #31864820646](https://github.com/majiayu000/dsh-desk/actions/runs/31864820646)。
该通道只用于验证更新基础设施，不会混入正式稳定更新端点。

`v0.1.0-alpha.10` 的四个平台打包 job 全部通过（含 macOS Developer ID 签名与 DMG 内容验证），
但 `Publish atomic release` 步骤失败。该缺口由 PR #19 与 PR #23 修复，修复后的链路已在
`v0.1.0-alpha.11` 标签上完成端到端验证。

## 自动门禁

每次 push 和 pull request 在三平台执行：

1. TypeScript 构建与 Rust `cargo check`；
2. Rust 单元测试；
3. 固定 DSH 的 CLI 版本、严格 loopback URL（含启动 token）与 HTTP 2xx/3xx 健康检查；
4. 组装不依赖系统 Node 的离线 runtime；
5. 使用打包 runtime 再跑同一契约；
6. 插件 add/why/update/remove 与原版 DSH parity：add、update、remove 后逐次比较 Web Profile 的实际组合配置；
7. 离线检查 README 中英文下载表与兼容文档是否匹配已保存的发布证据；
8. macOS 自定义应用菜单保留原生 Edit command，确保 `⌘X/C/V/A` 交给当前 WebView。

每日任务还会在 Linux 临时工作区检查 npm `latest` 候选版本，依次验证桌面契约、打包 runtime 与插件 parity。候选检查失败不会修改仓库锁定版本或用户机器。

`pnpm test:onboarding-contract` 检查首次配置的中文标题与保存按钮。固定版与压缩后的候选包可以使用不同的引号、空白或等价的 Unicode 转义（如 `添` 与 `\u6DFB`），但 `onboardingTitle` 和 `onboardingSave` 必须各自保留约定的完整文案。版本一致性、Web 配置挂载与凭据只写契约仍须通过。

[兼容性雷达](https://www.dshdesk.com/zh-CN/#status) 的整体状态同时参考每日兼容检查和主分支 CI。仅 npm 候选失败时，雷达会标明三平台固定版本已经通过，并链接到候选任务；若主分支 CI 单独失败或仍在运行，则链接和时间对应那次 CI。已跳过的任务不算通过。若无法取得任务明细，单项显示为未知，整体仍可参考工作流结论。

仓库当前固定版与兼容检查的固定版分开显示。后者只读取该次兼容工作流 `head_sha` 对应的 `package.json`，不使用主分支 CI、最新 npm 候选或安装包版本代替。若无法核对两个清单或版本不同，整体不会显示“已验证”；失败、进行中状态和历史记录链接仍然保留。

## 更新规则

- 只有三平台固定版本门禁通过，才能发布桌面版本。
- 上游候选通过后仍需人工复核 Release notes、权限和数据迁移，再更新锁文件。
- 任何 UI/runtime 混合版本、未固定依赖或未知回退路径都视为不兼容。
- 公开矩阵以 GitHub Actions 的具体运行记录为证据；README 文案不得超前于它。
