# P3（引擎）：Rust 自研运行引擎架构

> 本文档描述引擎的**现行架构与验收口径**：模块组成、帧协议、wasm ABI、
> 调度与编译模型、已完成与未完成的能力。执行与验证的历史记录（交接
> 现场、阶段清单、Tauri-OHOS 验证）见
> [归档：p3-engine-handoff-2026-12.md](archive/p3-engine-handoff-2026-12.md)。
> 功能基线见 [plans/P1-baseline.md](plans/P1-baseline.md)，可编辑一体两面见
> [plans/P3-code-dual.md](plans/P3-code-dual.md)；构建、
> 测试与运行命令见 [../build.md](build.md)。

## 目标

1. **自研运行引擎（Rust）**：Tesslo 拥有"把 .sb3 跑起来"的全部实现——
   项目模型、值语义、编译执行、调度、原语、渲染决策、积木布局、画板、
   SVG 栅格化、音频解码，全部在 `core/`（仓库唯一 Rust 库 crate
   `tesslo-core`）；上游 Scratch 的执行栈不进生产包。
2. **兼容官方文件与技术路线**：`.sb3` / `project.json` 结构、官方 opcode
   语义、扩展 `getInfo()` ABI、表现语义。
3. **私有内容可降级**：Tesslo 私有积木在官方 Scratch 里显示为灰块，作品
   仍可运行与保存。
4. **一份 core、一份 Web UI、多壳承载**：wasm32 跑在页面内（WebView），
   原生核心链接进 Tauri 宿主；桌面三系统与鸿蒙共用同一份 Web UI 与
   wasm。
5. **无 GC 热路径**：每拍跨边界的是一份二进制帧，不是逐积木调用；运行
   状态全部由核心持有。

## 现状与锚点

### 仓库布局（引擎相关）

