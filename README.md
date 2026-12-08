<p align="center">
  <img src="docs/images/tesslo-logo.png" alt="Tesslo" width="380">
</p>

<h3 align="center">Scratch 兼容的积木式编程编辑器 · 运行在 HarmonyOS 上</h3>

**Tesslo**（/ˈtes.loʊ/）是一个非官方的、与 Scratch 兼容的积木式编程编辑器。
前端是一份 Vue 3 + TypeScript 应用，壳统一用 Tauri：桌面三系统直接打包，
鸿蒙经 Tauri-OHOS 壳与手工维护的 ArkTS 壳工程出 HAP。运行作品的是自研
Rust 引擎。工具链入口是 **pnpm + Node**。

名称一句话由来：Tesslo 的词干取自拉丁语 _tessera_（镶嵌工艺中的方形小拼块），
取“小拼块拼合成完整作品”之意；词尾 _-lo_ 为品牌构词后缀，不承载独立语义。

## 特性

- **自研运行引擎（Rust）**：项目模型、调度、原语、编译执行体与帧协议全部在
  `core/`，编译成 `tesslo_core.wasm` 跑在 WebView 内，另有原生 CLI 供差分与基准。
- **兼容官方文件**：`.sb3` / `project.json` 双向、素材按 `md5.ext` 内容寻址、
  官方 opcode 语义与扩展 ABI。
- **一份前端，多壳承载**：`apps/ui` 同时供 Tauri 桌面、鸿蒙 HAP 与浏览器调试
  使用；壳只提供窗口、文件、蓝牙与生命周期能力。
- **离线素材库**：角色 / 背景 / 造型 / 声音全部随包提供，选择器支持搜索，
  无外网依赖。
- **外设**：Rust `core/src/host/link` 收敛 Scratch Link 协议，鸿蒙侧经 ArkTS
  蓝牙桥连接 micro:bit、LEGO WeDo 2.0 等设备。

## 环境要求

| 项目                                   | 版本 / 要求                                                | 用途                                   |
| -------------------------------------- | ---------------------------------------------------------- | -------------------------------------- |
| 构建主机                               | macOS（Apple Silicon）或 Linux x64                         | —                                      |
| Node.js                                | ≥ 24                                                       | workspace 与构建脚本（原生执行 `.ts`） |
| pnpm                                   | 12.25.1                                                    | 包管理、脚本入口、打包与发布           |
| oxlint + oxfmt                         | 随 `pnpm install` 安装                                     | lint 与格式化                          |
| Rust                                   | 由 `rust-toolchain.toml` 固定（含 `rustfmt`、`clippy`）    | 引擎、wasm、Tauri 宿主                 |
| Rust targets                           | `wasm32-unknown-unknown`、`aarch64-unknown-linux-ohos`     | 页面内运行时、鸿蒙动态库               |
| ohrs                                   | 1.5.0（`cargo install ohrs`）                              | 把 Rust 壳交叉编译成鸿蒙 `.so`         |
| HarmonyOS Command Line Tools（API 26） | 出 HAP 时需要；路径经 `.env` 的 `DEVECO_CLI_CLT_PATH` 声明 | NDK、hvigor、hdc、devecocli            |
| JDK                                    | 出 HAP 时需要（本机 OpenJDK 25 实测可用，其它版本未验证）  | hvigor 打包与签名                      |

`pnpm install` 只装依赖，不检查鸿蒙工具链：只读体检用 `pnpm ohos:check`，
工具链由使用者自行安装，仓库不代下载。在 `.env` 显式声明路径的组件只校验、
不改动。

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
   │                  audio/ blocks/ 与 frame.rs / paint.rs / render.rs / svg.rs
   ├─ host/           宿主能力：store/ assets/ link/（仅原生编译）
   ├─ abi/            wasm ABI：project/ control/ tick/ render/ blocks/ audio/
   │                  sound/ svg/ paint/ color/ encode
   └─ bin/            原生 CLI（trace / bench）
apps/                 Tauri 应用根：Cargo.toml / Cargo.lock / tauri.conf.json /
│                     tauri.dev.conf.json（dev 身份配置变体）
├─ src/               Rust 壳（lib.rs / main.rs / projects.rs），以及 build.rs、
│                     capabilities/——Cargo 用 [package] build =
│                     "src/build.rs" 指定构建脚本，tauri_build 用
│                     capabilities_path_pattern 指定能力文件位置
├─ icons/             Tauri 窗口图标（icon.png，256×256 RGBA，由 ohos/AppScope
│                     的应用图标缩放派生；bundle.icon 指向它，编译期要求 RGBA）
├─ ui/                Vue 3 前端（自带 package.json / tsconfig / vite 配置，
│                     npm 包名 @tesslo/ui）
│  └─ src/
│     ├─ editor/      编辑器（积木画布、画板、声音编辑、教程）
│     ├─ stage/       舞台与播放（Canvas2D / WebGL 渲染器、音频）
│     ├─ library/     作品库与作品页
│     ├─ player/      播放视图
│     ├─ engine/      引擎胶水：wasm 会话、帧解码、.sb3/.tess 编解码
│     ├─ platform/    宿主桥（唯一允许 import Tauri 的目录）
│     └─ styles/      SCSS：令牌/组件层/分区样式（sass-embedded）
├─ ohos/              鸿蒙壳工程（ArkTS + hvigor；入库并手工维护，ArkTS
│                     蓝牙桥等手写内容在此）
├─ gen/               tauri-build 生成物目录，只有随编译重建的 schemas/（不入库）
├─ .taurignore        tauri dev 的监听排除规则（把 ui/ 与 ohos/ 等排除出去）
└─ target/            cargo 构建缓存（含 ohrs 中间产物 ohrs-dist/，不入库）
resources/            media/（1328 个素材文件，文件名即 md5.ext）+
                      library-meta/（sprites/backdrops/costumes/sounds 四份清单）
