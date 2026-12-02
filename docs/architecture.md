# 架构

## 目标

在 HarmonyOS 上运行 Scratch 兼容编辑器，所有源码在仓库内。鸿蒙产物是 HAP，
桌面三系统走 Tauri 常规构建（安装包打包未验证，见[构建与打包](build.md)）。
编辑器是一份 Web 应用，鸿蒙侧跑在系统 ArkWeb 里，平台能力由 Rust 经
Tauri command 提供给前端。

## 分层

```text
package.json                 仓库级脚本与工具链
pnpm-workspace.yaml          pnpm 工作区声明（成员只有 apps/ui）
core/                        唯一 Rust 库 crate（tesslo-core）
core/src/engine/             引擎语义：model/ scheduler/ primitives/ value/
                             compiler/ audio/ blocks/ 与 frame.rs paint.rs
                             render.rs svg.rs
core/src/host/               宿主能力：store/ assets/ link/（文件与网络 IO，
                             仅原生编译）
core/src/abi/                wasm ABI：project/ control/ tick/ render/ blocks/
                             audio/ sound/ svg/ paint/ color/ encode
core/src/bin/                trace / bench 原生 CLI
apps/                        Tauri 应用根（Cargo.toml / Cargo.lock / tauri.conf.json /
                             tauri.dev.conf.json / .taurignore；独立 Cargo 工作区，
                             经 [patch.crates-io] 锁定 Tauri 社区 fork）
apps/src/                    Rust 壳 tesslo-desktop：lib.rs / main.rs / projects.rs，
                             以及 build.rs、capabilities/、icons/（build.rs 由
                             [package] build 指定，能力文件经 capabilities_path_pattern、
                             图标经 bundle.icon 指向 src/ 下）
apps/ui/                     独立 Vue 项目（package.json / tsconfig / vite 配置）
apps/ui/src/engine           引擎胶水：wasm 会话、帧解码、.sb3/.tess 编解码（formats/）
apps/ui/src/platform         宿主桥（唯一允许 import Tauri 的目录）
apps/ohos/                   鸿蒙壳工程（ArkTS + hvigor，入库并手工维护；
                             ArkTS 蓝牙桥、EntryAbility 与蓝牙权限在此）
apps/gen/                    tauri-build 生成物目录，只有随编译重建的 schemas/（不入库）
apps/.taurignore             tauri dev 的监听排除规则（只盯 Rust 一侧）
resources/media              离线素材源（1328 个文件，内容寻址，构建时同步进 UI）
resources/library-meta/      sprites / backdrops / costumes / sounds 四份清单
tests/                       跨模块测试与金标准 fixtures
```

依赖方向只有一条：`apps/ui 的 editor/stage → @/engine → 无`；`@/platform →
@tauri-apps/api`（且 @/engine 不得反向依赖 @/platform）；`apps → core/src/host → core/src/` 之外没有反向边
（引擎不做 IO）。未声明的跨包依赖由 pnpm
的 `isolated` 链接器在编译期拦住；"只有平台层能碰 Tauri""引擎层不反向依赖平台层"
这两条由 code review 守。

## 模块地图（core/src/engine）

引擎语义都在 `core/src/engine`，这一层不碰文件与网络，wasm32 与原生都能编译。
各子模块职责（按源码注释）：

| 模块          | 职责                                                            |
| ------------- | --------------------------------------------------------------- |
| `model/`      | 项目模型：目标、积木、变量与列表                                |
| `scheduler/`  | 调度器：节拍与线程推进（`Runtime` / `Thread` / 时钟）           |
| `compiler/`   | 积木 → IR → 执行体（`Program`）；让出点对齐官方 sequencer       |
| `primitives/` | 叶子积木行为：data / looks / motion / pen / sensing / sound     |
| `value/`      | 值语义：`Cast`、数值格式化与比较                                |
| `render.rs`   | 渲染：drawable 账本、图层顺序与平台无关的显示列表；命中测试     |
| `blocks/`     | 积木排版：把积木 JSON 排成可绘制的显示列表                      |
| `svg.rs`      | SVG 栅格化：矢量造型转 RGBA（resvg）                            |
| `paint.rs`    | 画笔 / 画板软件光栅核心：RGBA 画布、圆头线条、矩形/椭圆、油漆桶 |
| `audio/`      | WAV 解码与软件混音、声音效果                                    |
| `frame.rs`    | 二进制帧协议 v1：每拍把目标状态与命令写给宿主                   |