| 目录         | 内容                                                                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/`      | 唯一 Rust 库 crate `tesslo-core`：`engine/`（语义）、`abi/`（wasm C ABI）、`host/`（宿主能力，仅原生编译）、`bin/`（tesslo-trace / tesslo-bench）         |
| `apps/`      | Tauri 应用根：Rust 壳 `apps/src`（tesslo-desktop）、前端 `apps/ui`（Vue 3 + TS，npm 包 `@tesslo/ui`）、鸿蒙壳工程 `apps/ohos`（ArkTS + hvigor，手工维护） |
| `tests/`     | 单元与契约（`node --test`）、金标准（`tests/gold`，29 例）、语料（`tests/corpus`，24 例）、wasm 端到端（`tests/runtime-wasm.test.ts`）                    |
| `resources/` | 素材库：`media/`（文件名即 `md5.ext`）+ `library-meta/` 四份清单                                                                                          |
| `scripts/`   | `sync-core-wasm.mts`（构建并同步 wasm）、`sync-media-library.mts`、`ohos-*.ts`（鸿蒙构建 / 签名 / 装机）                                                  |

构建、测试与运行命令见 [../build.md](build.md)。

### 引擎组成（core/src）

| 模块                 | 职责                                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `engine/model/`      | 工程模型：目标、积木、变量、列表、广播、过程签名；解析走 serde_json `preserve_order`（保住 project.json 键序） |
| `engine/value/`      | Scratch 弱类型值语义（`Cast`），与官方 `src/util/cast.js` 逐条对应                                             |
| `engine/compiler/`   | 编译器：脚本图 → 指令执行体（`Expr` + `Instr`），产出帽子入口与过程表                                          |
| `engine/scheduler/`  | 调度器：节拍、线程、让出、warp、克隆、帽子启动                                                                 |
| `engine/primitives/` | 叶子原语：运动 / 外观 / 声音 / 侦测 / 运算 / 数据 / 画笔，`call()` 按 opcode 分发                              |
| `engine/frame.rs`    | 帧协议 v10 的编码                                                                                              |
| `engine/render.rs`   | 渲染决策：drawable 账本、图层、旋转与特效 → 显示列表；命中测试                                                 |
| `engine/blocks/`     | 积木布局：JSON → 显示列表（块 / 文本 / 槽位 / 连接点）+ 调色板文案规格                                         |
| `engine/paint.rs`    | 画板光栅：RGBA 画布、圆头线条 / 矩形 / 椭圆 / 油漆桶 / 撤销                                                    |
| `engine/svg.rs`      | SVG 栅格化（resvg，关字体子系统裁体积）                                                                        |
| `engine/audio/`      | WAV 解码、重采样、软件混音、声音效果                                                                           |
| `abi/`               | wasm C ABI 出口：16 个文件（其中 13 个含 `tesslo_*` 导出）、98 个 `tesslo_*` 导出                              |
| `host/`              | 宿主能力（仅原生编译）：项目库 `store/`、素材 `assets/`、外设 Link `link/`                                     |
| `bin/`               | `tesslo-trace`（逐拍轨迹输出）、`tesslo-bench`（基准）                                                         |

规模（2026-12-04 实测）：`core/src` 共 32,020 行（engine 18,092 / abi 3,025 /
host 10,597 / bin 289 / lib 17）。

### 产物与测试

- wasm 产物 `tesslo_core.wasm` ≈ 2.34 MB（实测 2,449,594 B，2026-12-04；
  resvg SVG 栅格化是主要增量），由 `scripts/sync-core-wasm.mts` 构建
  wasm32 并拷到 `apps/ui/public/wasm/`，不入库；`pnpm build:ui` 会先跑。
- 测试组成（`pnpm test`）：cargo test 368（另 9 个 ignored）；单元与契约 565；
  运行时 66（金标准 29 + wasm 通路 31 + 音乐互通 6）。金标准是官方引擎逐拍
  快照（每例 20 拍），`tests/gold.test.ts` 无需官方引擎即可回归。

### 引擎外的运行链路（集成方）

| 层       | 路径                                                               | 职责                                                                                                 |
| -------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| TS 胶水  | `apps/ui/src/engine/wasm/`                                         | 会话（`session.ts`）、帧解码（`frame.ts`）、显示列表解码（`render.ts`）、积木布局解码（`blocks.ts`） |
| 执行后端 | `apps/ui/src/stage/`                                               | Canvas2D（`canvas-renderer.ts`）与 WebGL（`webgl-renderer.ts`）按显示列表绘制；画笔层、气泡叠层      |
| 播放     | `apps/ui/src/stage/player.ts`、`apps/ui/src/player/PlayerView.vue` | 播放循环（ArkWeb 用 `setTimeout(16ms)` 驱动）、整屏播放器                                            |
| 音频输出 | `apps/ui/src/stage/audio.ts`                                       | Web Audio 播放；`.wav` 用核心解码（`tesslo_wav_decode`），其余走浏览器 `decodeAudioData`             |
| 格式     | `apps/ui/src/engine/formats/`                                      | `.sb3` / `.tess` 编解码                                                                              |
| 宿主桥   | `apps/ui/src/platform/`                                            | 前端唯一允许 import Tauri 的目录                                                                     |
| Rust 壳  | `apps/src`                                                         | 50 个 Tauri command：项目库、素材、导出、Link、宿主信息、系统权限                                    |
| 鸿蒙壳   | `apps/ohos`                                                        | ArkTS BLE 桥（回环端口 20113）+ hvigor 构建                                                          |

## 需求口径

### 引擎（维护者口径）

- **可以自研运行引擎，抛弃官方执行栈**（维护者已授权）。
- **必须兼容官方版本文件与技术路线**：文件（`.sb3` / `project.json`、
  素材按 `md5.ext` 内容寻址）、积木（官方 opcode 集合与语义、影子块与
  菜单块、自定义积木 mutation）、扩展（官方 `getInfo()` ABI、外设走
  Scratch Link 协议）、表现（舞台画面、造型与特效、声音、监视器的可见
  行为）。
- **凡 Tesslo 私有内容必须可降级**：官方 Scratch 打开时不得崩溃，未知
  积木显示为灰块，作品仍可运行与保存。

### 兼容契约（五条，可验收）

1. **文件**：`.sb3` 与 `project.json` 双向；素材 `md5.ext`；Tesslo 私有
   数据只以可选成员（`tesslo.json`）或在官方忽略的位置携带。
2. **积木**：官方 opcode 集合与语义逐条对齐；影子块、下拉菜单、动态
   菜单、自定义积木（mutation / proccode）齐全。
3. **扩展**：官方 `getInfo()` ABI；内置扩展 Rust 实现；第三方单文件
   扩展按官方策略加载；外设经 Scratch Link 协议（Rust 实现
   `core/src/host/link/`，鸿蒙经 ArkTS BLE 桥 20113）。
4. **表现**：造型切换、四类特效、图层顺序、尺寸与旋转中心、画笔、
   克隆体可见性、声音调度、监视器——由视觉与行为回归守。
5. **降级**：任何 Tesslo 私有积木，在官方 Scratch 里必须表现为"未知
   积木"（灰块），加载不崩、可运行其余部分、可保存。

行为回归基线：金标准快照（`tests/gold`，29 例 × 20 拍）+ 语料加载
（`tests/corpus`，24 例）+ wasm 端到端（`tests/runtime-wasm.test.ts`）。
官方引擎语义出处与对照方法见归档。

## 谁做什么

| 事情                                                         | 谁做                                                              |
| ------------------------------------------------------------ | ----------------------------------------------------------------- |
| 运行作品（模型 / 值 / 编译 / 调度 / 原语）                   | `core/src/engine/`（Rust）                                        |
| 渲染决策、命中测试、积木布局、SVG 栅格化、画板光栅、音频解码 | `core/src/engine/`（Rust），输出显示列表 / 像素 / PCM             |
| 画面执行（Canvas2D / WebGL）、声音输出                       | `apps/ui/src/stage/`（TS）                                        |
| 项目库、素材、导出、Link 宿主能力                            | `apps/src`（Tauri command）+ `core/src/host/`（Rust，仅原生编译） |
| 编辑器与播放器 UI                                            | `apps/ui/src/`（Vue 3 + TS）                                      |
| 鸿蒙蓝牙桥                                                   | `apps/ohos`（ArkTS，回环端口 20113）                              |

## 技术设计

### 双出口：wasm32 与原生

- **wasm32**：页面内运行时，各平台共用同一份产物；编辑器预览与播放的
  tick 都在这里。
- **原生**：`core` 直接链接进 Tauri 宿主（桌面与鸿蒙同构），经 Tauri
  command 提供项目读写、素材、导出、Link；**页面内不逐拍调用
  command**，tick 仍走 wasm，帧不经 IPC。
- **原生 CLI**：`tesslo-trace`（逐拍轨迹 JSON，供测试）与 `tesslo-bench`。
- wasm 出口是手写 `extern "C"`（ABI 版本 `tesslo_version()` = 1），不用
  wasm-bindgen；字符串 UTF-8，调用方分配 / 释放（`tesslo_alloc` /
  `tesslo_free` 成对），错误用返回码 + `tesslo_error_ptr/len` 取 UTF-8
  文本，panic 不跨界。

### 数据面：帧级边界

边界只走两条通道，避免逐积木跨界：

- **上行（宿主 → 核心）**：加载项目、编辑操作（位置 / 属性 / 旋转风格 /
  变量 / 造型的 patch）、输入事件（鼠标 / 键盘 / 点击）、询问回答、扩展
  回调的返回值。编辑是低频的。
- **下行（核心 → 宿主）**：每拍一帧：目标状态、监视器变量、运行中线程
  （含正在执行的块，供代码视图高亮与脚本发光）、本拍画笔与声音命令。
- **内存**：状态全部由核心持有；宿主只读帧缓冲（定长头部 + 顺序字段，
  `DataView` 直读，不反序列化 JSON），只持有稳定 ID，不持有目标对象。
- **编辑回写**：积木编辑改动 → 结构 patch（`tesslo_patch_target` 等）→
  核心原地生效，不整项目重载。

### 帧协议 v10

二进制、小端；头部 `u32 magic`（"TFSM"）+ `u32 version`（当前 10）+
线程数与目标数。目标状态携带：x / y / 方向 / 尺寸、可见 / 克隆体 / 舞台
标记、ID 与名字、气泡文本、当前造型 `md5ext`、变量值、列表数量、图层
下标、旋转风格（0 任意 / 1 左右翻转 / 2 不旋转）、画笔状态（是否初始化 /
落笔 + 五项数值）、图形效果；帧尾携带：本拍画笔命令（点 / 线段 / 清空）、
运行中线程（目标、正在执行的块 ID、结束标记）、本拍声音命令（播放 /
停止全部）。字段只增不删，新增字段升 version；解码侧先校验 magic /
version。精确字节序以 `core/src/engine/frame.rs` 头注释与实现为准。

### wasm ABI

98 个导出（2026-12-04 实测：`core/src/abi/` 逐文件统计 `#[unsafe(no_mangle)] pub extern "C" fn tesslo_*`，并与 `tesslo_core.wasm` 的导出表逐一对齐），按域分组（数量按 `core/src/abi/` 文件）：

