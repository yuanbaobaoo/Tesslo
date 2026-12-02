# 构建与打包（Tauri + Vue）

## 目录

```text
apps/ui                 Vue 3 + TS 编辑器（Vite）
apps/desktop            Tauri 2 宿主（Rust，独立 Cargo 工作区）
apps/desktop/gen/ohos   Tauri OHOS 生成的 ArkTS 壳工程（生成物，不手改）
Cargo.toml              Rust 工作区根
src/           Rust 引擎（含 wasm ABI）
src/host             Rust 宿主能力（项目库 / 素材 / Link）
apps/ui/src/engine      TS 引擎胶水（含 .sb3/.tess 编解码）
apps/ui/src/platform    TS 宿主桥
resources/media         离线素材源（57 MB，内容寻址）
```

## 依赖

| 工具                                   | 用途                              |
| -------------------------------------- | --------------------------------- |
| Node ≥ 24 + pnpm 12                    | UI 构建、脚本与测试               |
| Rust stable + `wasm32-unknown-unknown` | 核心 wasm                         |
| HarmonyOS Command Line Tools（API 26） | OHOS NDK、hvigor、hdc             |
| `ohrs`（Tauri OHOS 工具）              | 编译 Rust 动态库并生成 `gen/ohos` |
| JDK 21                                 | hvigor 打包                       |

`OHOS_NDK_HOME` 指向 `<sdk>/default/openharmony`；`build-desktop-ohos` 也会从
`DEVECO_CLI_CLT_PATH` 推导。签名材料在 `apps/desktop/gen/ohos` 的
`build-profile.json5`（不入库，按本机配置）。

## 常用命令

```sh
pnpm install           # 依赖（postinstall 自动体检工具链）
pnpm build:ui      # 同步核心 wasm + 素材库，构建 Vue
pnpm build:wasm   # 只重建核心 wasm（改 Rust 后）
pnpm test          # TS 测试 + cargo fmt/clippy/test + wasm 测试
pnpm build:ohos   # 生成/更新 gen/ohos、编译 Rust、hvigor 出 HAP
```

HAP 产物：`apps/desktop/gen/ohos/entry/build/default/outputs/default/entry-default-signed.hap`。

## 安装到设备

模拟器由 DevEco Studio 或 `devecocli`（**不再是 workspace 依赖，需要时自行安装**）
预先启动；真机直接用 USB。

```sh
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

`pnpm build:ui` 从 `resources/media`（1328 个文件）同步到
`apps/ui/public/library`，元数据来自 `resources/library-meta`。构建与运行
不访问素材 CDN。

## 说明

- 桌面三平台使用 Tauri 常规构建（`apps/desktop`）。
