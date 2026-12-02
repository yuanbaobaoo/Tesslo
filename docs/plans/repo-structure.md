# 仓库结构：包边界与产物边界

> 状态：**P0a–P4 已完成（2026-12-01）**；**apps/ 目录布局已收敛
> （2026-12-02，见文末决策记录）**；工具链维持 **pnpm 12 + Node ≥24**
> （Bun 评估后未采用，见 7.6）；P5（Oxc 增量）未开工。
> 第 3 节「现状」记录的是收敛**前**的目录；文中指向旧包的链接已随目录删除改为
> 纯文字。描述已删除子系统的文档移入 `docs/archive/`。
> 分工：[P3-engine.md](P3-engine.md) 定"引擎用什么技术"；本文件只定
> "东西放在哪个目录、最终交出几个产物"。功能侧见
> [P3-features.md](P3-features.md)。
>
> 已达成：`packages/` **16 → 4 个包**（`engine` / `host` / `runtime` /
> `platform-adapter`），wasm 产物 **2 → 1 个**（`tesslo_engine.wasm`），
> lint 依赖 **5 → 1 个**（oxlint），素材移出 crate 到 `resources/`。

---

## 1. 结论

```text
packages/
├─ engine/     Rust   引擎：模型 / 调度 / 原语 / 编译器 / 帧
│                     + render / blocks / paint / svg / audio
│                     + abi（wasm 出口）
│                     → 唯一产物 tesslo_core.wasm；另有两个原生 bin
├─ host/       Rust   宿主能力：项目库 / 素材寻址 / link
│                     → 供 apps/desktop 原生链接
├─ runtime/    TS     @tesslo/runtime：wasm 胶水 + 帧/布局/渲染解码 + 格式编解码
└─ platform/   TS     @tesslo/platform-adapter：宿主桥

resources/media/      素材数据（57 MB）与四份清单，从 packages/assets/ 移出
```

同时**删除** 4 项不属于架构的东西：

| 删除对象                                                                | 原因                                                              |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `packages/codegen`                                                      | 2,212 行源码，**零消费者**                                        |
| `packages/scratch-link`                                                 | C# .NET + JS 两套旧 Link 实现，已被 Rust `link-engine` 全覆盖     |
| `packages/audio-wasm` + `apps/ui/public/audio/tesslo-player-worklet.js` | 第二个 wasm 与自定义混音，浏览器原生能力已覆盖且更强（见第 5 节） |
| `packages/runtime/src/{bridge,facade,render}`                           | 1,462 行，只有自身的单元测试在引用                                |

根目录同时收敛（见第 7 节）：删 `.npmrc`（设置全重复且与实际生效值矛盾）、
删空目录 `vendor/`、重写 7 个配置与说明文件。

---

## 2. 判据：什么时候才该有独立包

**一个包边界必须对应一个"产物"或一条"不可谈判的依赖方向"。** 操作化为
四条，满足任意一条即可成立：

| #   | 判据                                 | 说明                                                      |
| --- | ------------------------------------ | --------------------------------------------------------- |
| 1   | 它是对外交付的产物                   | wasm / 可执行文件 / 可发布的 npm 包                       |
| 2   | 它承载一条非它不可的依赖约束         | 例如"这段代码不许 import Tauri"、"这段代码不许碰文件系统" |
| 3   | 它有两个以上独立消费者，且依赖集不同 | 例如同一份宿主能力既要给桌面壳，又要给鸿蒙壳              |
| 4   | 它需要独立版本与独立发布             | 本仓库全部 `private: true`，此条不适用                    |

反向判据（出现任意一条就不该建包）：

- 只有一个消费者，而且这个消费者和它一起改、一起测；
- 目录里不足 500 行；
- 拆开之后，为了让它能用，还要再写一个聚合层把几个包拼起来；
- 它存在的理由是"上游项目是这么分的"。

---

## 3. 现状

### 3.1 清单

`packages/` 下 16 个包（11 个 Rust crate + 5 个 npm 包），另有被忽略的
`target/`。

| 目录               | 类型    |            源码行数 | 对外产物                   | 唯一消费者                 |
| ------------------ | ------- | ------------------: | -------------------------- | -------------------------- |
| `core`             | Rust    |               8,728 | 2 个原生 bin               | core-wasm、自身 bin        |
| `core-wasm`        | Rust    | 1,708（含内联测试） | `tesslo_core.wasm` 3.1 MiB | apps/ui                    |
| `blocks`           | Rust    |               1,093 | —                          | core-wasm                  |
| `project`          | Rust    |               1,043 | —                          | apps/desktop               |
| `audio-engine`     | Rust    |                 962 | —                          | core-wasm、audio-wasm      |
| `link-engine`      | Rust    |                 581 | —                          | apps/desktop               |
| `render`           | Rust    |                 453 | —                          | core-wasm                  |
| `assets`           | Rust    |                 413 | —                          | project                    |
| `paint`            | Rust    |                 398 | —                          | core-wasm                  |
| `audio-wasm`       | Rust    |                 296 | `tesslo_audio.wasm` 89 KiB | apps/ui                    |
| `svg`              | Rust    |                 119 | —                          | core-wasm                  |
| `runtime`          | TS      |               2,999 | `@tesslo/runtime`          | apps/ui（仅其中 1,489 行） |
| `codegen`          | TS      |               2,212 | `@tesslo/codegen`          | **无**                     |
| `platform-adapter` | TS      |               1,105 | `@tesslo/platform-adapter` | apps/ui                    |
| `scratch-link`     | TS + C# |               1,032 | —                          | 一个兼容测试               |
| `formats`          | TS      |                 435 | `@tesslo/formats`          | apps/ui                    |

合计：Rust 15,794 行 / 11 个 crate；TS 源码 7,783 行 / 5 个包。
11 个 crate 里 8 个不足 1,100 行，4 个不足 500 行，最小 119 行。

### 3.2 病灶

**一、包边界 = 上游模块边界。**

[P3-engine.md](P3-engine.md) 的"全量 Rust 重写清单"是一张 12 行的
上游目录 → 包名映射表（`scratch-vm`→`core`、`scratch-render`→`render`、
`scratch-blocks`→`block-engine`、`scratch-paint`→`paint-engine`、
`scratch-audio`→`audio-engine`、`scratch-storage`→`assets`…）。
上游的 JS 目录结构，与"我们哪里需要独立边界"没有任何关系。

**二、建包被当成里程碑。**

git 记录显示 11 个 crate 集中在 11-30 至 12-01 的 36 小时内出现，且与
计划里的 checkbox 一一对应（`render` 对应 S1、`blocks` 对应 S2、`paint`
对应 S3、`audio-engine` 对应 S4、`svg` 对应 S5）。包成了进度证据，
不再是边界。

**三、一个目录被三套成员表管理。**

```text
pnpm 工作区      根目录，members: packages/* + apps/*
Cargo 工作区 1   packages/        （11 个 crate）
Cargo 工作区 2   apps/desktop/    （自带 [workspace] 与独立 Cargo.lock）
```

`pnpm-workspace.yaml` 里的 `!packages/core`、
`!packages/core-wasm` 是这一点的直接症状——排除项所指的两个目录根本
没有 `package.json`，属于历史残留。

**四、注册点太多，且已经失守。**

新增一个 TS 包今天要手改约 10 处：包的 `package.json`/`tsconfig.json`
各一份（4 个现有包的文件逐字相同）、根 `package.json` 的
`typecheck`/`test:unit`/`test:unit`、`eslint.config.mjs`
的 `boundaries/elements`、`boundaries/include`、`element-types` 的
`from` 与 `allow`、以及三处 `files:` glob。

失守的证据（均为当前状态）：