| 域             | 文件         | 导出（示例）                                                                                                                                                                                                                                                                                                         | 数量 |
| -------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 会话与内存     | `mod.rs`     | `tesslo_version` / `tesslo_alloc` / `tesslo_free`                                                                                                                                                                                                                                                                    | 3    |
| 调度与帧       | `tick.rs`    | `tesslo_tick` / `tesslo_capture_frame` / `tesslo_frame_ptr/len` / `tesslo_error_ptr/len` / `tesslo_mouse` / `tesslo_key` / `tesslo_ask_question*` / `tesslo_set_variable` / `tesslo_patch_*` / `tesslo_set_timezone` / `tesslo_set_costume_size` / `tesslo_set_loudness` / `tesslo_running_threads` / `tesslo_steps` | 19   |
| 输入与问答     | `control.rs` | `tesslo_green_flag` / `tesslo_stop_all` / `tesslo_set_turbo` / `tesslo_click` / `tesslo_answer`                                                                                                                                                                                                                      | 6    |
| 工程加载与皮肤 | `project.rs` | `tesslo_load` / `tesslo_load_with_renderer`（声明宿主已接渲染器，尺寸类积木才生效）/ `tesslo_skin_register/clear`                                                                                                                                                                                                    | 4    |
| 渲染           | `render.rs`  | `tesslo_render_build` + `tesslo_render_ptr/len`（显示列表）/ `tesslo_hit_test` + `tesslo_hit_ptr/len`（命中目标）                                                                                                                                                                                                    | 6    |
| 积木布局       | `blocks.rs`  | `tesslo_blocks_layout` + `tesslo_blocks_ptr/len`                                                                                                                                                                                                                                                                     | 3    |
| SVG            | `svg.rs`     | `tesslo_svg_measure` / `tesslo_svg_rasterize` / `tesslo_svg_pixels` / `tesslo_svg_width/height` / `tesslo_svg_intrinsic_width/height`                                                                                                                                                                                | 7    |
| 画板           | `paint.rs`   | `tesslo_paint_new/load/pixel(s)/line/rect/ellipse/fill/erase_*/move_region/mark/clear/undo/width/height`                                                                                                                                                                                                             | 22   |
| 音频解码       | `audio.rs`   | `tesslo_wav_decode` / `tesslo_wav_samples/channels/sample_rate/frames`                                                                                                                                                                                                                                               | 5    |
| 声音效果与编码 | `sound.rs`   | `tesslo_sound_effect*` / `tesslo_sound_encode_wav` / `tesslo_sound_wav_bytes`                                                                                                                                                                                                                                        | 5    |
| 列表           | `list.rs`    | `tesslo_list_items` / `tesslo_list_length` / `tesslo_list_get_item/set_item/insert_item/delete_item` + `tesslo_list_text_ptr/len`                                                                                                                                                                                    | 8    |
| 文案与监视器   | `l10n.rs`    | `tesslo_l10n_ptr/len` / `tesslo_categories` / `tesslo_field_options` / `tesslo_monitor_label`                                                                                                                                                                                                                        | 5    |
| 音乐           | `music.rs`   | `tesslo_music_ptr/len` / `tesslo_music_menu` / `tesslo_music_preview` / `tesslo_music_samples`                                                                                                                                                                                                                       | 5    |