`core/src/host/`（store / assets / link）是唯一做文件与网络 IO 的部分，只在原生
构建里编译；`core/src/abi/` 是 wasm32 出口，只做 C ABI 与内存视图。

## 应用身份

正式与 dev 两套身份并存，两包可同机安装：

|          | 正式                           | dev                                |
| -------- | ------------------------------ | ---------------------------------- |
| 包名     | `io.github.yuanbaobaoo.tesslo` | `io.github.yuanbaobaoo.tesslo.dev` |
| 桌面名   | `Tesslo`                       | `Tesslo-dev`                       |
| 配置位置 | `apps/tauri.conf.json`         | `apps/tauri.dev.conf.json`         |

- 鸿蒙侧包名在 `apps/ohos/AppScope/app.json5` 的 `bundleName`，必须与
  `identifier` 一致；dev 的桌面名 `Tesslo-dev` 由
  `apps/ohos/entry/build-profile.json5` 的 dev target 覆盖。
- dev 身份的合并机制：构建 dev 包时脚本经环境变量 `TAURI_CONFIG` 把
  `apps/tauri.dev.conf.json` 合并进 Rust 侧（Tauri 官方的配置合并机制，
  tauri-build 在编译期读取）。
- 版本号现状不统一：根 `package.json` 与 `apps/ohos/AppScope/app.json5` 为
  1.1.2（`versionCode` 1000007）；`apps/tauri.conf.json` 的 `version`、
  `apps/ui/package.json` 与两个 Rust crate 均为 0.1.0。是否统一由维护者决定。

## 宿主能力

前端访问宿主的唯一出口是 `apps/ui/src/platform/`（仓库内只有这里 import
`@tauri-apps/api`）。Rust 壳在 `apps/src/lib.rs` 注册以下 Tauri command：

| 类别     | command                                                                                                                                                                                                                                                                     |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 宿主信息 | `host_info`                                                                                                                                                                                                                                                                 |
| 外设连接 | `link_discover`、`link_connect`                                                                                                                                                                                                                                             |
| 项目库   | `storage_root`、`project_list`、`project_create`、`project_read`、`project_save`、`project_meta`、`project_rename`、`project_duplicate`、`project_delete`、`project_set_favorite`、`project_set_liked`、`project_record_view`、`project_snapshots`、`project_snapshot_read` |
| 项目素材 | `project_asset`、`project_write_asset`、`project_assets`                                                                                                                                                                                                                    |
| 导出     | `project_export_sb3`、`project_export_html`                                                                                                                                                                                                                                 |

项目库实现在 `core/src/host/store/`（目录即工程，保存前留快照），素材存储在
`core/src/host/assets/`（`md5.ext` 内容寻址）。外设链路：Rust
`core/src/host/link/` 提供 Scratch Link 协议，鸿蒙侧经 ArkTS 蓝牙桥
（`apps/ohos/entry/src/main/ets/ble/BleTcpBridge.ets`，回环端口 20113）访问系统
蓝牙。

## 运行链路

```text
鸿蒙壳工程（apps/ohos，ArkTS + hvigor，手工维护）
  └─ WebView ── apps/ui（内嵌前端，custom-protocol）
        ├─ CoreSession（wasm）── core/（tesslo_core.wasm）
        ├─ Canvas2D / WebGL 渲染器（消费 Rust 显示列表）
        └─ WebAudio 播放（音频解码在 Rust，混音与输出交给浏览器）
  └─ Rust 宿主（apps 的 Rust 壳）── 项目库 / 素材 / 导出等 Tauri commands
```

- UI 只经 `apps/ui/src/platform` 调宿主，不直接 import Tauri API。
- 引擎每拍产出二进制帧（magic + version + 目标状态 + 命令），TS 侧只解码
  （`apps/ui/src/engine/wasm/`）。
- 播放与混音走浏览器 Web Audio 节点；Rust 负责解码、效果数学与 WAV 编码。
- 渲染有 Canvas2D 与 WebGL 两个后端；ArkWeb 不派发 `requestAnimationFrame`，
  播放循环用 `setTimeout(16ms)` 驱动。
- 格式：`.sb3` / `project.json` 双向；`.tess` 编解码在
  `apps/ui/src/engine/formats/`。

## 浏览器模式（dev:ui）

`pnpm dev:ui` 起 Vite 开发服务器（`http://localhost:5173`）。`App.vue` 检测不到
Tauri 宿主时 `host` 为 `null`：