| 项                                   | 数量 | 说明                                                                         |
| ------------------------------------ | ---: | ---------------------------------------------------------------------------- |
| eslint 指向已删除目录的规则          | 9 处 | `packages/{app,state,ui,extensions}`、`apps/host/ohos/web/`                  |
| `node_modules/@tesslo/` 下的悬空软链 | 6 个 | 指向 `apps/tesslo`、`packages/{state,link,protocol-tests,scratch-link-ohos}` |
| 不在任何脚本里的测试文件             | 2 个 | `blockly-bridge.test.ts`、`compat-roundtrip.test.ts`                         |

`compat-roundtrip.test.ts`（格式往返金测）本来应该常跑，R6 删除兼容套件
时被静默漏掉——因为它从来没有被显式登记，只是曾经"顺手匹配到某个 glob"。

### 3.3 已经付掉的代价

| 代价                       | 数据                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 有一个包是纯死代码         | `codegen` 2,212 行源码 + 486 行测试，全仓库零 import                                                                                                                                      |
| 有一个包的近一半是死代码   | `runtime` 源码 2,999 行，其中 1,462 行（49%）只有自身测试引用；`VmFacade` 在 UI 里一次都没出现                                                                                            |
| 边界是假的                 | `core-wasm` 顶部写着"这里只做 C ABI 与内存视图，不放语义"，实际是 1,622 行、50 个导出、横跨 6 个域：运行时 + 皮肤账本 + 画笔缓冲 + SVG 栅格化 + WAV 解码 + 积木布局全在同一个 `STATE` 里  |
| 同一个 crate 编两次        | `audio-engine` 既链进 `core-wasm`，又靠 `audio-wasm` 单独出一个 89 KiB 产物                                                                                                               |
| `packages/` 已不是源码目录 | 磁盘 1.9 GB：`target/` 1.5 GB、`scratch-link/` 406 MB、`assets/library` 57 MB                                                                                                             |
| 文档互相矛盾               | [architecture.md](../architecture.md) 描述 ArkTS 壳与 20114 端口；[ide-architecture.md](../archive/ide-architecture.md) 描述已删除的 React 布局；只有 [P3-engine.md](P3-engine.md) 是新的 |

---

## 4. 目标结构

### 4.1 目录

```text
packages/
├─ engine/
│   Cargo.toml                       crate tesslo-engine，crate-type = ["cdylib", "rlib"]
│   src/{model,scheduler,primitives,value,compiler,frame}.rs
│   src/{render,blocks,paint,svg,audio}/      ← 原 render/blocks/paint/svg/audio-engine
│   src/abi/                                  ← 原 core-wasm（含 worklet 无关的声音编辑导出）
│   src/bin/{trace,bench}.rs                  ← 原 core 的 bin
├─ host/
│   Cargo.toml                       crate tesslo-host
│   src/{project,assets,link}/                ← 原 project/assets/link-engine
├─ runtime/
│   package.json                     @tesslo/runtime
│   src/wasm/                                 ← 原 runtime/src/wasm（保留）
│   src/formats/                              ← 原 packages/formats
└─ platform/
    package.json                     @tesslo/platform-adapter（原样）

resources/media/                     ← 原 packages/assets/library（57 MB / 1,328 文件）
resources/library-meta/              ← 原 packages/assets/library-meta（四份素材清单）
```

素材数据眼下躺在 `packages/assets/` 里，但 Rust 的 `assets` crate 只做内容寻址
存储（`lib.rs` / `name.rs` / `store.rs`），从不读那 57 MB；唯一读它的是构建
脚本 [sync-media-library.mts](../../scripts/sync-media-library.mts)。**素材是
构建输入，不是 crate 内容**，所以移出 `packages/`。

### 4.2 每个边界为什么保留

| 包         | 保留它的理由                                                                                                                                   | 对应判据   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `engine`   | 唯一产出 `.wasm` 的地方；另有两个原生 bin 供差分与基准                                                                                         | 判据 1     |
| `host`     | 唯一做 IO 的地方（项目库/素材/link）。引擎必须保持"无文件系统依赖"，否则 wasm 产物会被污染                                                     | 判据 2     |
| `runtime`  | 交付物是 npm 包；零平台依赖，可在 node 测试、Vite 页面、单文件播放器三处复用                                                                   | 判据 1 + 2 |
| `platform` | 唯一允许 `import @tauri-apps/api` 的地方。强制手段是 **pnpm 隔离**（未声明的依赖在 `node_modules` 里根本不存在，tsc/Vite 直接报错），不是 lint | 判据 2     |

`runtime` 与 `platform` 不可合并：合并会把 `@tauri-apps/api` 拖进引擎
胶水，使 `runtime` 无法在 node 里裸跑测试、也无法在纯浏览器里运行。

这条边界实际由两层机制守住（已实测）：

| 层                | 拦住什么                     | 机制                                                                                                               |
| ----------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| pnpm 隔离         | **没声明的**跨层依赖         | `nodeLinker: isolated`：`apps/ui/node_modules` 里只有它自己声明的包，`@tauri-apps` 不在其中，`import` 直接解析失败 |
| eslint boundaries | **声明了但不该用**的跨层依赖 | 实测：`runtime` 跨包 import `platform-adapter` 会报 `boundaries/element-types`                                     |

单靠 eslint 守不住这条——`boundaries/element-types` 只检查**已声明元素之间**
的 import，`@tauri-apps/api` 是外部包，不在其列（实测：`apps/ui` 直接
`import '@tauri-apps/api/core'`，eslint 零报错）。要补上这一环，需在 P0c 里加一条
`no-restricted-imports`。

TS 与 Rust 必须并列、不能互相嵌套，理由有三条：

1. **两套互不相容的依赖解析**：pnpm 按目录建 `node_modules` 软链，cargo
   按 workspace 成员表。同一个目录被两套成员表管理，就会再出现
   `!packages/x` 这类排除项，以及 3.2 里那 6 个悬空软链。
2. **`.wasm` 不是包的一部分，是构建产物**：它由
   [sync-core-wasm.mts](../../scripts/sync-core-wasm.mts) 拷到
   `apps/ui/public/wasm/`（已被 `.gitignore` 忽略），有三个消费者——
   `@tesslo/runtime`、音频输出、单文件 HTML 播放器导出。
3. **两条版本轴、两套发布闸门**：TS 走 `pnpm test` / `typecheck`，
   Rust 走 `cargo fmt/clippy/test`，各自有自己的版本常量。

### 4.3 被拒绝的方案

| 方案                                                                                        | 拒绝理由                                                                       |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 全部合成 1 个 Rust crate                                                                    | `host` 的 `fs` 依赖会进 wasm 产物                                              |
| 保留 `render`/`blocks` 独立                                                                 | 只有 `core-wasm` 一个消费者；`render` 反向依赖 `core` 的类型，边界本来就不成立 |
| 保留 `formats` 独立                                                                         | 435 行、单一消费者、与 `runtime` 同发布节奏                                    |
| 按 [ide-architecture.md](../archive/ide-architecture.md) 加 `crates/engine/scratch/` 中间层 | 只是把同样的碎片装进一个文件夹                                                 |
| `runtime` 与 `platform` 合并                                                                | 会把 `@tauri-apps/api` 拖进引擎胶水                                            |
| crate 嵌进 npm 包（或反过来）                                                               | 见 4.2 中 TS/Rust 并列的三条理由                                               |

---

## 5. wasm 产物：为什么只能有一个

### 5.1 AudioWorklet 的定位

AudioWorklet 允许在**音频渲染线程**上运行自定义 JS：由硬件时钟驱动，
每 128 帧调一次 `process()`。存在的理由是"主线程一卡（Vue 渲染、wasm
tick、积木布局），自己算的声音就爆音"。