另有三个文件不含 `tesslo_*` 导出：`color.rs` 与 `host.rs` 声明 wasm **导入**，
`encode.rs` 是内存视图辅助（读文本 / 错误 / 二进制编码）。

wasm 导入（核心 → 宿主回调）两组：

- **扩展宿主**：`host_call(op, args)` → `host_result_len` →
  `host_result_copy` 两段式；实参按名字编码成 JSON，返回值按 JSON 回读
  （`core/src/abi/host.rs`）。
- **颜色侦测**：`tesslo_host_touching_color` / `tesslo_host_color_touching`
  （目标轮廓 + 颜色 + 容差，由宿主渲染器执行，`core/src/abi/color.rs`）。

### 执行模型：编译执行体

- **单路径**：每个目标的脚本图编译成指令序列
  （`Program { code, entries, routines }`），运行时只跑执行体，无解释器
  兜底。
- **控制流是指令**：repeat / forever / if / wait / glide / broadcast /
  过程调用等在编译器展开为 `Instr`（跳转、重复计数、让出、线程内计时器、
  克隆、广播、过程调用帧），不依赖 JS 生成器或函数调用栈。
- **一步 = 一次原语调用**：`Instr::Call` 调
  `primitives::call(opcode, args, …)`；表达式（`Expr`）只在求值时用，
  不单独计步。
- **线程是核心侧状态机**：持有起始块、目标、调用帧栈、warp 计时器、
  让出原因；推进到让出点或结束（`StepOutcome::Yielded / Done`），把最后
  执行的块 ID 写进帧供发光。
- **未知 opcode**：语句与表达式两条路径都会交给扩展宿主；宿主不认识时
  返回 0，脚本不断。

### 调度器规格

按官方 `_step` / `stepThreads` 的顺序逐条实现：

| #   | 规则                                                        | 语义出处                   |
| --- | ----------------------------------------------------------- | -------------------------- |
| 1   | 一拍 = `currentStepTime`（默认 60Hz，兼容模式 30Hz）        | 官方 `runtime.js`          |
| 2   | 拍内顺序：清停 → 边沿帽子 → 监视器 → 推进线程 → 发光 → 渲染 | 官方 `runtime._step`       |
| 3   | 线程推进预算 ≤ 75% × 节拍长度                               | 官方 `sequencer.WORK_TIME` |
| 4   | 任一积木请求重绘 → 本轮结束（warp 除外）                    | 官方 `sequencer`           |
| 5   | 非 warp 循环每轮让出                                        | 官方 `scratch3_control`    |
| 6   | warp 内 500ms 不因重绘让出，超时让出                        | 官方 `sequencer.WARP_TIME` |
| 7   | 三种停止（全部 / 本脚本 / 其他脚本）在任意两步之间生效      | 官方 `runtime` / `thread`  |
| 8   | 克隆体继承脚本与本地变量，上限 300                          | 官方 `runtime.MAX_CLONES`  |
| 9   | 广播并等待：等所有接收线程结束                              | 官方 `runtime`             |
| 10  | 计时类（wait / glide / say n 秒）用线程内计时器，不阻塞     | 各原语                     |
| 11  | 监视器在拍内固定时点刷新                                    | 官方 `runtime`             |
| 12  | 发光按块上报（核心的步天然带块 ID）                         | 本方案                     |

一处**有意差异**（状态等价）：官方把"已让出的线程"在同一拍里再推进
一遍（直到预算耗尽）；本实现把它标记为本拍不再推进、并结束本轮
（`core/src/engine/scheduler/runtime/mod.rs` 模块注释）。

时钟可注入：`TickClock` trait 由宿主 / 测试提供"每拍前进 stepTime、拍内
不变"的假时钟，保证一拍只跑一轮线程。

### 帽子与启动语义

