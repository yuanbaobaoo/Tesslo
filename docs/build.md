# 构建与打包（Tauri + Vue）

## 目录

```text
apps/ui                 Vue 3 + TS 编辑器（Vite）
apps/desktop            Tauri 2 宿主（Rust，独立 Cargo 工作区）
apps/desktop/gen/ohos   Tauri OHOS 生成的 ArkTS 壳工程（生成物，不手改）
packages/               引擎与产品域包（Rust 工作区 + TS 包）
```

## 依赖

| 工具 | 用途 |
| --- | --- |
| Node ≥ 22.18 + pnpm 11 | UI 构建、脚本 |
| Rust stable + `wasm32-unknown-unknown` | 核心 wasm |
| HarmonyOS Command Line Tools（API 26） | OHOS NDK、hvigor、hdc |
| `ohrs`（Tauri OHOS 工具） | 编译 Rust 动态库并生成 `gen/ohos` |
| JDK 21 | hvigor 打包 |

`OHOS_NDK_HOME` 指向 `<sdk>/default/openharmony`；`build-desktop-ohos` 也会从
`DEVECO_CLI_CLT_PATH` 推导。签名材料在 `apps/desktop/gen/ohos` 的
`build-profile.json5`（不入库，按本机配置）。

## 常用命令

```sh
pnpm install          # 依赖
pnpm build:ui         # 同步核心 wasm + 音频 wasm + 素材库，构建 Vue
pnpm build:core-wasm  # 只重建核心 wasm（改 Rust 后）
pnpm test             # TS 测试 + cargo fmt/clippy/test + wasm 测试
pnpm build:desktop:ohos   # 生成/更新 gen/ohos、编译 Rust、hvigor 出 HAP
```

HAP 产物：`apps/desktop/gen/ohos/entry/build/default/outputs/default/entry-default-signed.hap`。

## 安装到模拟器

```sh
devecocli emulator start "MateBook Pro"     # 或已启动的模拟器
hdc list targets                            # 记下 serial，例如 127.0.0.1:5555
hdc -t 127.0.0.1:5555 install -r <hap>
hdc -t 127.0.0.1:5555 shell aa start -b com.tesslo.desktop -a EntryAbility
```

截图/点击：

```sh
hdc -t 127.0.0.1:5555 shell snapshot_display -f /data/local/tmp/shot.jpeg
hdc -t 127.0.0.1:5555 file recv /data/local/tmp/shot.jpeg /tmp/shot.jpeg
hdc -t 127.0.0.1:5555 shell uitest dumpLayout -p /data/local/tmp/layout.json
hdc -t 127.0.0.1:5555 shell "uitest uiInput click <x> <y>"
```

## 素材与离线

`pnpm build:ui` 从 `packages/assets/library`（1328 个文件）同步到
`apps/ui/public/library`，元数据来自 `packages/assets/library-meta`。构建与运行
不访问素材 CDN。

## 说明

- 旧 `apps/host/ohos` 三原生壳流水线已删除；OHOS 发布签名/CI 迁移待办。
- 桌面三平台使用 Tauri 常规构建（`apps/desktop`）。