它的代价是：音频线程是**另一个 JS 全局环境**（`AudioWorkletGlobalScope`），
拿不到主线程的任何 JS 对象与 `WebAssembly.Instance`/`Memory`，只能
`postMessage` 传字节。

### 5.2 现状：两个 wasm 文件、三条播放路径

现状：主线程实例化 `tesslo_core.wasm`（3.1 MiB）；音频线程因为无法复用
该实例，又单独实例化一份 `tesslo_audio.wasm`（89 KiB）。后者的导出实际
装着**两件互不相干的东西**：

| 导出                                              | 干什么                             | 消费者                   | 需要 worklet 吗 |
| ------------------------------------------------- | ---------------------------------- | ------------------------ | --------------- |
| `tesslo_audio_new/alloc/stop/stop_all/active/mix` | 逐样本混音                         | worklet                  | 是              |
| `tesslo_sound_effect_frames/samples`              | 反放 / 淡变 / 响轻 / 快慢 / 机器人 | 声音编辑器（**主线程**） | 否              |
| `tesslo_sound_wav_bytes`                          | 编码 WAV                           | 声音编辑器（**主线程**） | 否              |

而页面里实际存在三条播放路径：

|                    | ① 原生 Web Audio 节点                                                                             | ② worklet + JS 混音   | ③ worklet + Rust 混音 |
| ------------------ | ------------------------------------------------------------------------------------------------- | --------------------- | --------------------- |
| 代码位置           | [stage/audio.ts](../../apps/ui/src/stage/audio.ts) `createBufferSource` + `Gain` + `StereoPanner` | worklet 内 173 行     | `tesslo_audio.wasm`   |
| 谁做混音           | 浏览器音频引擎                                                                                    | 手写                  | 手写                  |
| 音量 / 音高 / 声像 | ✅                                                                                                | ✅                    | ✅                    |
| 淡入淡出           | ✅ `linearRampToValueAtTime`                                                                      | ❌                    | ❌                    |
| 循环               | ✅ `source.loop`                                                                                  | ❌ 写死 `loop: false` | ❌ 同左               |
| 额外产物           | 无                                                                                                | +173 行 JS            | +89 KiB wasm          |

也就是说：**worklet 把浏览器已经做得更好的事（重采样、混音）用 Rust
重做了一遍，代价是丢掉淡入淡出与循环。**

### 5.3 Rust 管音频的哪一半

| 事情                                               | 性质                               | 归属                                                       |
| -------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------- |
| WAV 解码、重采样、效果数学、WAV 编码               | 纯函数，可单测、可移植             | ✅ Rust（`engine::audio`）                                 |
| 声音命令的时长与时机（`play until done` 何时结束） | 引擎语义                           | ✅ Rust 核心（按 `sampleCount / rate` 计算，现行实现不变） |
| 采样级播放与混音                                   | 硬件时钟驱动，浏览器音频引擎的本职 | ✅ 浏览器 Web Audio 节点                                   |

所以音频收敛为：**Rust 保留解码与效果数学（在 `engine` 的主 wasm 内），
播放交回原生 Web Audio 节点，`audio-wasm` 与 worklet 一并删除。**

> **已定（2026-12-01，维护者确认）**：接受"播放交回原生 Web Audio 节点"。
> 保留的验证项只有一个——全量切换后在模拟器与真机各复验一次声音语义，
> 见第 8 节风险表。

### 5.4 收敛后的归属

| 代码                                                               | 去处                                                                                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `tesslo_sound_effect_*` / `tesslo_sound_wav_bytes`                 | 先迁进 `packages/core-wasm`（当前 ABI 所在），P1 随 crate 合并进 `engine/src/abi/`；随主 wasm 走（主线程使用） |
| 混音器（`audio-engine` 的 voice / mix 部分）                       | 删除；`decode_wav` 与 `effects` 保留（重采样按是否仍被引用一并清理）                                           |
| `apps/ui/public/audio/tesslo-player-worklet.js`                    | 删除                                                                                                           |
| [stage/audio.ts](../../apps/ui/src/stage/audio.ts) 的 worklet 分支 | 删除，只保留原生节点路径                                                                                       |
| `build:audio-wasm` 脚本与 `build:ui` 里的调用                      | 删除                                                                                                           |
| `packages/audio-engine/src/effects.rs` 出处注释                    | 保留（它记录的是官方效果语义，与播放路径无关）                                                                 |

---

## 6. 迁移阶段

每阶段独立可交付；前一阶段验证不通过不进入下一阶段。

### P0a 清理死代码（不改任何活代码路径）

- [x] `packages/scratch-link/` 整目录删除（216 个入库文件 / 406 MB）
- [x] `tests/conformance.test.js` 删除（唯一 import `scratch-link/src` 的地方）
- [x] `scripts/build-link-csharp.ts` 删除（已无任何脚本引用）
- [x] `scripts/toolchain.lock.json` 删除 `packages/scratch-link/ohos-net/runtime`
      条目（约 47 MB 下载目标）
- [x] **先**新建 `test:unit` 脚本接住 `tests/cross-platform.test.js` 与
      `tests/dev-emulator.test.js`（二者测的是 `scripts/ohos-common.ts`，
      与 Link 无关，只是被 `test:link` 的 `tests/*.test.js` glob 顺带卷进来），
      **再**删除 `test:link` 脚本
- [x] `packages/codegen/` 删除，并清掉根 `package.json` 的 `typecheck`
      / `test:unit` 里对它的引用
- [x] `packages/runtime/src/{bridge,facade,render}/` 删除，同步清掉
      `packages/runtime/src/index.ts` 的导出与对应单测
- [x] `tests/blockly-bridge.test.ts` 删除（测的就是上面删除的桥）
- [x] `tests/compat-roundtrip.test.ts` **接回** `test:unit`
- [x] 音频收敛（按 5.4）：删除 worklet、`packages/audio-wasm/`、
      `audio.ts` 的 worklet 分支、`build:audio-wasm`；
      `tesslo_sound_effect_*` / `tesslo_sound_wav_bytes` 移入
      `packages/core-wasm/src/lib.rs`（P1 再随 crate 合并进 `engine/src/abi/`）
- [x] lint 配置的 9 处失效引用——随 P0c 删除 `eslint.config.mjs` 一并消失
- [x] 清掉 `node_modules/@tesslo/` 下 6 个悬空软链（重新 `pnpm install` 即可）
- [x] `pnpm-workspace.yaml` 删掉两条失效的
      `!packages/core`、`!packages/core-wasm` 排除项

**验证**：`pnpm test`、`pnpm lint` 绿；`pnpm build:ui` 产物中只剩
`wasm/tesslo_core.wasm`；模拟器与真机各复验一次声音播放（含淡入淡出、
循环、多个声音同时播放）与设备面板。

**回退**：本阶段不触碰活代码语义；任一项失败按单项回退。

### P0b 验收

- [ ] `pnpm test` / `pnpm lint` 绿
- [ ] 模拟器：设备面板"发现 1 个设备 / 已连接 1 个服务"（走 `FakeAdapter`）
- [ ] 模拟器 + 真机：声音播放、淡入淡出、循环、停止全部
- [ ] `packages/scratch-link` 已不存在；`packages/` 磁盘占用从 1.9 GB 降到
      约 1.5 GB（剩余为 `target/` 构建缓存，P0c 一并清理）

### P0c 根目录与工具链配置（已完成 2026-12-01）

- [x] 删除 `.npmrc`：5 项设置与 `pnpm-workspace.yaml` **全部重复**，且
      `node-linker=hoisted` 与 `nodeLinker: isolated` 互相矛盾；实测生效值
      是 `isolated`，说明该文件一直被静默忽略