- 帽子 9 种：绿旗、广播接收、克隆启动（`control_start_as_clone`）、
  `event_whengreaterthan` 边沿、碰到目标边沿、背景切换、角色点击、
  舞台点击、按键（实测 `core/src/engine/compiler/part2.rs` 与
  `core/src/engine/scheduler/runtime/`）。
- **重启 vs 忽略**：绿旗 / 点击 / 广播接收 / 背景切换属"重启已有线程"；
  按键 / 克隆启动 / 边沿属"忽略"（已有线程在跑时不重启）。
- **边沿帽子每拍先于线程推进求值**：谓词看到上一拍的时钟；只有
  "假 → 真"才起线程（首次为真也算上升沿）。
- **广播对每个目标各起一条线程**：广播帽子在克隆体上同样触发。
- **背景切换总会触发帽子**：即使名字没变。
- **按键帽子两步**：先启动匹配键的帽子，再启动 `any` 帽子。

### 原语与值语义

- 叶子原语在 `core/src/engine/primitives/`（运动 / 外观 / 声音 / 侦测 /
  运算 / 数据 / 画笔），`call()` 分发（2026-12-02 实测 **110 个唯一
  opcode**：含 8 个官方登记 no-op 的遗留积木（`motion_scroll_*` /
  `looks_setstretchto` 等）与 3 个菜单 opcode；另有 `operators_*` 拼写
  别名不计入）。
- 控制流、跨目标、过程与帽子共 46 类积木在编译器展开为指令（实测
  `core/src/engine/compiler/`）；与官方 146 个注册 opcode 清单的逐条
  对照在本轮未重做（**未验证**，见"未决事项"）。
- **像素级颜色侦测**（`sensing_touchingcolor` /
  `sensing_coloristouchingcolor`）经宿主回调实现：TS 侧 Canvas2D 用
  离屏场景 + 目标轮廓遮罩逐像素比较；WebGL 后端恒返回 false（回退
  Canvas2D）。
- **值语义**：`core/src/engine/value/cast.rs` 与官方 `src/util/cast.js`
  逐条对应（toNumber / toString / toBoolean / compare / 数字格式化）；
  坐标与计时全用 `f64`。
- **画笔语义**：状态惰性初始化；粗细 clamp 1..1200；色相 wrapClamp
  (0,100)（范围为 max-min+1）；绘制是命令流（`pen down` 立即点一个点，
  位移指令产线段），宿主按序画到共享画笔皮肤。
- **克隆体**：插在源角色"身后"占用执行位置；复制本地变量 / 列表（按值
  深拷贝），全局变量共享；上限 300。
- **JSON 键序必须保留**：工程解析开 serde_json `preserve_order`，绿旗
  脚本启动顺序与 project.json 书写顺序一致（`IndexMap` 保序）。
- **菜单块识别**：按"影子块 + 有字段"识别（`looks_costume` 等无 menu
  后缀），取第一个字段当字面量。

### 渲染决策与显示列表

- 渲染**决策**全部在 Rust（`core/src/engine/render.rs`）：drawable 账本、
  图层顺序、旋转风格（任意 / 左右翻转 / 不旋转）与缩放、透明度 / 亮度
  效果 → 平台无关显示列表；命中测试 `tesslo_hit_test` 同样在核心。
- 皮肤由宿主登记（`tesslo_skin_register(md5ext, id, w, h, rx, ry,
  resolution)`），核心只记账本不碰像素；SVG 造型经
  `core/src/engine/svg.rs`（resvg）栅格化后回填。
- **执行**在 TS（`apps/ui/src/stage/`）：Canvas2D 与 WebGL 两个后端消费
  同一份显示列表；WebGL 不可用时自动回退 Canvas2D。画笔命令画到共享
  画笔层，气泡画 2D 叠层。
- **旋转风格只影响绘制**：左右翻转固定 90° 且方向为负时 X 缩放置负；
  不旋转固定 90°。

### 积木布局

- `core/src/engine/blocks/` 把工程积木 JSON 排成显示列表：脚本按
  `(x, y)` 摆放、堆叠、C 形嵌套与底栏、槽位（字面量 / 菜单 / 报告器）
  文本与坐标、颜色、字号、连接点（吸附用）。ABI `tesslo_blocks_layout`，
  编辑期随时重排，不依赖运行时。
- 调色板文案规格在 `blocks/spec.rs`（实测覆盖 54 个 opcode 的文案 /
  形状 / 分类颜色）。
- 编辑交互（拖拽、吸附、删除拆出、撤销 / 重做、输入槽与报告器编辑）在
  Vue 侧（`apps/ui/src/editor/`），经布局 ABI 与 patch ABI 与核心交互。

### 画板、SVG 与音频

- **画板**（`core/src/engine/paint.rs`）：RGBA 直通 alpha 画布、
  source-over 混合、圆头线条 / 矩形 / 椭圆 / 油漆桶（连通区域）、撤销
  快照；ABI `tesslo_paint_*` 22 个导出；Vue 画板（`apps/ui/src/editor/`）
  调用。
