<p align="center">
  <img src="docs/images/tesslo-logo.png" alt="Tesslo" width="380">
</p>

<h3 align="center">Scratch 兼容的积木式编程编辑器 · 运行在 HarmonyOS 上</h3>

**Tesslo**（/ˈtes.loʊ/）是一个非官方的、与 Scratch 兼容的积木式编程编辑器。
前端是一份 Vue 3 + TypeScript 应用，壳统一用 Tauri：桌面三系统直接打包，
鸿蒙经 Tauri-OHOS 壳与手工维护的 ArkTS 宿主工程出 HAP。运行作品的是自研
Rust 引擎，scratch-vm 不再是运行时依赖。工具链入口是 **pnpm + Node**。

名称一句话由来：Tesslo 的词干取自拉丁语 _tessera_（镶嵌工艺中的方形小拼块），
取“小拼块拼合成完整作品”之意；词尾 _-lo_ 为品牌构词后缀，不承载独立语义。

## 特性

- **自研运行引擎（Rust）**：项目模型、调度、原语、编译执行体与帧协议全部在
  `core/`，编译成 `tesslo_core.wasm` 跑在 WebView 内，另有原生 CLI 供差分与基准。
- **兼容官方文件**：`.sb3` / `project.json` 双向、素材按 `md5.ext` 内容寻址、
  官方 opcode 语义与扩展 ABI；Tesslo 私有积木在官方 Scratch 里表现为灰块。
- **一份前端，多壳承载**：`apps/ui` 同时供 Tauri 桌面、鸿蒙 HAP 与浏览器调试
  使用；壳只提供窗口、文件、蓝牙与生命周期能力。
- **离线素材库**：角色 / 背景 / 造型 / 声音全部随包提供，选择器支持搜索，
  无外网依赖。
- **外设**：Rust `core/src/host/link` 收敛 Scratch Link 协议，鸿蒙侧经 ArkTS
  蓝牙桥连接 micro:bit、LEGO WeDo 2.0 等设备。

## 环境要求

| 项目                                   | 版本 / 要求                                             | 用途                                   |
| -------------------------------------- | ------------------------------------------------------- | -------------------------------------- |
| 构建主机                               | macOS（Apple Silicon）或 Linux x64                      | —                                      |
| Node.js                                | ≥ 24                                                    | workspace 与构建脚本（原生执行 `.ts`） |
| pnpm                                   | 12.25.1                                                 | 包管理、脚本入口、打包与发布           |
| oxlint + oxfmt                         | 随 `pnpm install` 安装                                  | lint 与格式化                          |
| Rust                                   | 由 `rust-toolchain.toml` 固定（含 `rustfmt`、`clippy`） | 引擎、wasm、Tauri 宿主                 |
| Rust targets                           | `wasm32-unknown-unknown`、`aarch64-unknown-linux-ohos`  | 页面内运行时、鸿蒙动态库               |
| HarmonyOS Command Line Tools（API 26） | 出 HAP 时需要                                           | NDK、hvigor、hdc                       |
| JDK 21                                 | 出 HAP 时需要                                           | hvigor 打包与签名                      |

缺失的鸿蒙工具链由 `pnpm install` 的 postinstall 探测；在 `.env` 显式声明路径的
组件只校验、不自动下载。体检表：`pnpm env:status`。

## 仓库结构