- [x] 删除空目录 `vendor/`（0 B 残留）
- [x] 删除 `build/`（477 MB）与根目录 `target/`（901 MB）：均为本地构建
      残渣，已被 `.gitignore` 忽略；后者是历史上在**根目录**跑 cargo 的
      产物，而 Cargo 工作区在 `packages/`
- [x] 重写 `pnpm-workspace.yaml`：删失效的
      `!packages/core`、`!packages/core-wasm` 两条排除项；删
      `overrides.upath`（已无消费者）；`allowBuilds` 清掉依赖树中不存在
      的 5 项；`minimumReleaseAgeExclude` 里的 `eslint-plugin-vue` 条目一并移除
- [x] 重新生成 `pnpm-lock.yaml`
- [x] **替换 lint 工具链（ESLint → Oxlint）**：
    - [x] 删除 5 个依赖：`eslint`、`typescript-eslint`、
          `eslint-plugin-boundaries`、`eslint-plugin-vue`、`globals`
          （连带移除 258 个传递依赖）
    - [x] 安装 `oxlint` ^1.95.0（1 个包）；`pnpm lint` 拆成
          `lint:code`（`oxlint .`）+ `lint:boundaries`（边界脚本）
    - [x] 写 [.oxlintrc.json](../../.oxlintrc.json)：`correctness` 类规则按
          error 处理，只保留 `no-unused-vars` 一条显式规则，并排除生成物与原型
    - [x] 新增 `scripts/check-boundaries.mts`
          替代 `eslint-plugin-boundaries`，同时承担"`@tauri-apps/api` 只许
          `platform-adapter` 使用"的检查
    - [x] 删除 `eslint.config.mjs`
    - [x] **切换前对照**：同一批 90 个文件，ESLint 与 Oxlint 均报 0 error /
          0 warning，文件覆盖率一致（Oxlint 侧 `number_of_files: 90`）
    - [x] 保留 `vue-tsc` 与 `tsc`：类型检查不在这次替换范围内
    - [ ] 编辑器接入 oxlint LSP（VS Code 扩展）——需要本机编辑器安装，未做
- [ ] 重写 [package.json](../../package.json) 的脚本集，与 P0a 的删改对齐
      ——仅改动了 lint 相关脚本，其余待 P0a 删除 `test:link` 等
- [x] 重写 [.gitignore](../../.gitignore)：清掉 `apps/host/`、`vendor/scratch/`、
      `build-output/` 等失效条目
- [x] 重写 [.gitattributes](../../.gitattributes)：素材 EOL 规则改指
      `packages/assets/library/**`
- [x] 重写 [.env.example](../../.env.example)：C# 桥的脚本引用改为
      `scripts/build-link-csharp.ts`
- [x] 重写 [.github/workflows/test.yml](../../.github/workflows/test.yml)：
      描述与新 lint 一致
- [x] 重写 [README.md](../../README.md)：按 Rust 引擎 + Vue UI + Tauri 壳重写

**实施中修正的一处判断**：原计划用 `no-restricted-imports` 替代 Tauri 边界，
实测 oxlint 1.95 **未实现该规则**（写进配置也不报错）。因此边界检查全部由
`scripts/check-boundaries.mts` 承担：包间依赖方向、`@tauri-apps/api` 唯一入口、
相对 import 越出包目录三类，已用负向探针验证可拦截。

**验证**：`pnpm lint` 绿（oxlint 0 问题 / 90 文件 + 边界检查通过）；
`pnpm typecheck` / `typecheck` / `typecheck` 绿；
`node_modules` 仍为 isolated 布局。

### P1 合并 Rust crate（10 → 2）

- [x] `core` + `render` + `blocks` + `paint` + `svg` + `audio-engine`
      → `engine`（`src/render/`…，`use tesslo_render::` 改 `use crate::render::`）
- [x] `core-wasm` 的 ABI 出口 → `engine/src/abi/`，
      `crate-type = ["cdylib", "rlib"]`
- [x] `core` 的 `[[bin]]` → `engine/src/bin/`
- [x] `project` + `assets` + `link-engine` → `host`
- [x] 更新 `packages/Cargo.toml` 的 `members` 与 [apps/Cargo.toml](../../apps/Cargo.toml)
      的 path 依赖
- [x] 保持模块名与旧 crate 名 1:1（便于对照 P3-engine 的重写清单）

**验证**：`cargo fmt --check` / `cargo clippy -D warnings` / `cargo test`
绿；`pnpm test:runtime` 绿；`tesslo_core.wasm` 体积与现状 3.1 MiB 相当
（允许小幅变化，需记录实测值）。

**回退**：`git mv` 反向即可；此阶段不改变任何模块内部逻辑。

### P2 合并 TS 包（3 → 2）

- [x] `packages/formats/src/` → `packages/runtime/src/formats/`
- [x] 更新 `apps/ui` 对 `@tesslo/formats` 的 import
- [x] `compat-roundtrip.test.ts` 的 import 路径同步
- [x] 合并 4 份逐字相同的包级 `tsconfig.json`（见第 9 节第 4 项）

**验证**：`pnpm typecheck` / `pnpm test:unit` 绿；`pnpm build:ui` 绿。

### P3 素材移出 crate

- [x] `packages/assets/library/` → `resources/media/`
- [x] `packages/assets/library-meta/` → `resources/library-meta/`
- [x] [sync-media-library.mts](../../scripts/sync-media-library.mts) 改数据源路径
- [x] 确认 `host::assets` 只保留内容寻址存储逻辑，不再包含任何素材数据

**验证**：`pnpm sync:media-library` 后角色/背景/造型/声音数量不变
（341 / 85 / 896 / 354）；`pnpm build:ui` 绿；模拟器打开素材选择器条目数不变。

### P4 文档同步

- [ ] [architecture.md](../architecture.md)：整篇重写（现描述 ArkTS 壳、
      20114 端口、`packages/app`，均已不存在）
- [ ] [ide-architecture.md](../archive/ide-architecture.md)：目录规划与依赖规则按本文重写
- [ ] [P3-engine.md](P3-engine.md)：`分层与包` 一节改为指向本文
- [ ] [link-port.md](../archive/link-port.md)：C# 链路整节删除
- [ ] [plans/README.md](README.md) 与 [docs/README.md](../README.md) 加入本文索引

### P5 Oxc 工具链的可选增量（不在本轮）

> 本轮的 ESLint → Oxlint 替换放在 **P0c**。P5 只剩三件可选的加分项，各自独立，
> 不做也不影响主线。

**P5a 类型感知（+1 个包）**

- [ ] 装 `tsrs`（Rust，TS 7.1）或 `oxlint-tsgolint`（Go，TS 7.0），实测二选一
- [ ] 在 `.oxlintrc.json` 打开 `typescript/no-floating-promises`、
      `typescript/no-misused-promises`
- [ ] 触发条件：如果担心丢掉"漏写 await"这类守卫，就加；否则可以不装

**P5b 格式化（+1 个包）**

- [ ] 引入 Oxfmt，先出一份"全量格式化会改动多少文件"的报告
- [ ] 落一次全量格式化提交（单独提交，便于 `git blame` 跳过）
- [ ] 触发条件：团队开始为格式吵架，或需要 CI 强制格式一致

**P5c `vp` 包装（可选）**

- [ ] **先验**：`vite-plus` 与 `apps/ui` 现有 `vite@8.4` 的共存方式——官方说
      它可替代 `vite` 依赖，若自带 Vite 就会有两份，必须先确认