- **SVG**（`core/src/engine/svg.rs`）：resvg 栅格化（等比 contain），读
  固有尺寸；画板 SVG 回填与舞台皮肤共用。
- **音频**（`core/src/engine/audio/`）：WAV 解码（PCM 8/16/24/32 位与
  IEEE float32、mono/stereo）、线性重采样、双声道软件混音、声音效果
  （音量 / 淡入淡出 / 机器人 / 快慢，语义对应官方声音编辑器）；核心只
  产出声音命令（播放 / 停止全部 + 音量 / 音高 / 声像效果），播放与输出
  在宿主 Web Audio（`apps/ui/src/stage/audio.ts`）；非 `.wav` 编码走
  浏览器 `decodeAudioData`。

### 扩展宿主

- **核心侧已完成**：`ExtensionHost` trait（`core/src/engine/scheduler/`）+
  wasm 两段式回调；未知 opcode 在语句与表达式两条路径交给宿主，实参按
  名字编码 JSON，返回值 JSON 回读；宿主不认识时返回 0。
- **内置扩展**：pen 已 Rust 化（8 个 opcode 实测，含颜色参数与
  `pen_setPenColorToColor` 的 RGB→HSV）；music / video sensing /
  text2speech / translate 未做。
- **第三方 JS 扩展（设计，未实现）**：按官方同一套策略——显式加载、
  每扩展独立 Web Worker、只暴露官方 API 子集、网络能力保留、无额外
  沙箱、加载后常驻；宿主由本仓库实现，只替换实现，不改变策略。JS 侧
  加载器（`getInfo` / `util` 适配 / Worker）**未做**。

### 壳集成与平台矩阵

- Vue 构建产物与 `tesslo_core.wasm` 由 Tauri WebView 加载；鸿蒙链路
  `pnpm build:ui` → `ohrs build`（Rust 壳编 `.so`，编译期内嵌 UI 产物）→
  `hvigorw assembleHap`，不经过 Tauri CLI（详见 [../build.md](build.md)）。
- Tauri Rust 侧 pin 社区 fork（`Darkatse/tauri` rev `ed12183`，鸿蒙所需
  wry / tao 配套），`apps/` 是独立 Cargo 工作区（`[patch.crates-io]`），
  与 `core/` 不合并。

| 平台                    | WebView                          | 壳 / 链路                          | 运行时                                      |
| ----------------------- | -------------------------------- | ---------------------------------- | ------------------------------------------- |
| Windows / macOS / Linux | WebView2 / WKWebView / WebKitGTK | Tauri 2.x（`apps/`）               | wasm（页面内）+ 原生 command                |
| 鸿蒙                    | ArkWeb                           | 壳工程 `apps/ohos` + ohrs + hvigor | wasm（页面内）+ 原生 command                |
| 浏览器（开发）          | Chromium / Firefox               | `pnpm dev:ui`（无 Tauri 宿主）     | wasm（页面内）；作品库 / 文件 / Link 不可用 |

WebView 差异是主要风险：ArkWeb 不派发 `requestAnimationFrame`（播放
循环用 `setTimeout(16ms)` 驱动）；WebGL 在部分设备不可用（回退
Canvas2D）。UI 只用共同子集 + 特性检测，视觉回归按引擎留基线。

## 已定决策

| 决策         | 结论                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------- |
| 引擎路线     | Rust 自研运行引擎；官方引擎只作语义出处，不进生产包                                      |
| 兼容底线     | `.sb3` / `project.json`、官方 opcode 语义、扩展 `getInfo()` ABI、表现语义                |
| 语义实现     | 原语与 `Cast` 在 Rust 重写（逐条对照官方语义），保真靠金标准回归                         |
| 核心出口     | wasm32（页面内）+ 原生（链接进 Tauri 宿主）+ 原生 CLI                                    |
| 跨边界数据面 | 帧级增量；每拍全量快照，不做逐积木 JS 调用                                               |
| 执行路径     | 单路径：编译执行体 + 未知 opcode 通用分发；无解释器兜底                                  |
| 渲染         | 决策在 Rust（显示列表 + 命中测试），执行在 TS（Canvas2D / WebGL）                        |
| 积木布局     | Rust 显示列表（含连接点与槽位元数据），Vue 只做绘制与输入                                |
| 扩展         | 内置扩展 Rust 实现（pen 已落地）；第三方 JS 扩展按官方策略，宿主实现待做                 |
| 前端与壳     | Vue 3 + TypeScript + Vite；壳统一 Tauri（桌面三系统 + 鸿蒙壳工程）；一份 Web UI 多壳承载 |
| 行为回归基线 | 金标准快照（`tests/gold`，29 例）+ 语料 + wasm 端到端                                    |

### 决策记录（ADR）

