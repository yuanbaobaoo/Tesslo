# 架构

## 目标

在 HarmonyOS 上运行 Scratch 编辑器，所有源码在仓库内，产物只有 HAP（桌面三系统
另有安装包）。宿主不包含 Electron 或 ArkTS 业务壳：编辑器是一份 Web 应用，
跑在系统 ArkWeb 里，平台能力由 Rust 经 Tauri command 提供。

## 分层

```text
apps/ui                      Vue 3 + TS 编辑器 / 播放器 / 作品库（Vite）
apps/desktop                 Tauri 2 宿主（Rust，独立 Cargo 工作区）
apps/desktop/gen/ohos        Tauri-OHOS 生成的 ArkTS 工程（生成物，不手改）
packages/engine              Rust 引擎：模型 / 调度 / 原语 / 编译 / 渲染 /
                             积木 / 画板 / SVG / 音频 + wasm ABI
packages/host                Rust 宿主能力：项目库 / 素材寻址 / Link 协议
packages/runtime             TS 引擎胶水：wasm 会话与帧解码 + .sb3/.tess 编解码
packages/platform-adapter    TS 宿主桥（唯一允许 import Tauri 的包）
resources/media              离线素材源（内容寻址，构建时同步进 UI）
tests/gold                   行为金标准 fixtures
```

依赖方向只有一条：`apps/ui → runtime / platform-adapter`；`platform-adapter →
@tauri-apps/api`；引擎与宿主之间没有依赖（引擎不做 IO）。未声明的跨包依赖由 pnpm
的 `isolated` 链接器在编译期拦住，`scripts/check-boundaries.mts` 兜住
"声明了但方向不对"的情况。

## 运行链路

```text
Tauri OHOS 工程（ArkTS，生成）
  └─ WebView ── apps/ui（内嵌前端，custom-protocol）
        ├─ CoreSession（wasm）── packages/engine（tesslo_engine.wasm）
        ├─ Canvas2D / WebGL 渲染器（消费 Rust 显示列表）
        └─ WebAudio 播放（音频解码在 Rust，混音与输出交给浏览器）
  └─ Rust 宿主（apps/desktop）── 项目库 / 素材 / 导出等 Tauri commands
```

- UI 只经 `platform-adapter` 调宿主，不直接 import Tauri API。
- 引擎每拍产出二进制帧（magic + version + 目标状态 + 命令），TS 侧只解码。
- 播放与混音走浏览器 Web Audio 节点；Rust 负责解码、效果数学与 WAV 编码。

## 端口

| 端口  | 监听方       | 用途                                        |
| ----- | ------------ | ------------------------------------------- |
| 20113 | ArkTS BLE 桥 | Rust `link-engine` 与系统蓝牙之间的命令通道 |

只绑定回环地址。Scratch Link 的 WebSocket 服务由 Rust（`packages/host::link`）
在宿主进程内提供，不再使用独立可执行文件。

## 启动顺序

1. Tauri 宿主启动，注册 command（`project_*` / `link_*` / `host_info` 等）。
2. WebView 加载 `apps/ui/dist`（custom-protocol），页面取 `wasm/tesslo_engine.wasm`。
3. 页面创建 `CoreSession`，加载项目，按 `setTimeout(16ms)` 驱动 tick
   （ArkWeb 不派发 `requestAnimationFrame`，帧率由核心 `stepTime` 决定）。

## 技术选择

- **Rust 引擎 + wasm 出口**：跨平台同一份语义；原生 CLI 供差分与基准。
- **Tauri 而非 Electron**：HAP 不包含 Electron 运行时与可写代码内存权限，
  包体与启动链路都更小。
- **pnpm + Node**：包管理走 pnpm（`isolated` 链接器顺带守住包边界），
  脚本与测试直接用 Node 执行 `.ts`，不额外引入构建器。
- **oxlint**：与 Vite 8 共用的 Oxc 前端，替代 ESLint 那套 5 个依赖。