- [ ] 在根目录新增 `vite.config.ts`（Vite+ 用根配置驱动全部命令）
- [ ] 把 `pnpm lint` 改为 `vp check`（`vp` 只出现在脚本内部，pnpm 仍是入口）
- [ ] 确认 `vp check` 的 tsgo 类型检查**不覆盖 `.vue`** 时，`vue-tsc` 仍独立运行
- [ ] 评估 `vp run` 的缓存对 cargo / HAP 脚本的安全性（见 7.4 路线 C）
- [ ] **不迁移** `node:test` 到 Vitest

---

---

## 7. 根目录与工具链配置

### 7.1 apps/ 与 packages/ 是什么关系

**不是"两个独立目录"，是三个相互重叠的工作区。**

```text
pnpm 工作区        根目录；成员 = packages/* + apps/*（凡有 package.json 的）
Cargo 工作区 A     packages/        11 个 crate，packages/Cargo.lock
Cargo 工作区 B     apps/desktop/    自带 [workspace]，apps/desktop/Cargo.lock
```

跨工作区的依赖只有一条：

| 消费者                     | 被依赖                                       | 方式                        |
| -------------------------- | -------------------------------------------- | --------------------------- |
| `apps/ui`                  | `@tesslo/{runtime,platform-adapter,formats}` | `workspace:*`               |
| `apps/desktop`             | `tesslo-project`、`tesslo-link-engine`       | `path = ../../packages/...` |
| `packages/*` 的 Rust crate | 彼此                                         | `path`                      |

`apps/desktop` 单独成 Cargo 工作区是**刻意的**：它要 pin Tauri 的社区 fork
（tauri / wry / tao 三个 git rev，见 [apps/Cargo.toml](../../apps/Cargo.toml)
的 `[patch.crates-io]`）。若并进 `packages/` 的工作区，这套 patch 会传染给
所有 Rust crate。代价是两份 `Cargo.lock`，可接受。

所以根目录下那些配置文件的职责是：**同时描述这两套成员表**。这正是它们
最容易失守的地方——下面 15 项里，只有 `rust-toolchain.toml` 与两个许可证
文件是干净的，其余全部与代码脱节。

### 7.2 逐文件：留 / 重写 / 删

| 文件                                                      | 作用                                                          | 现状问题                                                                                                                                             | 处置                                |
| --------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `package.json`                                            | pnpm 脚本入口（开发 / 调试 / 打包 / 签名 / 发布）+ 根 devDeps | 含待删脚本 `test:link`、`build:audio-wasm`；`typecheck`/`test:unit` 里逐一点名 4 个包                                                                | **重写**                            |
| `pnpm-workspace.yaml`                                     | 工作区成员 + pnpm 设置                                        | `!packages/core`、`!packages/core-wasm` 所指目录没有 `package.json`，排除项无效；`overrides.upath` 已无消费者；`allowBuilds` 有 5 项在依赖树中不存在 | **重写**                            |
| `pnpm-lock.yaml`                                          | 依赖锁                                                        | 仍有 scratch-link 的 workspace 条目                                                                                                                  | **重新生成**（不可删）              |
| `.npmrc`                                                  | pnpm 设置                                                     | 5 项与 `pnpm-workspace.yaml` 全重复；`node-linker=hoisted` 与 `nodeLinker: isolated` 冲突，实测生效 `isolated`，即该文件不生效                       | **删除**                            |
| `eslint.config.mjs`                                       | 曾是 TS / Vue / JS 的唯一静态检查，含包边界规则               | 已由 `.oxlintrc.json` + `scripts/check-boundaries.mts` 取代（见 7.2 末行与 7.4）                                                                     | **已删除**                          |
| `tsconfig.base.json`                                      | TS 编译基线，被 5 个文件继承                                  | `jsx: react-jsx` 是 React 时期残留（`apps/ui` 已自行 override 为 `preserve`）；4 个包的 `tsconfig.json` 逐字相同                                     | **重写**，并在 P2 合并包级 tsconfig |
| `rust-toolchain.toml`                                     | Rust 工具链 pin                                               | 正确且必要：`1.99.0` + `rustfmt`/`clippy` + `wasm32-unknown-unknown` 与 `aarch64-unknown-linux-ohos` 两个 target                                     | **保留**                            |
| `.gitignore`                                              | 忽略规则                                                      | 16 行指向已删的 `apps/host/`、`vendor/scratch/`                                                                                                      | **重写**                            |
| `.gitattributes`                                          | EOL 与二进制策略                                              | 引用已删的 `apps/tesslo/assets/fetched/**`                                                                                                           | **重写**                            |
| `.env.example`                                            | 构建脚本的环境变量示例                                        | 提到已删的 `build:link:csharp`                                                                                                                       | **重写**                            |
| `.github/workflows/test.yml`                              | PR 门禁（`pnpm lint` + `pnpm test`）                          | 注释仍写 scratch-link 协议一致性；会执行待删的 `test:link`                                                                                           | **重写**                            |
| `README.md`                                               | 项目说明                                                      | 整篇按 ArkTS 壳 + React + webpack 描述                                                                                                               | **重写**                            |
| `vendor/`                                                 | —                                                             | 空目录（0 B），`vendor/scratch` 删除后的残留                                                                                                         | **删除**                            |
| `build/`                                                  | 历史构建产物 477 MB                                           | 已无脚本写入，`.gitignore` 已忽略                                                                                                                    | **删除**（本地）                    |
| `target/`                                                 | 901 MB                                                        | 在根目录跑 cargo 的产物，与 `packages/target`（1.5 GB）重复                                                                                          | **删除**（本地）                    |
| `.hvigor/` `.pnpm-store/` `.idea/` `.zcode/` `.openidea/` | 工具缓存与 IDE 配置                                           | 本地产物，不入库                                                                                                                                     | 保留本地                            |
| `LICENSE` `NOTICE`                                        | 许可证与声明                                                  | —                                                                                                                                                    | **保留**                            |
| `.oxlintrc.json`（新增）                                  | oxlint 规则集：`correctness` 类按 error，排除生成物与原型     | —                                                                                                                                                    | **已新增**                          |

### 7.3 谁检查什么：lint 的分工

先把一个前提说清楚：**这个仓库不是纯 Rust 项目**，按入库行数统计：

| 代码                             |   行数 | 文件数 | 检查工具                                                                             | 现状                          |
| -------------------------------- | -----: | -----: | ------------------------------------------------------------------------------------ | ----------------------------- |
| Rust                             | 16,361 |     39 | `cargo fmt --check` + `cargo clippy -D warnings` + `cargo test`（`pnpm check:core`） | 有，且是 `-D warnings` 硬门禁 |
| TypeScript                       | 17,654 |     76 | `tsc --noEmit` + eslint                                                              | 有                            |
| Vue                              |  8,486 |     12 | `vue-tsc` + eslint                                                                   | 有                            |
| JS / MJS（构建脚本、测试）       |  2,324 |     18 | eslint                                                                               | 有                            |
| ArkTS（`apps/desktop/gen/ohos`） |    833 |      9 | 无                                                                                   | 生成物，eslint 已 ignore      |

**TS + Vue + JS 合计 28,464 行，是 Rust 的 1.7 倍。** rustfmt / clippy 看不见
这 65% 的代码，所以 eslint 不是"给 Rust 项目配的 JS 工具"，而是**另一半产品
代码的唯一静态检查**。

eslint 在这里实际承担三件事，价值差别很大：