scripts/              环境体检、鸿蒙构建与签名、wasm/素材同步脚本
tests/                单元与契约测试、金标准 tests/gold（29 个用例）、corpus/（24 个）
docs/                 文档（历史归档在 docs/archive/）
.agent/               编码规则（AGENTS.md + 语言规则，项目无关）
```

应用身份：`apps/tauri.conf.json` 定义正式身份（identifier
`io.github.yuanbaobaoo.tesslo`，桌面名 `Tesslo`），鸿蒙包名在
`apps/ohos/AppScope/app.json5` 与其保持一致；真机调试用 dev 身份
（`io.github.yuanbaobaoo.tesslo.dev`，桌面名 `Tesslo-dev`）——Rust 侧经
`TAURI_CONFIG` 合并 `apps/tauri.dev.conf.json`，hvigor 侧由 dev product 与
dev target 覆盖，与正式版同机共存。版本号现状不统一（根 `package.json` 与
app.json5 为 1.1.2，`apps/tauri.conf.json` 与各 Rust crate 为 0.1.0），是否
对齐由维护者决定。

不提交的生成物：`apps/ui/public/wasm/`（由 `pnpm build:ui` 生成）、
`apps/ui/public/library/`（由 `scripts/sync-media-library.mts` 在 `pnpm build:ui`
时生成）、
`apps/ohos/entry/libs/`（`ohrs` 编出的 `.so` 落点）、
`apps/ohos/entry/build/`（HAP 产物）、`apps/ohos/build/`（上架 `.app` 产物）、
`apps/gen/schemas/`（tauri-build 产物）、`apps/target/`（cargo 构建缓存）、
`apps/ohos/build-profile.json5`（本机签名材料）等。

## 常用命令

```sh
pnpm install        # 依赖
pnpm lint           # oxfmt --check + oxlint
pnpm format         # 写入格式化（oxfmt）
pnpm typecheck      # tsc + vue-tsc 类型检查
pnpm check:styles   # 样式门禁：颜色 / 令牌 / !important / 新增 .css
pnpm test           # typecheck → 样式门禁 → 单元测试 → core 测试 → apps 检查 → 运行时测试
pnpm build:ui       # 同步 wasm 与素材库 → 构建 Vue 前端
pnpm dev:ui         # Vite 开发服务器（localhost:5173），浏览器里调前端
pnpm test:core      # core：cargo fmt --check / clippy -D warnings / test
pnpm check:apps     # apps：cargo fmt --check / clippy -D warnings
pnpm ohos:check     # 鸿蒙工具链/ohrs/签名/设备只读体检
pnpm ohos:build     # 只构建不签名（--app.product <名称>；--release 切 hvigor buildMode）；CI 用它
pnpm ohos:sign      # 只管签名，不构建（--app.product <名称>，默认 dev；dev 缺失时经 devecocli 生成）
pnpm ohos:run       # dev 包真机装机运行与验证留档（经 ohos:sign + ohos:build）
pnpm ohos:release   # 签名 HAP + 上架 .app（--app.product <名称>，默认 release；经 ohos:sign + ohos:build）
```

18 条脚本全表、HAP 产物路径与安装步骤见 [构建与打包](docs/build.md)。

## 文档

| 文档                                           | 内容                                 |
| ---------------------------------------------- | ------------------------------------ |
| [技术文档索引](docs/README.md)                 | 全部技术文档的入口                   |
| [架构](docs/architecture.md)                   | 分层、模块地图、运行链路与宿主能力   |
| [构建与打包](docs/build.md)                    | 依赖、pnpm 脚本、HAP 产物与桌面命令  |
| [发布签名](docs/release-signing.md)            | 上架签名材料、流程与排查             |
| [真机验证](docs/device-testing.md)             | 安装、日志与外设验证                 |
| [迭代路线图](docs/roadmap.md)                  | 定位、迭代总览与优先级               |
| [迭代方案索引](docs/plans/README.md)           | P1–P6 各迭代方案                     |
| [仓库结构与边界](docs/plans/repo-structure.md) | 目录布局、包边界与产物边界的现行决策 |
| [历史归档](docs/archive/README.md)             | 已失效子系统的历史文档入口           |

## 许可

Tesslo 衍生自 Scratch，以 **AGPL-3.0-only** 协议开源。

- 仓库：<https://github.com/yuanbaobaoo/Tesslo>
- Powered by Scratch

Tesslo 是社区项目，与 Scratch Foundation 及 HarmonyOS 官方无隶属关系；
Scratch 是 Scratch Foundation 的商标。
