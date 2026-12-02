# 构建与打包（Tauri + Vue）

## 目录

```text
apps/                Tauri 应用根（Cargo.toml / tauri.conf.json / build.rs 在这一层）
apps/src             Rust 壳（lib.rs / main.rs / projects.rs）
apps/ui              Vue 3 + TS 编辑器（Vite，npm 包名 @tesslo/ui）
apps/ohos            鸿蒙宿主工程（ArkTS + hvigor；一次性脚手架生成后入库，
                     之后手工维护，BLE 桥等手写内容在此）
apps/gen/schemas     tauri-build 生成的 capability schema
core/Cargo.toml      Rust 引擎工作区根（core/src/ 引擎与 wasm ABI，
                     core/src/host/ 宿主能力：项目库 / 素材 / Link）
apps/ui/src/engine   TS 引擎胶水（含 .sb3/.tess 编解码）
apps/ui/src/platform TS 宿主桥
resources/media      离线素材源（57 MB，内容寻址）
```

## 依赖

| 工具                                     | 用途                                     |
| ---------------------------------------- | ---------------------------------------- |
| Node ≥ 24 + pnpm 12                      | UI 构建、脚本与测试                      |
| Rust stable + `wasm32-unknown-unknown`   | 核心 wasm                                |
| HarmonyOS Command Line Tools（API 26）   | OHOS NDK、hvigor、hdc                    |
| `ohrs`（ohos-rs 的鸿蒙原生模块构建工具） | 用鸿蒙 NDK 把 Rust 壳编译成 `.so` 动态库 |
| JDK 21                                   | hvigor 打包                              |

`OHOS_NDK_HOME` 指向 `<sdk>/default/openharmony`；`scripts/build-ohos.mts` 也会从
`DEVECO_CLI_CLT_PATH` 推导。签名材料在 `apps/ohos` 的
`build-profile.json5`（不入库，按本机配置）。

## 常用命令

```sh
pnpm install      # 依赖（postinstall 自动体检工具链）
pnpm build:ui     # 同步核心 wasm + 素材库，构建 Vue
pnpm build:wasm   # 只重建核心 wasm（改 Rust 后）
pnpm test         # TS 测试 + cargo fmt/clippy/test + wasm 测试
pnpm build:ohos   # ohrs 编译 Rust 动态库并拷进 apps/ohos，hvigor 出 HAP
```

`pnpm build:ohos` 的链路（`scripts/build-ohos.mts`，日志前缀 `[ohos]`）：
`ohrs build --arch arm64` 只负责把 Rust 壳编成 `.so`，脚本把它拷进
`apps/ohos/entry/libs/arm64-v8a/`，再在 `apps/ohos` 里跑 `hvigorw assembleHap`
打包签名；**不会**生成或更新 `apps/ohos` 工程本身（该工程手工维护）。
ohrs 的中间产物在 `apps/dist/arm64-v8a/libtesslo_desktop_lib.so`。

HAP 产物：`apps/ohos/entry/build/default/outputs/default/entry-default-signed.hap`
（未签名构建为同目录的 `entry-default-unsigned.hap`）。

构建顺序：`pnpm build:ohos` 与 `pnpm build:desktop` 都要先跑 `pnpm build:ui`
——Rust 壳在编译期内嵌 `apps/ui/dist`（见 `apps/Cargo.toml` 的
`custom-protocol` feature 注释）。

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

- 桌面三平台使用 Tauri 常规构建：`pnpm dev:desktop` / `pnpm build:desktop`
  （即 `cd apps && tauri dev | build`），编译检查用
  `pnpm check:desktop`（`cargo check --manifest-path apps/Cargo.toml`）。
- `tauri dev` 的监听范围：CLI 只把 Rust 一侧（`apps/src`、`capabilities`、
  `icons` 与根目录配置）纳入监听；`apps/.taurignore` 把 `ui/src/`、
  `ui/public/`、`ui/dist/`、`ohos/`、`dist/` 排除在外，改动这些目录下的
  文件不会重启窗口。已实测：应用运行中分别 touch
  `apps/ohos/oh-package.json5`、`apps/ui/src/main.ts`、
  `apps/ui/public/demo/project.json`，CLI 均无重建；touch
  `apps/icons/32x32.png` 则触发 "Rebuilding application"。
- `pnpm build:desktop` 目前会被 Tauri CLI 的版本一致性校验拦下：Rust 侧
  （Darkatse fork，rev `ed12183`）的 `tauri` 是 2.12.3，npm 侧
  `@tauri-apps/api` 是 2.13.0，CLI 要求两者 major/minor 一致，build 模式
  直接报错退出，dev 模式只告警。需先对齐版本，桌面打包才可用。