| 职责                 | 规则                                                           | 能否用 `tsc` 替代                                 | 判断                                            |
| -------------------- | -------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------- |
| 包边界               | `boundaries/element-types`                                     | ❌ 不能。tsc 只判断类型可解析，不判断"从哪一层来" | **保留，核心价值**                              |
| 类型感知的异步正确性 | `no-floating-promises`、`no-misused-promises`                  | ❌ 不能。tsc 不做这类流分析                       | **保留，核心价值**                              |
| 风格与未用变量       | `consistent-type-imports`、`no-unused-vars`、`vue/html-indent` | 部分（`noUnusedLocals` 可替代一项）               | 保留 `no-unused-vars`；缩进交给格式化工具或不管 |

**当前实测状态**：`pnpm lint` 覆盖 90 个文件，**0 error / 0 warning / exit 0**。
存量已经清干净，工具本身不带来噪音。

**本轮处理：直接换掉，不做最小修复。** 动机不是性能（5 秒不构成痛点），是
**依赖面**——现在为了 lint 一个 90 文件的目录，装了 5 个包：

| 现在装的 5 个包            | 作用                     | 换成 Oxlint 后                                                |
| -------------------------- | ------------------------ | ------------------------------------------------------------- |
| `eslint`                   | lint 引擎 + 配置系统     | ← **`oxlint` 本身**                                           |
| `typescript-eslint`        | TS 解析器 + 类型感知规则 | ← oxlint 的 `typescript` 插件（类型感知需另加后端包，见 7.4） |
| `eslint-plugin-boundaries` | 包边界                   | ← pnpm 隔离 + `no-restricted-imports`                         |
| `eslint-plugin-vue`        | `.vue` 模板规则          | ← oxlint 原生解析 `<script>`；模板规则暂无，而当前产出 0 告警 |
| `globals`                  | 各环境的全局变量表       | ← oxlint 内置环境识别                                         |

**5 个包 → 1 个包**（若要类型感知，再 +1 个后端包 = 2 个）。这就是本轮要做的事。

### 7.4 三条可选路线（已核查，2026-12）

> 上一版结论里写过"oxlint 不支持类型感知规则"——**这个说法在 2026 年已经过期**。
> 而且当时漏掉了更大的一个选项：**Vite+（`vp`）**。

#### 路线 A：换掉 ESLint —— Oxlint（**本轮执行**）

|          | 现状（ESLint 9）                         | Oxlint + Oxfmt                                                                                                                                                                             |
| -------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 类型感知 | ✅ 原生                                  | ✅ `--type-aware`，覆盖 typescript-eslint 62 条类型感知规则中的 60 条；后端 `tsrs`（Rust，TS 7.1）或 `tsgolint`（Go，TS 7.0）                                                              |
| `.vue`   | ✅ `eslint-plugin-vue`                   | ⚠️ Oxlint 只 lint `<script>`，**模板链式规则还没有**；Oxfmt 的 Vue SFC 格式化是近期才落地的                                                                                                |
| 包边界   | ✅ `eslint-plugin-boundaries`            | ❌ 原生没有；该插件**无法**跑在 oxlint 的 JS 插件层（不暴露模块解析器），且 oxlint 1.95 **未实现** `no-restricted-imports`（实测写进配置不报错）。改用 `scripts/check-boundaries.mts` 承担 |
| 格式化   | ❌ 没有（`vue/html-indent` 产出 0 警告） | ✅ Oxfmt（新能力）                                                                                                                                                                         |
| 依赖数   | 5 个                                     | 1 个（+1 类型后端）                                                                                                                                                                        |

模块模板规则的缺失在本仓库几乎无损：我们只开了 `vue/html-indent`、
`vue/script-indent` 两条，且在 90 个文件上产出 **0 警告**。

#### 路线 B：接 Vite+（`vp`）作为命令包装

> **已在本仓库实测（vite-plus@1.8.0，试装后已回退）**：`vp lint -c .oxlintrc.json .`
> 与现有 `oxlint .` 完全一致（90 文件 / 119 规则 / 0 问题）；但代价同样实测到——
> 新增 **77 个依赖**、`node_modules/.pnpm` 里出现**两份 vite**（vite-plus 自带
> 8.3.x，`apps/ui` 用 8.4.0）、`vp check` 默认要格式化 **226 个文件**（含
> `.agent/*.md`、`README.md`、`apps/desktop/gen/ohos/**` 与 `tests/gold/*.json`），
> 只看产品源码也有 **61/64 个文件会被重排**。

Vite+ 1.0 于 **2026-09-28** 发布，MIT，周下载接近 200 万。一个 `vp` 命令覆盖
本地开发周期的 9 件事：

| 命令                       | 做什么                             | 底层                  |
| -------------------------- | ---------------------------------- | --------------------- |
| `vp check`                 | 格式化 + lint + 类型检查一次跑完   | Oxfmt + Oxlint + tsgo |
| `vp dev` / `vp build`      | dev server / 生产构建              | Vite 8 + Rolldown     |
| `vp test`                  | 单元 / 组件 / 浏览器测试           | Vitest                |
| `vp pack`                  | 库构建与独立二进制                 | tsdown                |
| `vp run`                   | 带缓存、识别 monorepo 的任务运行器 | Vite Task             |
| `vp install`               | 用**项目自己的包管理器**装依赖     | 你选的包管理器        |
| `vp env`                   | Node 版本管理                      | Vite+                 |
| `vp create` / `vp migrate` | 建项目 / 迁移现有项目              | —                     |

官方定位的三个要点（原文口径）：**"既不是框架，也不是包管理器，更不是 Vite
的替代品"**；`vp install` 用"项目自选的包管理器"；一个 `vite.config.ts`
配置全部。也就是说它可以套在现有 pnpm 工作区外面，不必替换 pnpm。

但它能接管本仓库多少？按现有脚本分类：

| 脚本类别                                   | 条数 | Vite+ 能否接管                         |
| ------------------------------------------ | ---: | -------------------------------------- |
| web 构建 / lint / 类型检查                 |    5 | ✅ `vp build`、`vp check`              |
| 测试（全部是 `node:test`）                 |    4 | ⚠️ `vp test` 是 Vitest，迁移是另一件事 |
| Rust（cargo fmt/clippy/test、wasm 构建）   |    6 | ❌                                     |
| 鸿蒙打包与签名（hvigor / devecocli / HAP） |    5 | ❌                                     |
| 素材与 wasm 同步                           |    2 | ❌                                     |

**`vp` 能接管的约 1/4，其余 3/4 是 pnpm 驱动的 Rust 与 OHOS 流程。**

#### 路线 C：用 `vp` 当任务入口（pnpm 仍在底下）

用 `vp install` / `vp dev` / `vp test` / `vp build` / `vp run` 作为日常入口，
pnpm 继续做包管理与工作区。

**先纠正一个说法：这条路与 pnpm 没有技术冲突。** `vp install` 的官方定义就是
"用项目自己的包管理器装依赖"，它转手给 pnpm；`vp run` 也只是读 `package.json`
的 `scripts` 自己跑，不剥夺 `pnpm <script>`。两者可以并存。

真正的代价是三条，都可验证：

1. **`vp run` 的缓存对多语言脚本不安全**。它按"本次任务用到的文件 / 参数 /
   环境变量"判定命中，而 `test:runtime` 依赖 `cargo build` 产物、
   `build:ohos` 依赖 OHOS SDK 与签名材料与所连设备——这些都不在它的
   输入记录里。缓存命中而底层产物已变，就是缓存了错误结果。规避方式是把这类
   脚本排除出缓存，但那等于放弃 `vp run` 一半的价值。
2. **根目录要新增 `vite.config.ts`**。Vite+ 的设计是"项目根一个
   `vite.config.ts` 配置全部命令"；本仓库根目录现在没有，只有
   [apps/ui/vite.config.ts](../../apps/ui/vite.config.ts)。
3. **两个入口并存的管理成本**：文档、CI、新人上手都要写清"什么时候用哪个"。
   这不是冲突，是秩序成本。

