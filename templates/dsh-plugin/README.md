# @your-scope/dsh-plugin-example

这是由 DSH Desk 生成的最小 DeepSeek Harness plugin bundle。空 patch 可以被安全安装，但不会改变 Harness 行为；添加真实配置前请先阅读与当前固定 DSH 版本一致的官方插件文档。

## 本地验证

在生成的插件目录中运行。先从目标 DSH Desk 版本的 `package.json` 查出 `dependencies["@deepseek-ai/dsh"]`，准备对应版本的 `dsh` CLI，并在当前终端设置 `export DSH_TEST_HARNESS_VERSION=0.2.1-rc.5`（示例值，请换成目标版本）。以下检查使用 PATH 中的 CLI；通过只代表该 CLI 下的本地验证，不代表已验证桌面安装包。

```sh
(
set -e
expected=${DSH_TEST_HARNESS_VERSION:?请先设置目标桌面版固定的 Harness 版本}
DSH_HOME=$(mktemp -d)
export DSH_HOME
trap 'rm -rf -- "$DSH_HOME"' 0
actual=$(dsh --version)
if [ "$actual" != "$expected" ]; then
  printf 'Harness 版本不符：期望 %s，实际 %s。未安装插件。\n' "$expected" "$actual" >&2
  exit 1
fi
dsh plugin --profile web add "file:$PWD"
dsh --profile web --dump-config
dsh plugin --profile web why @your-scope/dsh-plugin-example
)
```

## 发布前检查

- 固定并测试兼容的 DSH 版本；
- 只发布 `files` 中声明的必要文件；
- 避免 `preinstall`、`install`、`postinstall` 和 `prepare`，确有需要时公开解释；
- 文档列出文件、网络、命令和凭据需求；
- `npm pack --dry-run` 检查最终包内容；
- 在全新 `DSH_HOME` 完成 add、dump-config、启动、update 和 remove 回归。

不要把 API Key、测试凭证、用户路径、构建产物或本地 Profile 提交到仓库。