```text
package.json          仓库级脚本与工具链（lint / 测试 / 构建编排）
pnpm-workspace.yaml   pnpm 工作区声明（成员只有 apps/ui）
pnpm-lock.yaml        依赖锁
tsconfig.node.json    scripts/ 的类型检查配置
core/                 唯一 Rust 库 crate
├─ Cargo.toml
└─ src/
   ├─ engine/         引擎语义：model/ scheduler/ primitives/ value/ compiler/
   │                  audio/ blocks/ frame/ paint/ render/ svg
   ├─ host/           宿主能力：store/ assets/ link（仅原生编译）
   ├─ abi/            wasm ABI：project/ control/ tick/ render/ blocks/ audio/
   │                  sound/ svg/ paint/ color/ encode
   └─ bin/            原生 CLI（trace / bench）
apps/                 Tauri 应用根：Cargo.toml / Cargo.lock / tauri.conf.json /
│                     tauri.dev.conf.json（dev 身份配置变体）
├─ src/               Rust 壳（lib.rs / main.rs / projects.rs），以及 build.rs、
│                     capabilities/、icons/——Cargo 用 [package] build =
│                     "src/build.rs" 指定构建脚本，tauri_build 用
│                     capabilities_path_pattern 指定能力文件位置，bundle.icon
│                     指向 src/icons
├─ ui/                Vue 3 前端（自带 package.json / tsconfig / vite 配置，
│                     npm 包名 @tesslo/ui）
│  └─ src/
│     ├─ editor/      编辑器
│     ├─ stage/       舞台与播放
│     ├─ engine/      引擎胶水：wasm 会话、帧解码、.sb3/.tess 编解码
│     └─ platform/    宿主桥（唯一允许 import Tauri 的目录）
├─ ohos/              鸿蒙宿主工程（ArkTS + hvigor；入库并手工维护，ArkTS
│                     蓝牙桥等手写内容在此）
├─ gen/               tauri-build 生成物目录，只有随编译重建的 schemas/（不入库）
├─ .taurignore        tauri dev 的监听排除规则（把 ui/ 与 ohos/ 等排除出去）
└─ target/            cargo 构建缓存（含 ohrs 中间产物 ohrs-dist/，不入库）
resources/  scripts/  tests/  docs/
```

鸿蒙身份：`apps/tauri.conf.json` 定义正式包名 `io.github.yuanbaobaoo.tesslo`；
真机调试用 dev 包名 `io.github.yuanbaobaoo.tesslo.dev`——Rust 侧经
`TAURI_CONFIG` 合并 `apps/tauri.dev.conf.json`（dev 身份配置变体），hvigor 侧由
dev product 的包名覆盖，与正式版同机共存。

不提交的生成物：`apps/ui/public/wasm/`（由 `pnpm build:wasm` 生成）、
`apps/ui/public/library/`（由 `pnpm sync:media-library` 生成）、
`apps/ohos/entry/libs/`（`ohrs` 编出的 `.so` 落点）、
`apps/ohos/entry/build/`（HAP 产物）、`apps/ohos/build/`（上架 `.app` 产物）、
`apps/gen/schemas/`（tauri-build 产物）、`apps/target/`（cargo 构建缓存）、
`.toolchain/`（工具链自愈安装落点）、`apps/ohos/build-profile.json5`
（本机签名材料）等。

## 常用命令

```sh
pnpm install        # 依赖 + 缺失工具链探测
pnpm lint           # oxfmt --check + oxlint
pnpm format         # 写入格式化（oxfmt）
pnpm test           # 类型检查 + TS 测试 + cargo fmt/clippy/test + wasm 测试
pnpm build:ui       # 核心 wasm + 素材库 → 构建 Vue
pnpm build:wasm     # 只重建核心 wasm（改 Rust 后）
pnpm check:core     # cargo fmt --check / clippy -D warnings / test
pnpm ohos:check     # 鸿蒙工具链/ohrs/签名/设备只读体检
pnpm ohos:setup     # CLT 自愈 + ohrs 存在性检查
pnpm ohos:build     # ohrs + hvigor 壳工程构建（默认 default product；--product dev|release 出签名包）
pnpm ohos:sign      # 只管签名，不构建（dev 可重签，release 只校验）
pnpm ohos:run       # dev 包真机装机运行与验证留档
pnpm ohos:release   # release 签名 HAP + 上架 .app
```

完整命令、HAP 产物路径与安装步骤见 [构建与打包](docs/build.md)。

## 文档

| 文档                                         | 内容                           |
| -------------------------------------------- | ------------------------------ |
| [构建与打包](docs/build.md)                  | 依赖、命令、HAP 结构与安装     |
| [发布签名](docs/release-signing.md)          | 上架签名材料、流程与排查       |
| [迭代路线图](docs/roadmap.md)                | 定位、迭代总览与优先级         |
| [迭代方案索引](docs/plans/README.md)         | P1–P6 各方案                   |
| [引擎架构（P3）](docs/plans/P3-engine.md)    | 自研运行引擎、帧协议与兼容契约 |
| [仓库结构收敛](docs/plans/repo-structure.md) | 包边界、产物边界与工具链演进   |

## 许可

Tesslo 衍生自 Scratch，以 **AGPL-3.0-only** 协议开源。

- 仓库：<https://github.com/yuanbaobaoo/Tesslo>
- Powered by Scratch

Tesslo 是社区项目，与 Scratch Foundation 及 HarmonyOS 官方无隶属关系；
Scratch 是 Scratch Foundation 的商标。