- 可用：界面、编辑器交互、积木与舞台——wasm 从 `apps/ui/public/wasm/` 加载，
  需先经 `pnpm build:ui`（或手工同步脚本）生成。
- 不可用：作品库读写、文件选择、导出与外设连接，这些都依赖 Rust 壳的
  Tauri command。

## 构建链路（鸿蒙 HAP）

壳工程方案：ohrs 交叉编译 + hvigor 壳工程打包，全程不经过 Tauri CLI
（`scripts/ohos-*.ts` 都是对工具链的薄封装）：

```text
pnpm build:ui    前端 → apps/ui/dist；wasm 与素材 → apps/ui/public/
ohrs build       Rust 壳 → apps/target/ohrs-dist/arm64-v8a/libtesslo_desktop_lib.so
                 （编译期内嵌 ui/dist），拷到 apps/ohos/entry/libs/arm64-v8a/
ohpm install     在 apps/ohos 里
hvigorw assembleHap --mode module -p product=<p>
                 -p buildMode=<--release 时 release，默认 debug>
```

环境：`OHOS_NDK_HOME` 指向 `<CLT>/sdk/default/openharmony`，子进程 PATH 前置
`<CLT>/bin`（由 `scripts/ohos-common.ts` 拼装）。dev 身份经 `TAURI_CONFIG`
合并 `apps/tauri.dev.conf.json`（编译期内嵌）。

product 由 `apps/ohos/build-profile.json5` 声明（本机文件不入库；模板
`apps/ohos/build-profile.template.json5` 入库）：

| product | 签名           | 说明                                       |
| ------- | -------------- | ------------------------------------------ |
| default | 无             | 未签名 HAP                                 |
| release | release 签名组 | 上架证书与 Profile                         |
| dev     | dev 签名组     | 调试证书（绑定设备 UDID），包名为 dev 身份 |

命令入口与产物路径见 [构建与打包](build.md)。

## 端口

| 端口  | 监听方       | 用途                                               |
| ----- | ------------ | -------------------------------------------------- |
| 20113 | ArkTS BLE 桥 | Rust `core/src/host/link` 与系统蓝牙之间的命令通道 |

只绑定回环地址。Scratch Link 的 WebSocket 服务由 Rust（`core/src/host/link`）
在宿主进程内提供。

## 启动顺序

1. Tauri 宿主启动，注册 command（`project_*` / `link_*` / `host_info` 等）。
2. WebView 加载 `apps/ui/dist`（custom-protocol），页面取 `wasm/tesslo_core.wasm`。
3. 页面创建 `CoreSession`，加载项目，按 `setTimeout(16ms)` 驱动 tick
   （ArkWeb 不派发 `requestAnimationFrame`，帧率由核心 `stepTime` 决定）。

## 技术选择

- **Rust 引擎 + wasm 出口**：跨平台同一份语义；原生 CLI 供差分与基准。
- **Tauri 壳**：桌面三系统与鸿蒙共用一份 Tauri 配置与 Rust 宿主；鸿蒙依赖
  社区 fork 提供的 OHOS 版 wry / tao（版本对齐见[构建与打包](build.md)）。
- **pnpm + Node**：包管理走 pnpm（`isolated` 链接器顺带守住包边界），
  脚本与测试直接用 Node 执行 `.ts`，不额外引入构建器。
- **oxlint + oxfmt**：lint 与格式化，随 `pnpm install` 安装，无额外插件依赖。

## 已知遗留

以下为仓库当前存在的过渡产物，如实记录：

- `apps/ui/src/platform/` 里还保留 `harmony.ts`、`browser.ts`、`envelope.ts`
  与 `selectAdapter`：产品代码只用 `desktop.ts`，`harmonyAdapter` 只剩
  `tests/platform/read-bytes.test.ts` 在引用。
- `apps/ohos/assets/tauri.conf.json` 是脚手架遗留快照，不入库，没有代码读它。
- `.github/workflows/` 只有 PR 门禁（`test.yml`）；发布工作流文件当前不在本
  分支，发布规则见 `.agent/release-rule.md`（tag 触发、出未签名 HAP），待按
  规则重建（未验证）。上架签名的 HAP 与 `.app` 由本机 `pnpm ohos:release`
  产出，与 CI 发版是两条独立链路。
- `.tess` 只在导出时使用，项目以目录形式存储在项目库中。