另外两条与路线 B 共有的待验证项：

4. **`vite-plus` 是否自带 `vite`**。官方表述是"一个 `vite-plus` 依赖替代
   `vite`/`vitest`/`eslint`/`prettier` 一堆"，而 `apps/ui` 自己声明了
   `vite@^8.4.0`。若两边版本不同，就是两份 Vite。**未验证。**
5. **`vp check` 的类型检查走 tsgo**，`.vue` 的类型检查是否覆盖**未验证**
   （现在由 `vue-tsc` 做，实测 2.57 秒）。

#### 三条路线的取舍

|                               | 路线 A（组件）     | 路线 B（vp 包装）                  | 路线 C（vp 工作流）                  |
| ----------------------------- | ------------------ | ---------------------------------- | ------------------------------------ |
| 动到的入口                    | 只动 `lint` 脚本   | 只动 `lint` 脚本                   | 日常命令换成 `vp`                    |
| 新增依赖                      | `oxlint`（+ 后端） | `vite-plus`                        | `vite-plus`                          |
| 与 pnpm 的关系                | 无关               | 不冲突（`pnpm lint` → `vp check`） | **不冲突**：`vp install` 转手给 pnpm |
| 根目录 `vite.config.ts`       | 不需要             | 需要                               | 需要                                 |
| 是否带来格式化                | ✅                 | ✅                                 | ✅                                   |
| 是否带来任务缓存              | ❌                 | ✅（可只对 web 脚本用）            | ✅                                   |
| 缓存对 cargo / HAP 脚本的安全 | —                  | 需排除                             | 需排除                               |
| `.vue` 类型检查               | 保持 `vue-tsc`     | **未验证**                         | **未验证**                           |
| 可回退                        | 容易               | 容易                               | 中等                                 |

**建议（按维护者 2026-12-01 的口径定）**：**路线 A 本轮就做**——目标是干掉
ESLint 那 5 个包，不是改善性能。路线 B（`vp` 包装）与路线 C（`vp` 当入口）
都不解这个题，等 A 落地后另行评估。

**唯一的硬阻塞是包边界**（路线 A/B 都受影响）。但结构收敛后它会自己消失：

- 目标结构中 `runtime` 的 `package.json` **没有任何依赖**；
- 3 个 element 之间的方向约束退化成"别往 `package.json` 里加不该有的依赖"；
- 这已由 pnpm 隔离在编译期拦住（见 4.2）。

剩下只需一条 `no-restricted-imports`，或十来行读 `package.json` 的 CI 脚本。

### 7.5 换不换：用本仓库的数字判断

| 指标             | 现在（ESLint 9）                                | 路线 A（Oxlint + Oxfmt） | 路线 B（Vite+）       |
| ---------------- | ----------------------------------------------- | ------------------------ | --------------------- |
| lint 耗时        | **5.0 秒** / 90 文件（实测 5.01 / 5.06 / 4.97） | 约 1 秒（官方基准 4.8×） | 约 1 秒               |
| 依赖             | 5 个                                            | 1 个（+1 类型后端）      | 1 个                  |
| 配置             | 170 行 `eslint.config.mjs`                      | 约 30 行 `.oxlintrc`     | 并入 `vite.config.ts` |
| 格式化           | 无                                              | ✅ 新增                  | ✅ 新增               |
| 类型感知覆盖     | 100%                                            | 60/62                    | 60/62                 |
| `.vue` 类型检查  | `vue-tsc`（2.57 秒）                            | `vue-tsc`（不变）        | **未验证**            |
| 与 Vite 8 的关系 | 两套解析前端                                    | 同一个 Oxc 前端          | 同一个工具栈          |

**耗时不是理由。** 5 秒 / 90 文件对一个本地门禁不构成痛点；换成约 1 秒省下的
4 秒，还不够一次 `cargo build` 的零头。

**依赖面才是理由。** 为 lint 这 90 个文件，现在装了 5 个包、维护一份 170 行、
已腐化 9 处的配置。Oxlint 是 1 个包、约 30 行 JSON，且与 Vite 8 共用同一套
Oxc 前端——这是本仓库唯一"同一件事用两套解析器"的地方。

**结论：换，已完成（P0c，2026-12-01）。** 当时把它排在 P5 的理由是"怕包边界
规则没有替代品"；核过 pnpm 隔离的实际效果后，这个顾虑不成立：

- 未声明的跨包依赖，pnpm 在编译期就拦住了（4.2 实测过）；
- 已声明但方向错的，用一条 `no-restricted-imports` + 一个读 `package.json`
  的 allow-list 脚本覆盖，十来行。

所以不需要等 P1/P2 合并完。

### 7.6 另一条轴：运行时与包管理器（Bun，评估后未采用）

前面三条路线动的是 lint / 格式化。Bun 是另一条轴——它替换 Node 运行时与 pnpm
包管理器，不碰 lint、格式化、类型检查。

#### 实测结论：能用，但不解决"配置太多"

2026-12-01 在真实仓库里整条切换并跑通过（Bun 1.4.5）：

| 环节            | 结果                                                                        |
| --------------- | --------------------------------------------------------------------------- |
| Tauri CLI       | `bun x tauri --version` → tauri-cli 2.13.0                                  |
| 仓库 TS 脚本    | `bun scripts/check-boundaries.mts` 直接跑通                                 |
| Vue + Vite 构建 | 构建成功，产物与 pnpm 下一致                                                |
| 测试            | `bun test` 跑通全部用例（`node:test` 风格文件无需改写）                     |
| 工作区          | 318 个包、约 1s；`--filter` 可用；`workspaces` 字段取代 pnpm-workspace.yaml |
| 依赖解析        | `oxlint`、`@types/node` 等按新锁重新解析（版本范围未改）                    |

净效果是**根配置少 2–3 个文件**（pnpm-lock / pnpm-workspace / .npmrc → bun.lock），
但 `.oxlintrc.json` 与 `tsconfig*` 一个都不会少：

- Bun 没有 linter，oxlint 的配置只能留在 `.oxlintrc.json`（实测 `package.json`
  里的 `"oxlint"` 字段不被读取）；
- Bun 不做类型检查，`tsconfig` 仍归 `tsc` / `vue-tsc`；
- `package.json` 是包清单而非配置文件，Bun 自己也在读它的 `workspaces`、
  `scripts`、`dependencies`——删掉后 `bun run` 直接报 "Script not found"。

#### 决定（2026-12-01）

维护者判断"换运行时"与"减少配置文件/依赖"不是同一件事，Bun 解决不了后者，
**回退到 pnpm + Node**。本文件第 1–6 节的结构收敛不受影响。

若将来重新评估，需要明确要减的目标是运行时、依赖数量、配置数量还是命令数——
先定目标再选工具。

### 7.7 小结

| 处置             | 数量 | 文件                                                                                                                                                   |
| ---------------- | ---: | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 保留原样         |    3 | `rust-toolchain.toml`、`LICENSE`、`NOTICE`                                                                                                             |
| 重写内容         |    8 | `package.json`、`pnpm-workspace.yaml`、`tsconfig.base.json`、`.gitignore`、`.gitattributes`、`.env.example`、`.github/workflows/test.yml`、`README.md` |
| 重新生成         |    1 | `pnpm-lock.yaml`                                                                                                                                       |
| 删除（入库）     |    2 | `.npmrc`、`eslint.config.mjs`                                                                                                                          |
| 删除（本地残留） |    3 | `vendor/`、`build/`、根 `target/`                                                                                                                      |
| 新增             |    2 | `.oxlintrc.json`、`scripts/check-boundaries.mts`                                                                                                       |