| #   | 决策                                                                                     | 状态                         |
| --- | ---------------------------------------------------------------------------------------- | ---------------------------- |
| 001 | 引擎语言用 Rust                                                                          | 已接受                       |
| 002 | 双出口：wasm + 原生桥，UI 由 Web 技术编写                                                | 已接受                       |
| 003 | wasm 出口：手写 C ABI + 全量二进制帧（不用 wasm-bindgen）                                | 已接受（已实现，帧协议 v10） |
| 004 | 只跑编译后的执行体                                                                       | 已接受（已实现）             |
| 005 | 行为回归以金标准快照为基线（官方引擎逐拍快照固化在 `tests/gold`）                        | 已接受                       |
| 007 | Scratch 模块全量 Rust 重写（模型 / 渲染 / 积木 / 画板 / 音频 / SVG / 素材）              | 已接受（已落地）             |
| 008 | 第三方 JS 扩展与官方同一策略：显式加载、独立 Worker、官方 API 子集、网络保留、无额外沙箱 | 已接受（宿主实现待完成）     |
| 009 | 全平台：一份 Web UI + 多壳                                                               | 已接受                       |
| 010 | UI / 壳统一 Tauri；鸿蒙经壳工程 + ohrs + hvigor 链路                                     | 已接受                       |
| 011 | 前端 UI 用 Vue 3 + TypeScript + Vite                                                     | 已接受                       |
| 012 | Tauri-OHOS 可用性：构建链依赖社区 fork，模拟器与真机安装启动均验证通过                   | 验证通过（记录见归档）       |

## 能力状态

状态以 `core/src` 与 `apps/ui/src` 代码为准（2026-12-02 实测）。

| 能力                                                     | 状态                                | 依据                                                                             |
| -------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------- |
| 项目模型与加载（`.sb3` / `project.json`）                | 已完成                              | `core/src/engine/model/`                                                         |
| 值语义（`Cast`）                                         | 已完成                              | `core/src/engine/value/`                                                         |
| 编译执行体（脚本图 → 指令）                              | 已完成                              | `core/src/engine/compiler/`                                                      |
| 调度（节拍 / 线程 / 让出 / warp / 克隆 / 广播）          | 已完成                              | `core/src/engine/scheduler/`                                                     |
| 帽子（9 种，重启 / 忽略分类）                            | 已完成                              | `core/src/engine/scheduler/runtime/`                                             |
| 叶子原语                                                 | 已完成（分发 110 个唯一 opcode）    | `core/src/engine/primitives/`                                                    |
| 像素颜色侦测                                             | Canvas2D 已实现；WebGL 后端恒 false | `core/src/engine/primitives/sensing.rs` + `apps/ui/src/stage/canvas-renderer.ts` |
| 帧协议 v10                                               | 已完成（列表内容只给数量）          | `core/src/engine/frame.rs`                                                       |
| wasm C ABI                                               | 已完成（98 个导出）                 | `core/src/abi/`                                                                  |
| 扩展宿主（核心分发 + JSON 回调）                         | 已完成                              | `core/src/abi/host.rs`                                                           |
| 第三方 JS 扩展加载（`getInfo` / `util` / Worker）        | 未做                                | —                                                                                |
| 内置扩展 pen                                             | 已完成                              | `core/src/engine/primitives/pen.rs`                                              |
| 内置扩展 music / video sensing / text2speech / translate | 未做                                | —                                                                                |
| 渲染决策与命中测试                                       | 已完成                              | `core/src/engine/render.rs`                                                      |
| 画面执行后端（Canvas2D / WebGL + 回退）                  | 已完成                              | `apps/ui/src/stage/`                                                             |
| SVG 栅格化                                               | 已完成                              | `core/src/engine/svg.rs`                                                         |
| 画板光栅与撤销                                           | 已完成                              | `core/src/engine/paint.rs`                                                       |
| 音频解码 / 效果 / WAV 编码                               | 已完成（播放输出在 Web Audio）      | `core/src/engine/audio/` + `apps/ui/src/stage/audio.ts`                          |
| 积木布局与调色板文案                                     | 已完成（文案 54 个 opcode）         | `core/src/engine/blocks/`                                                        |
| 编辑器交互（拖拽 / 吸附 / 撤销 / 报告器）                | 已完成                              | `apps/ui/src/editor/`                                                            |
| 变量监视器                                               | 已完成（四种模式 + 滑杆回写）       | `apps/ui/src/editor/EditorView.vue`                                              |
| 列表监视器、克隆体数覆盖层                               | 未做                                | —                                                                                |
| 项目库 / 素材 / 导出（`.sb3` / `.tess` / HTML 播放器）   | 已完成                              | `apps/src` + `core/src/host/store/`                                              |
| 外设 Link（JSON-RPC + OHOS BLE 桥 20113）                | 已完成（真实蓝牙硬件待验）          | `core/src/host/link/` + `apps/ohos`                                              |
| 鸿蒙 HAP 构建 / 签名 / 真机安装启动                      | 已验证                              | `scripts/ohos-*.ts`                                                              |
| 桌面 Tauri 构建（`--no-bundle`）                         | 已验证；安装包打包未验证            | `apps/tauri.conf.json`                                                           |

## 验收标准

- [ ] 核心是 Rust：`cargo fmt --check`、`cargo clippy -D warnings`、
      `cargo test` 全绿；核心不依赖 JS 运行时
- [ ] wasm32 产物经 `WebAssembly.instantiate` 加载；帧协议 magic / version
      校验；产物体积入档
