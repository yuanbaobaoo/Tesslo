# 架构

## 目标

在 HarmonyOS 上运行 Scratch 编辑器，所有源码在仓库内，产物只有 HAP（桌面三系统
另有安装包）。宿主不包含 Electron 或 ArkTS 业务壳：编辑器是一份 Web 应用，
跑在系统 ArkWeb 里，平台能力由 Rust 经 Tauri command 提供。

## 分层

```text
package.json                 仓库级脚本与工具链
pnpm-workspace.yaml          pnpm 工作区声明（成员只有 apps/ui）
core/                        唯一 Rust 库 crate
core/src/engine/             引擎语义：model/ scheduler/ primitives/ value/
                             compiler/ audio/ blocks/ frame/ paint/ render/ svg
core/src/host/               宿主能力：store/ assets/ link（仅原生编译）
core/src/abi/                wasm ABI：project/ control/ tick/ render/ blocks/
                             audio/ sound/ svg/ paint/ color/ encode
core/src/bin/                trace / bench 原生 CLI
apps/                        Tauri 应用根（Cargo.toml / Cargo.lock / tauri.conf.json /
                             tauri.dev.conf.json 在这一层；后者是 dev 身份配置变体）
apps/src/                    Rust 壳（lib.rs / main.rs / projects.rs），以及 build.rs、
                             capabilities/、icons/（build.rs 用 [package] build 指定，
                             能力文件经 capabilities_path_pattern、图标经 bundle.icon 指向）
apps/ui/                     独立 Vue 项目（package.json / tsconfig / vite 配置）
apps/ui/src/engine           引擎胶水：wasm 会话、帧解码、.sb3/.tess 编解码
apps/ui/src/platform         宿主桥（唯一允许 import Tauri 的目录）
apps/ohos/                   鸿蒙壳工程（ArkTS + hvigor；一次性脚手架生成后
                             入库手工维护，BLE 桥、EntryAbility、蓝牙权限在此）
apps/gen/                    tauri-build 生成物目录，只有随编译重建的 schemas/（不入库）
apps/.taurignore             tauri dev 的监听排除规则
resources/media              离线素材源（内容寻址，构建时同步进 UI）
tests/                       跨模块测试与金标准 fixtures
```

应用身份：正式包名 `io.github.yuanbaobaoo.tesslo` 在 `apps/tauri.conf.json`
（`identifier`）与 `apps/ohos/AppScope/app.json5`（`bundleName`）保持一致；
真机调试使用 dev 包名 `io.github.yuanbaobaoo.tesslo.dev`——hvigor 侧由 dev
product 覆盖，Rust 侧经 `TAURI_CONFIG` 合并 `apps/tauri.dev.conf.json`，
与正式版同机共存。

依赖方向只有一条：`apps/ui 的 editor/stage → @/engine → 无`；`@/platform →
@tauri-apps/api`（且 @/engine 不得反向依赖 @/platform）；`apps → core/src/host → core/src/` 之外没有反向边
（引擎不做 IO）。未声明的跨包依赖由 pnpm
的 `isolated` 链接器在编译期拦住；"只有平台层能碰 Tauri""引擎层不反向依赖平台层"
这两条由 code review 守。

## 运行链路

```text
Tauri OHOS 宿主工程（apps/ohos，ArkTS，手工维护）
  └─ WebView ── apps/ui（内嵌前端，custom-protocol）
        ├─ CoreSession（wasm）── core/（tesslo_core.wasm）
        ├─ Canvas2D / WebGL 渲染器（消费 Rust 显示列表）
        └─ WebAudio 播放（音频解码在 Rust，混音与输出交给浏览器）
  └─ Rust 宿主（apps 的 Rust 壳）── 项目库 / 素材 / 导出等 Tauri commands
```

- UI 只经 `apps/ui/src/platform` 调宿主，不直接 import Tauri API。
- 引擎每拍产出二进制帧（magic + version + 目标状态 + 命令），TS 侧只解码。
- 播放与混音走浏览器 Web Audio 节点；Rust 负责解码、效果数学与 WAV 编码。

## 构建链路（鸿蒙 HAP）

壳工程方案：ohrs 交叉编译 + hvigor 壳工程打包，不经过 Tauri CLI
（`scripts/ohos-*.ts` 都是对工具链的薄封装）：

```text
pnpm ohos:build
  ├─ pnpm build:ui：wasm/素材同步 + Vite 构建
  ├─ ohrs build --arch arm64 [--release] --dist target/ohrs-dist --
  │    --features custom-protocol：Rust 壳编成 .so，拷进
  │    apps/ohos/entry/libs/arm64-v8a/（只拷 .so）；
  │    dev 身份经 TAURI_CONFIG 合并 apps/tauri.dev.conf.json（编译期内嵌）
  ├─ ohpm install
  └─ hvigorw assembleHap -p product=<p> -p buildMode=<...>
       （三个 product 都走这步；release 用 release，其余用 debug）
```

命令入口见 [构建与打包](build.md)。

## 端口

| 端口  | 监听方       | 用途                                               |
| ----- | ------------ | -------------------------------------------------- |
| 20113 | ArkTS BLE 桥 | Rust `core/src/host/link` 与系统蓝牙之间的命令通道 |

只绑定回环地址。Scratch Link 的 WebSocket 服务由 Rust（`core/src/host::link`）
在宿主进程内提供，不再使用独立可执行文件。

## 启动顺序

1. Tauri 宿主启动，注册 command（`project_*` / `link_*` / `host_info` 等）。
2. WebView 加载 `apps/ui/dist`（custom-protocol），页面取 `wasm/tesslo_core.wasm`。
3. 页面创建 `CoreSession`，加载项目，按 `setTimeout(16ms)` 驱动 tick
   （ArkWeb 不派发 `requestAnimationFrame`，帧率由核心 `stepTime` 决定）。

## 技术选择

- **Rust 引擎 + wasm 出口**：跨平台同一份语义；原生 CLI 供差分与基准。
- **Tauri 而非 Electron**：HAP 不包含 Electron 运行时与可写代码内存权限，
  包体与启动链路都更小。
- **pnpm + Node**：包管理走 pnpm（`isolated` 链接器顺带守住包边界），
  脚本与测试直接用 Node 执行 `.ts`，不额外引入构建器。
- **oxlint**：与 Vite 8 共用的 Oxc 前端，替代 ESLint 那套 5 个依赖。