**`pnpm` 这一层不删也不换**：脚本入口、依赖管理、打包签名与发布流程都挂在
[package.json](../../package.json) 的 `scripts` 上，`rust-toolchain.toml` 只是给
cargo 固定版本，两者分工清晰。

**`eslint` 这一层本轮直接换掉**：它管的 90 个 TS/Vue/JS 文件不会少，与 Rust
的 clippy 仍是两条并行门禁。工具从 ESLint（5 个包）换成 Oxlint（1 个包），
配置从 170 行降到约 30 行，详见 7.3–7.5。

---

## 8. 风险与缓解

| 风险                                            | 缓解                                                                                                                                                              |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 合并后失去"一个 Scratch 模块一个包"的对照性     | 模块名与旧 crate 名 1:1 保留，并在 P3-engine 的重写清单里补一列"模块路径"                                                                                         |
| `git log --follow` 在合并点断开                 | 接受；合并提交信息里写明来源目录                                                                                                                                  |
| ArkWeb 上 `StereoPannerNode` 不可用             | 带淡变的命令已经在走原生节点路径，该路径本身可用；若单独启用时失败，改用两个 `GainNode` 模拟左右声道。**全量切换到原生节点后需模拟器 + 真机各复验一次（未验证）** |
| 音频改回原生节点后，某些 Scratch 声音语义对不上 | 语义清单：播放/停止/停止全部/音量/音高/声像/淡入淡出/循环。逐条在真机对照；时长判定仍由核心按 `sampleCount / rate` 计算，不受影响                                 |
| `engine` 变成约 1.3 万行的单 crate              | 这是合并的目的而非代价；文件仍按 [rust-rules.md](../../.agent/rust-rules.md) 5.1 控制在约 500 行以内，靠模块而非 crate 分层                                       |
| 一次性改动面过大                                | 按 P0a → P4 分阶段，每阶段独立可验证、可回退                                                                                                                      |

---

## 9. 待确认

1. **P0a 是否立即开工**：它只删死代码与旧实现，不改架构，与编辑器 UI
   的工作互不冲突。
2. **`scratch-link` 的 C# 部分**：直接删除（git 历史保留），还是先打一个
   `pre-structure-consolidation` tag 再删？建议后者。
3. **包级 `tsconfig.json` 的合并**：P2 后只剩 2 个 TS 包，是否把 4 份逐字
   相同的 `tsconfig.json` 收敛为一份 `tsconfig.packages.json`？
4. **Oxlint 的类型感知要不要跟上**：不装后端 = 1 个包，但没有
   `no-floating-promises` / `no-misused-promises`；装 `tsrs` = 2 个包，
   保住这两条"漏写 await"的守卫。二选一。
5. **格式化要不要一起上**：Oxfmt 是第 2 个包（与 oxlint 同属 Oxc 家族）。
   不上的话，本仓库继续没有格式化工具。
6. **Bun 是否做一次隔离 spike**：在独立目录验证 `pnpm install`（含 isolated
   linker）、`pnpm --workspace` 是否可替换 7 处 `pnpm --filter`。不改仓库，
   只出结论。

---

## 10. 决策记录：apps/ 目录——Tauri 应用与宿主工程（2026-12-02）

`apps/` 是 Tauri 应用根：`Cargo.toml` / `Cargo.lock` / `tauri.conf.json` /
`tauri.dev.conf.json` 都在这一层，Rust 壳源码落在 Cargo 默认的 `apps/src/`
（`lib.rs` / `main.rs` / `projects.rs`）。应用身份分两份：正式身份只在
`apps/tauri.conf.json`（`identifier` 为 `io.github.yuanbaobaoo.tesslo`、
`productName` 为 `Tesslo`）；dev 身份是它的配置变体
`apps/tauri.dev.conf.json`（`identifier` 为 `io.github.yuanbaobaoo.tesslo.dev`、
`productName` 为 `Tesslo-dev`），构建 dev 包时经 Tauri 官方的 `TAURI_CONFIG`
环境变量合并进 Rust 侧编译期配置。

```text
apps/                      Tauri 应用根
├─ src/                    Rust 壳（lib.rs / main.rs / projects.rs），Cargo 默认源码路径；
│                          构建脚本 build.rs、能力声明 capabilities/、图标 icons/ 一并收在这里
├─ ui/                     Vue 3 前端（自带 package.json / tsconfig / vite 配置；npm 包名 @tesslo/ui）
├─ ohos/                   鸿蒙壳工程（ArkTS + hvigor，入库并手工维护）
├─ gen/                    tauri-build 生成物目录：只有随编译重建的 schemas/，不入库
├─ .taurignore             Tauri CLI dev 监听的排除规则
└─ target/                 cargo 构建缓存（含 ohrs 中间产物 ohrs-dist/，不入库）
```

五条理由：

1. **构建脚本、能力声明与图标收进 `src/`**：让 `apps/` 根只保留清单与
   Tauri 配置。构建脚本用 Cargo 的 `[package] build = "src/build.rs"`
   指定；能力文件位置由 `tauri_build::Attributes::capabilities_path_pattern`
   指定（`src/capabilities/**/*`）；图标由 `bundle.icon` 指向 `src/icons`。
   Rust 源码本身落在 Cargo 默认的 `src/`，无需任何 path 覆盖。
2. **`gen/` 整体不入库**：里面只有 tauri-build 随编译重建的 capability
   schema（`gen/schemas/`），没有任何手写或部署产物依赖它。
3. **鸿蒙构建走壳工程方案，不经过 Tauri CLI**：`scripts/ohos-*.ts`
   （check / setup / build / sign / run / release）是工具链薄封装，构建链
   为 `pnpm build:ui` → `ohrs build --arch arm64`（ohos-rs 标准工具，
   Rust 壳编成 `.so` 拷进 `apps/ohos/entry/libs/arm64-v8a/`）→ `ohpm
   install` → `hvigorw assembleHap -p product=<p>`。签名与包名差异由
   `apps/ohos` 的 build-profile product 声明完成（该工程由 Tauri-OHOS
   工具一次性脚手架生成后入库，BLE 桥 `BleTcpBridge.ets`、
   `EntryAbility.ets`、`module.json5` 等都是手写内容；本机签名材料
   `build-profile.json5` 不入库）。Rust 侧 Tauri 配置是编译期
   `generate_context!()` 内嵌的，dev 身份用 `TAURI_CONFIG` 合并
   `apps/tauri.dev.conf.json`。`.toolchain/` 是 CLT 自愈安装的约定落点
   （env 脚本管理），整体不入库。
4. **npm 侧 Tauri 依赖与 Rust 侧同小版本**：Rust 侧 fork 的 `tauri` 是
   2.12.3，npm 侧用 `~` 锁 `@tauri-apps/api ~2.12.5`、
   `@tauri-apps/cli ~2.12.6`；桌面构建用 npm 的官方
   `@tauri-apps/cli`（`tauri build` 有跨包版本硬校验）。
5. **前端与鸿蒙工程作为 `apps/` 的两个子目录并列**：Tauri CLI 在
   `tauri dev` 时默认递归监听 Tauri 目录（`apps/`）下的所有子目录，任何
   文件变化都会重启原生窗口；`apps/.taurignore` 把 `ui/src/`、
   `ui/public/`、`ui/dist/`、`ohos/`、`dist/` 排除出监听，只留 Rust
   一侧。不能整目录忽略 `ui/`，因为 CLI 靠找到 `ui/package.json` 来
   识别前端目录。

配套约束：根目录必须有 `pnpm-workspace.yaml` 并声明 `apps/ui`——没有它
时，根目录的 `pnpm install` 不会安装 `apps/` 下的依赖（pnpm 12.25.1
实测复现）。