- [ ] 金标准 29 例回归通过；语料 24 例加载通过；wasm 端到端通过
- [ ] 九类积木 + pen 扩展在新运行时下行为正确（真机手工清单）
- [ ] `.sb3` 双向（导入 / 导出）与 `.tess` 导入通过
- [ ] Tesslo 私有积木在官方 Scratch 中为灰块，不崩、可保存（降级契约）
- [ ] 仓库不含上游 Scratch 运行时模块；生产构建排除参考代码
- [ ] 前端组件不直接依赖 Tauri API（唯一出口 `apps/ui/src/platform/`）
- [ ] 全平台：Windows / macOS / Linux 用 Tauri 出正式版；鸿蒙出 HAP；
      同一份 Web UI 与 wasm
- [ ] 鸿蒙真机安装、启动、IPC 与播放验证通过
- [ ] 舞台视觉回归：关键帧截图与基线在阈值内；帧率不低于现状
- [ ] 宿主能力对等：素材、项目读写、BLE / Link、权限、导出、播放器均由
      Tauri + Rust 提供

## 风险与备注

- **双构建链**：pnpm + cargo（两个独立 Cargo 工作区：`core/` 与
  `apps/`，后者 `[patch.crates-io]` 锁 Tauri 社区 fork）；CI 与本机都要
  装 Rust 与 `wasm32-unknown-unknown`。
- **跨边界调试比纯 JS 难**：wasm 里的 panic 与栈信息有限。语义回归跑
  原生（cargo test + 金标准），wasm 只验通路与帧协议；核心对外只暴露
  少量 ABI，错误经返回码 + 错误文本返回。
- **帧协议是新的兼容面**：核心与宿主的帧布局发布即版本化演进；协议带
  版本号，解码侧先校验再读。
- **wasm 内存与对象生命周期**：宿主不持有目标对象、只持 ID；核心负责
  生命周期，禁止把裸指针存进宿主侧；所有导出函数检查边界。
- **数值一致性**：Rust `f64` 与 JS `number` 同为 IEEE754 双精度；`f32`
  使用要克制（坐标与计时全用 `f64`），避免末位差异搅浑回归。
- **语义长尾是最大成本**：循环、warp、三种停止、重绘让出、计时类积木、
  克隆体、自定义积木递归、广播并等待，每条都可能有一处对不上；防线是
  回归基线（金标准 + 语料 + 单测）与真机手工清单。
- **没有第二条执行路径兜底**：单路径执行体出 bug 时没有退回开关；版本
  内降级到通用调用形态，回归基线是发布门槛。
- **第三方扩展与官方同策略 = 无进程级隔离**：独立 Worker 只隔离 DOM 与
  主线程崩溃，不隔离网络；安全边界是"用户显式加载"，与官方一致。
- **编辑器交互复杂度高**：吸附、删除拆出、撤销栈、报告器嵌套都在
  Vue 侧，交互状态机与布局 ABI 的耦合要靠手工清单回归。
- **渲染契约的隐式假设**：drawable 生命周期、图层顺序、皮肤失效时机
  （宿主回填造型尺寸）都有约定；"画面不刷新"类问题难定位，视觉回归
  基线必须保持。
- **外设路径**依赖 ArkTS BLE 桥（20113）与 Rust Link 协议；桥的模拟 /
  真实模式分叉要在真机持续验证。
- **上游语义演进自担**：官方新增 opcode 或修 bug 时按需跟进；这是自研
  的固有成本。
- **许可**：引擎 AGPL-3.0-only，与仓库许可一致。
- **wasm 体积**：resvg SVG 栅格化是产物的主要增量（当前 ≈2.34 MB）；
  已关闭 resvg 字体子系统裁体积，新增 Rust 依赖要复评产物体积。
- **Tauri 鸿蒙不在上游主线**：Rust 侧依赖社区 fork；跟踪上游动向，
  fork 升级需整链验证。
- **WebView 差异**：WebView2 / WKWebView / WebKitGTK / ArkWeb 对 WebGL、
  WASM、rAF、字体与输入行为不一致；共用 UI 的前提是共同子集 + 特性
  检测 + 按引擎视觉回归。

## 后续清单

明确不在引擎侧做、日后按价值再评估的：

- wasm SIMD / 多线程：等真实性能瓶颈出现再评估。
- 运行循环进原生 `.so`：tick 留在页面内 wasm；原生侧只保留 CLI 与重
  计算（栅格化 / 编码）模块。

## 未决事项

- **内置扩展清单**：music 待启动；video sensing / text2speech /
  translate 视真机条件；外设类按设备能力。
- **像素侦测的 WebGL 路径**：当前 Canvas2D 离屏遮罩实现可用，WebGL
  后端恒返回 false；是否补 WebGL 读回路径待定。
- **帧列表内容字段**：帧里列表只给数量，完整内容按需补（解码侧同步）。
- **官方 146 个注册 opcode 的逐条对照**：本轮以实测分发数（110）与
  指令类（46）为准，与官方注册清单的重比待补。
