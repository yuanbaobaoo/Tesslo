# P3 引擎：交接与验证记录归档（2026-11-30 ～ 2026-12-01）

> 本文件归档 `docs/plans/P3-engine.md` 中的执行与验证历史记录，以下三个
> 块均为**原文搬运、未改写**。引擎的现行架构、模块路径、帧协议与验收
> 口径见 [../architecture-engine.md](../architecture-engine.md)。
>
> 阅读注意：
>
> - 文中的相对链接与图片路径以原文档（`docs/plans/`）为基准，未按本文件
>   位置调整；
> - "仓库与运行架构（接手必读）"等现状段描述的目录已过时，现状一律以
>   现行文档与源码为准；
> - 阶段清单（R0–R6 / S1–S6 / D0–D7）是执行快照，能力现状见现行文档的
>   "能力状态"一节。

## 归档内容

1. 交付交接（2026-12-01，暂停点）：接手进展、用户原话、仓库快照、提交时间线与截图索引。
2. 任务拆解与实施状态（执行记录）：R0–R6 / S1–S6 / D0–D7 阶段清单与 2026-11-30 的状态表。
3. Tauri-OHOS 验证记录（2026-11-30）：构建链路、模拟器复核与截图。

---

# 交付交接（2026-12-01，暂停点）

> 这一节是给接手 AI 的**现场交接**，优先级高于本文件下面的旧架构叙述。
> 用户已明确暂停当前实现任务，要求把现场整理给另一个 AI 接手。
> 接手前先读这一节，再按需读 `docs/plans/UI-scratch-parity.md` 和源码。

## 接手进展（2026-12-01 下午，接手 AI）

> 接手后按下方交接执行；本小节只记**与下文不一致的新状态**，细节与截图见
> `docs/plans/UI-scratch-parity.md`。

- **验证设备改为真机**（用户指示：不要在模拟器里测试）。真机
  `59C0225513001654`（HAD-W32，HarmonyOS PC，3120×2080，DPR 2，已解锁）。
  真机渲染后端是 **webgl**（下文“ArkWeb 无 WebGL”只对模拟器成立）；文本注入用
  `uitest uiInput inputText <x> <y> <text>` + `keyEvent 2054`（Enter），Esc 用
  `keyEvent 2070`；坐标一律取 `dumpLayout` 真实 bounds。模拟器已不在线。
- **第 5 节各项状态**：
    1. 询问提交 ✅ 已修复并在真机复验（问题 → 注入“小明” → 气泡显示“小明”）。
       三个根因：空回答 `tesslo_alloc(0)` 空指针被当失败；`looks_sayforsecs`
       官方输入名 `TEXT` 引擎只读 `MESSAGE`；编辑器气泡覆盖画布缺定位规则。
       另修菜单项收不到点击（全局 `pointerdown` 先卸载弹层）。
    2. 教程 ✅ 菜单栏“教程” + 教程库弹层 + 步骤卡（官方 `cards.jsx`/`card.css`、
       官方 zh_CN 步骤图与文案，8 个入门教程）。云存储 / 完整作品库页面未做。
       7/10. 文档 ✅ `UI-scratch-parity.md` 已按现状清理。
    3. HAP ✅ 已重建（约 49 MB）并装到真机，含 HEAD 之后的全部改动。
    4. C 形积木视觉 ✅ 真相是两件事：示例模板两段脚本上下紧贴（已改并排，对齐
       原型）；所有 C 形块都带全宽底栏（`control_forever` 已改为无底栏的开放
       C 形，`Shape::COpen`，显示列表新增 `c-open-foot`）。
- **对齐原型的其它改动**：菜单栏左 `TESSLO/文件/编辑/教程`、右
  `设备/历史/播放/作品库`；角色面板头部 `＋/造型/画`。
- **兼容性修正**：`looks_sayforsecs` 产出侧改为官方 `TEXT`（调色板 / 布局 /
  槽位标签），布局与编译器对旧工程的 `MESSAGE` 回退。
- **工作区**：以上均**未提交**，留在工作区等用户决定；`pnpm test`、`pnpm lint`
  绿（lint 0 errors / 90 warnings，均为存量）。
- **真机上的测试数据**：作品库里多了测试作品 `ask`（询问 → 说(回答) 30 秒）
  和一个“未命名作品 2026/12/1 13:01:4…”（调色板“说…秒”验证用），可删。

## 0. 当前任务与用户原话

**当前 objective（session goal）**：

> 可以，现在这套 UI 开始实现

这里的“这套 UI”指**已经审核通过的 Scratch 3 高保真原型对应到真实编辑器**，
不是重新设计一套 Tesslo 风格 UI。目标是把 `apps/ui` 做成 Scratch 3
（scratch-gui）的页面结构、视觉、交互；引擎/格式仍用 Tesslo 自研 Rust 栈。

用户对本阶段的原话（务必按这个标准判断）：

- “你完全是在自己搞啊，我说了，我们要复刻 scratch，你搞出来的交互 UI
  怎么都和 scratch 不一样了？……原型页面你要抄 Scratch3 的啊”
- “该对齐的，你给我对齐。”
- “先暂停，我要求，先画 HTML 原型，我们把原型定好，再去做实际的页面开发。
  你参考 scratch3 的所有 UI 页面，给我出一版原型出来，我审核”
- “素材怎么都不显示？我要的是高保真原型，另外，素材资源能沿用的都应该
  沿用scratch 的素材资源啊”
- “这些按钮、图标、积木 样式明显与 scratch 不一致”
- 原型审核后：“可以，现在这套 UI 开始实现”
- 本次暂停：“我先暂停你的任务，你整理一下现场和任务说明以及前因后果放到
  @docs/plans/P3-engine.md 里面，我要交付给另外的 AI 来做”

**判断标准**：任何新页面/按钮/图标/积木，先找 scratch-gui 的对应实现或
官方素材；不要凭感觉发明布局。用户会直接拿 Scratch3 截图对照。

## 1. 前因后果（项目走到哪里了）

1. 原始任务是 P3 引擎：
    - Rust 自研运行引擎（`packages/core`），wasm32 给 WebView，
      原生核心链接进 Tauri。
    - `.sb3` / project.json / 官方 opcode / 扩展 ABI 兼容。
    - Tauri + Vue 3 壳，鸿蒙模拟器完整验证，遵循 `.agent/coding-rules.md`。
2. 引擎、格式、wasm、Tauri-OHOS 打包已在此前阶段落地；本阶段焦点是
   **编辑器 UI**。
3. 用户发现早期 UI 是自创工作台，不是 Scratch，强烈要求重做；于是先做了
   **HTML 高保真原型**：
    - `docs/prototypes/scratch3/index.html`（单文件，所有素材 data URI 内嵌）
    - 源文件：`source.html` / `styles.css` / `app.js` / `assets/`
    - 生成：`python3 docs/prototypes/scratch3/build_standalone.py`
    - 页面：代码 / 造型 / 声音 / 全屏 / 角色库 / 背景库 / 项目页 / 作品库
    - 官方素材：18 个角色、6 个背景、官方 UI 图标
4. 原型经用户审核后，开始把原型逐块落到真实 `apps/ui`。
5. 当前代码已经具备完整编辑器骨架、积木 SVG、舞台/角色面板、造型/声音
   编辑器、变量监视器、询问输入、撤销/重做等；仍有若干 UI/交互没对齐，
   见第 5 节。

## 2. 仓库与运行架构（接手必读）

工作区：`/Users/Shared/codes/personal/tesslo`

- `apps/`：Tauri 2 应用根，`Cargo.toml` / `Cargo.lock` / `tauri.conf.json` /
  `tauri.dev.conf.json` 在这一层；Rust 壳在 `apps/src`（`lib.rs` /
  `main.rs` / `projects.rs`，Cargo 默认源码路径），构建脚本 `build.rs`、
  能力声明 `capabilities/` 与图标 `icons/` 一并收进 `apps/src`（Cargo 用
  `[package] build = "src/build.rs"` 指定构建脚本；tauri_build 用
  `capabilities_path_pattern` 指定能力位置；`bundle.icon` 指向
  `src/icons`）。应用身份分两份：正式身份只在 `apps/tauri.conf.json`
  （identifier `io.github.yuanbaobaoo.tesslo`）；dev 身份是配置变体
  `apps/tauri.dev.conf.json`（identifier `io.github.yuanbaobaoo.tesslo.dev`、
  productName/窗口标题 `Tesslo-dev`），构建 dev 包时经 Tauri 官方的
  `TAURI_CONFIG` 环境变量合并进编译期配置；鸿蒙 ability 为
  `EntryAbility`，hvigor 侧包名由 dev product 覆盖，与正式版同机共存。
- `apps/ui`：Vue 3 + TS + Vite，编辑器/播放器/作品库（npm 包名
  `@tesslo/ui`）。
- `apps/ohos`：鸿蒙壳工程（ArkTS + hvigor）。由 Tauri-OHOS 工具一次性
  脚手架生成后入库，之后**手工维护**——不是生成物：BLE 桥
  `entry/src/main/ets/ble/BleTcpBridge.ets`（手写，监听 20113）、
  `EntryAbility.ets`（启动该桥）、`module.json5`（蓝牙权限）都是手写内容；
  `build-profile.json5` 是本机签名材料，不入库（入库模板
  `build-profile.template.json5` 三个 product：default 不挂签名、release
  挂 release 组、dev 挂 dev 组）。`pnpm ohos:build` 不会生成或更新这个
  工程。
- `apps/gen`：tauri-build 生成物目录，只有随编译重建的 `schemas/`，
  整体不入库。
- 鸿蒙构建链路（壳工程方案，不经过 Tauri CLI）：`pnpm ohos:*`
  （`scripts/ohos-*.ts`，全部是工具链薄封装）依次做 `pnpm build:ui` →
  `ohrs build --arch arm64`（ohos-rs 标准工具，把 Rust 壳编成 `.so` 拷进
  `apps/ohos/entry/libs/arm64-v8a/`）→ `ohpm install` →
  `hvigorw assembleHap -p product=<p>`；Rust 侧 Tauri 配置是编译期内嵌
  的，dev 身份经 `TAURI_CONFIG` 合并 `tauri.dev.conf.json`。
- `core/`：唯一 Rust 库 crate——运行时（模型/调度/编译/原语，
  `core/src/engine/`）、wasm C ABI 出口（`core/src/abi/`）、积木布局
  （`core/src/engine/blocks/`）、宿主能力（项目库/素材/Link，
  `core/src/host/`）。
- TS 侧引擎胶水与 `.sb3`/`.tess` 编解码在 `apps/ui/src/engine/`；宿主桥
  （唯一允许 import Tauri 的目录）在 `apps/ui/src/platform/`。
- `apps/.taurignore`：把 `ui/` 的前端目录与 `ohos/` 等排除出 `tauri dev`
  的监听，避免保存前端文件就重启原生窗口（不能整目录忽略 `ui/`，CLI 靠
  `ui/package.json` 识别前端目录）。
- `apps/host` 已删除（旧 ArkTS 业务壳）；`vendor/scratch` 已删除，只作为
  git 历史参考（tag `pre-d5-host-delete`）。
- 本阶段 UI 主要文件：
    - `apps/ui/src/editor/EditorView.vue`（主编辑器，体量很大）
    - `apps/ui/src/editor/BlockCanvas.vue`
    - `apps/ui/src/editor/BlockPreview.vue`
    - `apps/ui/src/editor/block-shape.ts`
    - `apps/ui/src/styles.css`
    - `apps/ui/src/stage/player.ts`、`audio.ts`
    - `apps/ui/src/App.vue`
    - `apps/ui/public/icons/`、`apps/ui/public/library/`
- 关键文档：
    - `docs/plans/UI-scratch-parity.md`：Scratch 对齐清单 + 截图（有部分
      旧描述已过时，以本交接和源码为准）
    - `docs/plans/P3-engine.md`：本文件（旧架构 + 本交接）
    - `docs/prototypes/scratch3/README.md`：原型说明
    - 截图目录：`docs/plans/assets/`

## 3. 本阶段已完成（按功能）

> 提交号是历史锚点；当前 HEAD 见第 8 节。不要假设所有提交都包含在本机
> 当前 HAP 里。

### 3.1 布局 / 菜单 / 舞台

- 紫色 3rem 顶栏：TESSLO、文件/编辑/设备、项目名、保存状态、历史/播放/
  作品库。
- 左积木区 + 右舞台列；代码/造型/声音三 tab。
- 舞台 480×360、圆角、绿旗/停止/加速/全屏，官方图标。
- 小舞台/大舞台切换；全屏模式；变量监视器叠在舞台上。
- 响应式：>1200 完整两栏；900–1200 仍两栏并缩舞台/调色板；<900 纵向堆叠。
- 作品名可就地重命名（`project_rename`）。

### 3.2 积木

- Rust 布局 → wasm → `BlockCanvas` SVG。
- 栈块顶部凹槽、底部凸起；帽子圆顶；C 形头/底栏 + 左竖梁。
- 调色板和画布共用 `block-shape.ts`。
- 选中虚线框、插入/拆出/删除工具条。
- 调色板新增“询问并等待”“回答”等。
- 撤销/重做（菜单 + Ctrl/Cmd+Z、Shift+Ctrl/Cmd+Z），历史栈 + 重做栈。
- `BlockCanvas` 的 `<g>` 带 `data-script` / `data-block` / `data-kind`，
  用于排查 C 形几何（可保留）。
- 已知：两段脚本重叠时视觉上像 C 头/底错位；DOM `getBBox` 已证明同一
  C 头/底宽度一致（138/138、224.4/224.4）。不是路径宽度 bug。

### 3.3 角色面板 / 角色

- 角色信息：名字、显示、x/y、大小、方向、旋转方式、造型下拉。
- 旋转方式：任意旋转/左右翻转/不旋转；实时 patch 引擎
  `tesslo_patch_rotation_style`，写回工程。
- 5 列角色卡片 + 缩略图（首个造型）。
- 右下角浮动“＋”添加菜单（2×2）：素材库 / 绘制 / 上传 / 随机。
    - 绘制：创建空白角色并打开画板。
    - 上传：系统文件选择器，SVG/PNG/JPG，自动算旋转中心。
    - 随机：素材库随机角色。
- 角色卡片右键/长按：复制角色、删除角色。
    - 复制深拷贝 blocks/variables/costumes/sounds，唯一名字、置顶、选中。
    - 舞台卡片不弹菜单。
- 模拟器已验证：长按菜单、复制出 `Sprite12`、删除恢复单角色。

### 3.4 造型 / 声音

- 造型 tab：造型列表、选中、复制、删除（最后一个禁用删除）、竖直画板
  工具条、棋盘预览、打开画板弹窗。
- 画板工具预选：画笔/矩形/椭圆/橡皮/填充；画板内对应工具激活。
- 声音 tab：
    - 列表选中、复制、删除。
    - 真实 WAV 解码波形（失败回退占位）。
    - 试听、音量、音高（快/慢 ±半音，响/轻 ±10）。
    - 淡入/淡出：WebAudio `GainNode` 包络；为避开 AudioWorklet 无包络，
      带 fade 的试听强制走 WebAudio 缓冲路径。
    - 反向/机器人仍禁用。
- 限制：画板仍是基础弹窗，不是完整 Scratch 画板；波形不可编辑。

### 3.5 舞台覆盖层 / 询问

- 变量监视器：
    - 新建变量自动写 `monitors`，舞台显示“名字 + 橙色数值”。
    - 实时读运行帧变量。
    - 可拖动改坐标。
    - 右键：默认 / 大字 / 滑杆 / 隐藏；双击默认/大字切换。
    - 滑杆模式通过 `tesslo_set_variable` 写引擎变量，并同步工程初值。
- 询问并等待：
    - 引擎已有 `Ask` 指令；新增 wasm `tesslo_ask_question(_ptr/_len)`。
    - `CoreSession.askQuestion()`、`Player.answer()`。
    - 舞台底部显示问题/输入框/确认按钮；回答后线程继续。
    - 修复确认按钮不可见：原 CSS `--t-blue-primary` 不存在，改
      `--t-motion-primary`。
    - 提交改为显式读取 input DOM 值 + 直接 click + 提交后强制
      `session.tick(performance.now())`。
    - **浏览器完整链路已验证**：询问 → 输入“小明” → 确认 → 线程继续 →
      角色气泡显示“小明”。
    - **模拟器只验证到**：问题/输入框/蓝色确认按钮显示；输入注入和点击
      确认在 ArkWeb 上不稳定，未稳定完成提交链路。这是当前首要待修。

### 3.6 其它

- 变量/列表暂无列表监视器。
- 已实现 Esc 关闭菜单/弹层、Ctrl/Cmd+S 保存快捷键（已提交
  `fb4598c`；Esc 在浏览器验证，Ctrl+S 走同一 keydown 通路）。
- 模拟器验证过：小舞台、角色添加四项、变量监视器、角色复制/删除、
  询问覆盖层外观。

## 4. 验证方式与证据

### 浏览器（最常用）

- 开发服务器：`pnpm --filter @tesslo/ui dev`，默认
  `http://localhost:5173/`（当前机器上可能已有进程占用 5173）。
- 无头 Chrome 截图：
    ```bash
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
      --headless --disable-gpu --hide-scrollbars \
      --window-size=1568,1045 --virtual-time-budget=5000 \
      --screenshot=/tmp/app.png http://localhost:5173/
    ```
- 复杂交互用 CDP：headless Chrome 开 `--remote-debugging-port=922x`，
  用 `ws` + `Runtime.evaluate` / `Input.dispatchMouseEvent` 驱动。
- 浏览器模式没有 Tauri host：作品库、文件对话框、持久化不可用；
  只用于 UI/交互验证。

### 鸿蒙模拟器

- 设备 serial：`127.0.0.1:5555`。
- HAP 构建：
    ```bash
    export OHOS_NDK_HOME=/Users/Shared/local/ohos/command-line-tools_26.0.0_Release/sdk/default/openharmony
    pnpm build:ui
    pnpm build:ohos
    ```
    产物：
    `apps/ohos/entry/build/default/outputs/default/entry-default-signed.hap`
    （约 48 MB）。
- 安装/启动：
    ```bash
    hdc -t 127.0.0.1:5555 install -r <hap>
    hdc -t 127.0.0.1:5555 shell aa force-stop com.tesslo.desktop
    hdc -t 127.0.0.1:5555 shell aa start -b com.tesslo.desktop -a EntryAbility
    ```
- 截图/拉回：
    ```bash
    hdc -t 127.0.0.1:5555 shell snapshot_display -f /data/local/tmp/shot.jpeg
    hdc -t 127.0.0.1:5555 file recv /data/local/tmp/shot.jpeg /tmp/shot.jpeg
    ```
- 点击/长按/文本：
    - `uitest uiInput click <x> <y>`（屏幕实际坐标，3120×2080；
      截图预览 1568×1045，约 ×1.99）
    - `uitest uiInput longClick <x> <y>`：可打开角色右键菜单
    - `uitest uiInput drag <x1> <y1> <x2> <y2> <velocity>`：
      在 ArkWeb 上不稳定
    - `uinput -K -t <text>`：有时能往 input 写 ASCII；中文/焦点不稳定
    - `uitest dumpLayout -p /data/local/tmp/layout.json` + `file recv`
      用于找按钮/文本真实 bounds（最适合精确点击）
- 已导入模拟器作品库的测试作品：`ask`（含询问→回答→说脚本）；
  另外有 demo-import、touching-color 等旧 fixture。
- HAP 当前版本可能滞后于 HEAD：本交接完成时最后一次 HAP 构建在
  `98d7199` 附近，之后的 fade 路由/快捷键未保证进包。接手后先重建。

## 5. 未完成 / 风险（按优先级）

1. **模拟器询问提交链路**
    - 现状：覆盖层和确认按钮已显示；浏览器端完整链路通过。
    - 现象：`uitest inputText`/`uinput -K -t` 在 HAP 里不能稳定写入；
      点击确认后覆盖层不消失。已把 form submit 改成 button click +
      显式读值 + 强制 tick，但模拟器未复验成功。
    - 下一步：用真实蓝牙键盘/鼠标或 `hdc shell uitest uiInput text` 在
      输入框聚焦后注入；在 `submitAnswer` 里加临时状态日志（但不要提交
      调试日志），确认 `answerInput.value`、`player.answer` 是否执行，
      以及点击是否命中按钮（用 dumpLayout 真实 bounds）。
2. **积木拖拽注入**
    - 浏览器 CDP 从积木本体拖动已验证可移动整段脚本；之前“拖不动”是
      坐标点在空白工作区。
    - 模拟器 `uitest drag`/`uinput` 注入不稳定，需用正确坐标/真机复验。
3. **克隆体数量覆盖层**未做；Scratch 默认没有该监视器，但可以作为
   可选调试/扩展。
4. **教程菜单 / 云存储 / 完整作品库页面**未做。
    - 顶栏只有文件/编辑/设备；没有“教程”。
    - 实际作品库是 Tesslo `LibraryView`，不是 Scratch 作品页；用户目前
      主要关注编辑器，但若要求全站 Scratch 复刻，这是下一大块。
5. **画板/声音编辑器仍是基础版**：画板是弹窗简易工具；声音波形不可
   编辑，反向/机器人禁用；淡入淡出已做。
6. **C 形积木视觉**：DOM 几何正确，重叠脚本会造成视觉错觉；若用户仍
   指出，优先用 `data-script` 分组画整段轮廓，而不是改宽度。
7. **响应式文档旧描述**：`UI-scratch-parity.md` 里仍有“<1024 纵向堆叠”
   等旧句子，实际 900–1200 是两栏；接手时顺手清理。
8. **HAP 未跟到最新 HEAD**：重建后再交付/验收。
9. **无障碍焦点顺序**未逐页验证。
10. **旧文档过期**：`UI-scratch-parity.md` 里“C 简化轮廓/声音折叠区”
    等描述与本交接不一致，以本交接/源码为准。

## 6. 接手后的第一批动作（建议顺序）

```bash
cd /Users/Shared/codes/personal/tesslo
git status
pnpm test          # typecheck + core fmt/clippy/test + wasm/gold
pnpm lint
pnpm --filter @tesslo/ui build
```

1. 确认 HEAD 是干净的（该交接已把 Esc/Ctrl+S 提交为 `fb4598c`）。
2. 重建 HAP，安装到模拟器，复验最新 UI 没有回归。
3. 攻询问提交：优先用真实键盘/鼠标；确认按钮点击链路；必要时在
   `submitAnswer` / `Player.answer` 里临时加 `console.log`，通过
   ArkWeb 调试或 `hilog` 看输出。
4. 再决定是否做教程/克隆体/作品库页面；每做一块先对照
   `docs/prototypes/scratch3/index.html` 和官方 scratch-gui 素材。

## 7. 不要重犯的错误 / 交接须知

- **不要重新设计 UI**：所有布局、颜色、图标、积木形状先查 Scratch3；
  官方 SVG 图标在 `apps/ui/public/icons/`，官方素材库在
  `apps/ui/public/library/`。
- 原型 `docs/prototypes/scratch3/index.html` 是审核过的视觉基线；
  实际页面必须与它一致，而不是另起一套“工作台”。
- 不要引入 scratch-vm/scratch-gui 作为运行时依赖；它们只用于测试裁判/
  素材参考。Rust core 是运行时。
- 不要删除 `vendor/scratch` 的历史参考价值（仓库已删除，但 git tag
  `pre-d5-host-delete` 可取）；需要官方图标时从 tag 取，不要手画。
- 改颜色变量前先确认变量存在：曾因 `--t-blue-primary` 不存在导致确认
  按钮透明不可见。
- 提交前必须跑 `pnpm test`、`pnpm lint`；涉及 wasm ABI 改动要
  `pnpm build:core-wasm && pnpm sync:core-wasm`，并跑
  `tests/runtime-wasm.test.ts`。
- HAP 构建/安装命令见第 4 节；不要用浏览器截图代替模拟器验收。
- 用户偏好中文沟通；文档和 UI 文案保持中文。
- 当前 session goal 已由用户暂停；接手 AI 应把它当成新任务上下文，
  不要声称“全部完成”。

## 8. 当前工作区状态（交接时快照）

- 分支/提交：`master`，HEAD `fb4598c feat(editor): escape and save
  shortcuts`（交接提交）。
- 工作区在交接时应为干净（除本 P3-engine.md 交接提交本身）。
- 交接前门槛：`pnpm test` ✅、`pnpm lint` ✅（2026-12-01，本机）。
- 当前 HAP 的源码基线大约在 `98d7199`（sound fade preview），不含
  `edc0cd2` 的 fade 路由和 `fb4598c` 的快捷键；需重建。
- 接手 AI 仍应重新跑 `pnpm test` / `pnpm lint`，不能仅凭本记录假设绿。

## 9. 关键提交时间线（本阶段）

- `f1f5b02` sprite add menu（draw/upload/random）
- `cbdd189` variable monitors
- `80914da` docs: draw/upload verified
- `eebcb01` rotation style live patch
- `77c5726` tablet two-column layout
- `84d5620` small/large stage toggle
- `8c2208b` paint toolbar selects tool
- `940da9f` draggable monitors
- `00cff99` project title rename
- `18af163` ask overlay
- `b2a38f9` ask block layout fix
- `3ab2876` ask submit explicit + forced tick
- `87c57d0` undo/redo shortcuts
- `65f1a7e` monitor modes
- `455b587` monitor slider writes variables
- `714d2fc` sprite duplicate/delete menu
- `98d7199` sound fade preview
- `edc0cd2` faded previews via WebAudio
- `fb4598c` Esc/Ctrl+S shortcuts

## 10. 关键截图索引

全部在 `docs/plans/assets/`：

- `ui-scratch-blocks-2026-12-01.jpg`：积木凹凸/C 形
- `ui-scratch-rotation-2026-12-01.jpg`：旋转方式/角色面板
- `ui-scratch-add-menu-2026-12-01.jpg`、`ui-scratch-random-sprite-...`
- `ui-scratch-draw-sprite-...`、`ui-scratch-upload-sprite-...`
- `ui-scratch-monitor-...`、`ui-scratch-monitor-slider-...`、
  `ui-scratch-monitor-modes-...`
- `ui-scratch-narrow-2026-12-01.png`：1024 两栏
- `ui-scratch-small-stage-2026-12-01.jpg`
- `ui-scratch-sprite-menu-...`、`ui-scratch-sprite-menu-emulator-...`、
  `ui-scratch-sprite-duplicate-emulator-...`、
  `ui-scratch-sprite-delete-emulator-...`
- `ui-scratch-ask-block-...`、`ui-scratch-ask-e2e-...`、
  `ui-scratch-ask-emulator-...`
- `ui-scratch-rename-...`、`ui-scratch-delete-asset-...`、
  `ui-scratch-sound-select-...`、`ui-scratch-sound-tools-...`、
  `ui-scratch-sound-fade-...`

---

## 任务拆解

### 阶段 R：自研运行引擎（R0–R5；与 Git 部分互不依赖）

**R0 技术验证 spike（与阶段 0 并行先行；不过关就调整形态）**

这是整份方案最大的 go/no-go 闸门。目标不是覆盖率，是**证明闭环**。

- [x] Rust 工作区：`packages/core`（lib + `trace` bin）+ `packages/core-wasm`；
      `cargo fmt --check` / `cargo clippy -D warnings` / `cargo test`
      进 `pnpm test`（2026-11-30：`pnpm check:core` / `pnpm test:runtime`）
- [x] 最小闭环：`当 ⚑ 被点击` + `移动 10 步` + `等待 1 秒`，在核心
      里跑 64 拍，与官方 `scratch-vm`（node）逐拍状态向量一致
      （2026-11-30：`tests/runtime-diff.test.ts`；同时覆盖重复执行、
      无限循环、如果否则、重复执行直到、停止全部、变量与条件、列表增删
      插改、运算（round / mod / letter_of / mathop / contains）、多线程
      「等待直到」、广播、广播并等待、项目计时器、克隆（创建 / 删除 /
      全局变量）、自定义积木（无参 / 带参）、warp、边沿帽子、停止其他
      脚本、外观（显隐 + 造型切换 + 图形效果）、侦测（属性/距离/鼠标按键）、
      列表内容、滑行与滑行到、层序与多角色启动顺序、旋转风格与造型名、
      画笔状态、询问等待，共 32 个用例）
- [x] 模型 + `Cast` + 20 个代表性 opcode（每类抽 2 个）+ 调度器骨架
      （2026-11-30：运动 12 / 数据 16 / 运算 17 / 侦测 3 / 外观 9 / 事件 2，
      共 76 个原语分支（另有 `sensing_of` / `sensing_distanceto` 走表达式
      求值）；控制流、克隆、广播、背景、过程、滑行、滑行到、面向、层序、
      询问等 25 条积木以指令形式实现；画笔扩展 7 个；帽子 9 种（绿旗、
      广播接收、克隆启动、计时器边沿、背景切换、角色点击、舞台点击、
      按键））
- [x] 时钟注入：两侧同一个"每拍前进 `stepTime`、拍内不变"的假时钟；
      预算判定可替换（一拍只跑一轮线程）
- [x] 微基准：单线程 10 万步耗时（2026-11-30：native 14.7ms / 10 万步
      = 0.147µs·步，约 680 万步/秒；wasm 5 万步 17.1ms = 0.34µs·步，
      约 290 万步/秒。目标"1000 步/帧 < 2ms"达成，余量约 6 倍）
- [x] wasm32 出口最小验证：`wasm32-unknown-unknown` 构建 + Node 里
      `WebAssembly.instantiate` 跑通同一脚本（当前产物约 570KB，
      `tests/runtime-wasm.test.ts`）
- [ ] 渲染对接：帧增量 → `createDrawable` / skin / order / `draw`
      一帧出画面（JS 侧）
      （2026-11-30：适配层与假渲染器测试已完成；原计划接
      `scratch-render`，现改由 S1 的 Rust 渲染器实现，接线作废）
- [ ] 积木数据桥最小闭环：积木 JSON ↔ 可视化编辑 → 核心执行
      （迁移期用临时桥；S2 由 `block-engine` 取代）
- [ ] GUI 门面可行性：`VmFacade` 让 stage 容器在真机加载并绿旗

**R1 模型与积木数据桥**

- [x] Rust `model/`：target / variable / list / broadcast / 积木 / mutation
      （2026-11-30：全局变量、克隆体、过程签名都已落地；costume / sound /
      comment 仍是最小投影）
- [x] TS `packages/runtime/bridge`：XML ↔ blocks JSON、影子块、下拉菜单、
      自定义积木 mutation（2026-11-30：自带无 DOM 的 XML 解析器；以
      `engine/blocks.js` 为规格，与官方 `toXML()` 结构对齐有测试）
- [x] 事件监听：create / change / move / delete 增量改积木表
      （2026-11-30：`packages/runtime/bridge/events.ts`；create 走 XML 子树、
      move 重建双向引用、delete 递归删子树；变量与注释事件仍待接）
- [x] 工程注册：eslint boundaries（三处）、`typecheck:product`、
      `test:product`

**R2 调度与编译**

- [ ] tick 规格表 12 条逐条实现，差分测试逐条守
- [ ] 三种停止、克隆（上限 300）、广播并等待、计时类积木
- [ ] 边沿激活帽子、监视器刷新、发光上报
- [ ] `compiler/`：IR（脚本图）+ 执行体（控制流 + 叶子通用调用
      形态）——**运行时从第一天就跑执行体**，不存在"先解释后编译"
- [ ] 差分装配：CLI 逐拍轨迹 + 官方 vm 比对，覆盖语料与随机程序

**R3 原语移植（九类）**

- [ ] 运动 / 外观 / 声音 / 事件 / 控制 / 侦测 / 运算 / 变量与列表 /
      自定义积木，共 146 个 opcode（按注册表逐条核对），逐条移植并
      标注出处（2026-11-30：**144/146** 已覆盖；运动、数据、运算、外观
      基本齐（含七项图形效果与 clamp），侦测（属性/距离/鼠标/键盘/
      碰到目标/日期时间）、列表内容、滑行与滑行到、面向与移到目标、
      边缘反弹、广播/克隆/过程/warp、声音播放与音效、Scratch 2 遗留
      控制与计数器已通；剩余 2 个像素级碰到颜色见下）
- [x] 2026-11-30 第二批原语：`motion_goto` / `motion_ifonedgebounce` /
      `operator_random` / `looks_size` / `looks_backdropnumbername` /
      `looks_sayforsecs` / `looks_thinkforsecs` /
      `looks_switchbackdroptoandwait` / `sensing_current` /
      `sensing_dayssince2000` / `sensing_touchingobject`（外接框近似）/
      `sensing_setdragmode` / `sound_volume` 族 / 声音菜单；旧版
      `motion_scroll_*`、`looks_hideallsprites`、`looks_setstretchto`
      按官方登记为 no-op
- [x] 2026-11-30 第三批：声音模型（`sounds` 解析、pitch/pan 效果与
      clamp）、`sound_play` / `sound_playuntildone`（按
      `sampleCount / rate` 计时）/ `sound_stopallsounds` /
      `sound_seteffectto` / `sound_changeeffectby` / `sound_cleareffects`；
      核心只产出声音命令，播放由宿主 WebAudio 完成（帧协议 v10）。
      **宿主侧是临时实现**：S4 的 `packages/audio-engine`（Rust 解码/
      音效/混音）接管后，页面只剩"把 PCM 交给 WebAudio 输出"这一层
- [x] 2026-11-30 第四批（Scratch 2 遗留控制）：
      `control_while` / `control_for_each` / `control_all_at_once` /
      `control_get_counter` / `control_incr_counter` /
      `control_clear_counter`；`control_for_each` 用线程内循环帧，
      计数器挂在运行时 `Flags.counter`（绿旗不重置，与官方一致）。
      同时修了两个数据层缺陷：全局变量报告器改走
      `lookup_variable`（原先只查本地导致读 0），输入解析支持
      `[12, 名字, ID]` 变量输入。`legacy_control_while_for_each_counters_and_all_at_once`
      单测覆盖 while/for_each/计数器/all-at-once，并核对了变量终值；
      计数器三件套已进 Vue 调色板“控制”分类；模拟器复验：控制分类
      可见“计数器加一 / 清零计数器 / 计数器”。
- [ ] 剩余 2 个 opcode：**像素级**碰到颜色（`sensing_touchingcolor` /
      `sensing_coloristouchingcolor`，要等渲染器提供像素缓冲）
- [ ] `value/`：`Cast`、数字格式化、字符串比较、NaN / Infinity 边界
- [ ] 每个 opcode 一条最小用例（`cargo test` + 差分覆盖）

**R4 wasm 出口与 GUI 门面**

- [ ] `tesslo-core-wasm`：C ABI（`load_project` / `patch` / `tick` /
      `frame` / host 回调注册 / `free`），无 `wasm-bindgen`
- [x] 帧协议（二进制）+ TS 解码（2026-11-30：现为 v10——magic/version
      校验、目标状态、变量、气泡、当前造型 `md5ext`、七项图形效果、
      执行顺序下标 `layer`、旋转风格、画笔状态、本拍画笔命令、运行中的
      线程（含"当前块"，代码视图高亮与脚本发光用）、声音命令；
      列表内容与发光字段待补；`packages/runtime` 的
      `decodeFrame` / `CoreSession`）
- [x] 渲染适配层（R0 临时）：帧差分 → drawable 调用（2026-11-30：
      `packages/runtime/src/render/render-adapter.ts`；建/删 drawable、
      位置/方向缩放/可见/皮肤/图层/图形效果，没变的字段不发调用；皮肤由
      宿主按 `md5ext` 解析；画笔命令按序画到 `createPenSkin` 的皮肤上。
      **S1 起 UI 改用 Rust 显示列表**，本适配层只剩测试/旧路径用途）
- [ ] `VmFacade` 58 个成员按组实现，每批在真机上验对应面板
      （2026-11-30：第一批已落——生命周期 greenFlag/stopAll/setTurboMode/
      start/stop、目标 editingTarget/runtime.targets/getTargetById/
      setEditingTarget、事件 on/off/addListener/removeListener/emit/
      targetsUpdate；资源、外设、扩展仍未接）
- [ ] 编辑链路：拖积木、改造型、加角色、开关监视器、绿旗、停止
      （2026-11-30：**第一批**——角色属性面板（名字/造型/X/Y/方向/
      大小/显示）修改工程 JSON 后重载核心；保存→重启→重开验证
      “隐藏”持久化。重载式编辑在改动较大时会重置运行状态，正式版
      改走 patch ABI；积木拖拽、加角色/造型仍未做）
- [ ] 保存链路：核心导出 `project.json` 等价物，接 `TessloStorage`

**R5 扩展宿主**

- [x] host 回调分发（2026-11-30）：`ExtensionHost` trait +
      `Runtime::set_extension_host`；未实现的 opcode 在语句与表达式两条
      路径上都会交给宿主，不认识时保持返回 0。wasm 侧已接通：导入函数
      `host_call` / `host_result_len` / `host_result_copy` 两段式传参，
      实参按名字编码成 JSON，返回值按 JSON 回读。
- [ ] 官方 ABI 宿主：`util` 适配、`getInfo` 加载、opcode 注册
      （2026-11-30：核心已能分发；`util` 与 `getInfo` 的 JS 侧适配未做）
- [ ] 核心扩展：pen / music / video sensing / text2speech / translate
      （Rust 重写，不再先 JS）
- [ ] 外设扩展：经 Scratch Link 20111 接入（micro:bit 等按需）
- [ ] 第三方单文件扩展加载 + 与自由代码同一套信任提示

### 阶段 S：剩余 Scratch 模块的 Rust 重写（在 R6 之前）

- [ ] S1 渲染器：`packages/render` 替换 `scratch-render`；视觉回归、
      帧率、画笔与特效对等
      （2026-11-30：**前半完成**——Rust 显示列表（舞台/角色/图层顺序/
      旋转/翻转/透明度/亮度）与命中测试、wasm ABI、Canvas2D 执行后端、
      5 个单测；**WebGL 后端已实现**并桌面验证（纹理缓存、变换/透明度/
      亮度着色器、画笔层纹理、气泡 2D 叠层、Canvas2D 自动回退）；SVG
      栅格化、像素级命中仍待做）
- [ ] S2 积木引擎：模型/布局/吸附/序列化；Vue 只做绘制与输入；
      XML/回环兼容
      （2026-11-30：**可编辑工作区第一版**——`packages/blocks` 排脚本
      堆叠/C 形嵌套/槽位，wasm 输出显示列表，Vue SVG 绘制；调色板
      （运动/外观/事件/控制，21 个积木）点击添加；拖动整段脚本改
      `(x, y)`；空白处拖动平移；**吸附插入**——拖到脚本末尾或空 C 嘴部
      时高亮连接点，插入后维护 `next`/`parent`/`SUBSTACK`（禁止帽子块
      与成环）。保存→重启→重开验证嵌入后的脚本仍在。
      **删除/拆出/撤销**——点选积木高亮，删除时后继顶替进 `next` 或
      `SUBSTACK`（不会掉成独立脚本），拆出把积木变回独立脚本；所有
      编辑进 50 步撤销栈。**调色板补全（第一批）**——分类标签切换；
      声音积木自动生成菜单影子块（取角色第一个声音）；变量分类可
      一键新建全局变量并生成设值/增加/显示/隐藏积木（自动命名，避免
      触摸设备打字）。**输入槽编辑**——槽位带输入名/类型元数据，点击
      后出编辑条：数字可用 ±1/±10 步进或直接输入，菜单槽用下拉选择
      （声音/造型）。**报告器嵌套**——侦测/运算/变量的报告器点选后
      提示“点击输入槽插入”，点字面量槽即写入并显示报告器自身表达式
      （如“x 坐标”“2 + 3”）。**报告器参数编辑**——选中积木后出现
      槽位大按钮（触摸友好），点报告器槽位打开报告器面板：可改内部
      字面量（±1/直接输入）、或“取出”恢复空槽。**中间插入**——拖动
      脚本悬停在任意积木上时显示插入线，松手把目标块接到被拖脚本
      末尾（支持顶层、next 链、C 形嘴部；拒绝帽子块与成环）。
      影子块拆装/XML 双向/完整 opcode 文案待做）
- [ ] S3 画板：`packages/paint-engine` 替换 `scratch-paint`
- [ ] S4 音频：`packages/audio-engine` 替换 `scratch-audio`
- [ ] S5 素材与格式：storage / svg-renderer / parser / l10n 的 Rust 实现
- [ ] S6 播放器：Rust 播放端 + Vue UI（Tauri），替换 `scratch-gui` player
- [ ] 兼容：内置扩展全部 Rust；第三方 JS 扩展按官方策略（独立
      Worker、官方 API 子集、网络保留、无额外沙箱）；官方 VM 仅裁判

### 阶段 D：删除 ArkTS 壳与宿主迁移

- [x] D0（2026-11-30）Tauri 骨架已从 `apps/host/desktop` 移到
      `apps/desktop`，并去掉 `src-tauri` 层级；`frontendDist` 改为
      `../ui/dist`，`cargo check` 与 debug 构建通过
- [x] D1 素材：全量素材库 + Tauri commands，替换 20114 服务
      （2026-11-30：**离线素材库已迁到 `packages/assets/library`**（57MB，
      原 20114 服务的镜像），`scripts/sync-media-library.mts` 挑 12 角色/
      8 背景/8 造型生成到 `apps/ui/public/library/`（2.4MB）；编辑器可
      添加角色/背景/造型，素材经 `project_write_asset` 落进项目。
      20114 不再需要；2026-12-01 已扩到 341 角色/85 背景/896 造型/354
      声音，并加搜索/收藏/排序）
- [x] D2 项目库：项目读写、快照、素材工作区迁到 Rust/Tauri
      （2026-11-30：`packages/project` 目录即工程、注册表、快照保留
      10 份、素材读写与 ID 防逃逸，6 个单测；`apps/desktop` 接
      `project_*` 命令；`platform-adapter` 的 `desktopProjects` 与 Vue
      作品库/编辑器接线；模拟器上完成新建→打开→保存→重启后仍在。
      **文件对话框（外部 .sb3 导入/导出）仍未接**，另行跟踪）
- [x] D3 BLE 与 Link：Rust `link-engine`（JSON-RPC/会话/WS/Fake）+
      恢复的 ArkTS BLE 桥（20113，模拟器走 simulate）+ `OhosBleAdapter` + Tauri `link_discover/link_connect` + 设备面板。模拟器已发现
      BBC micro:bit / LEGO WeDo 2.0 并连接；真实外设待 D7
- [x] D4 权限/外链/下载/播放器/导出：Tauri capabilities + commands
      （2026-11-30：**.sb3 导出完成**——`formats.buildSb3` 在页面内组包，
      `project_export_sb3` 原子写到项目目录 `exports/`，文件名清洗 +
      时间戳；模拟器验证成功。2026-12-01 已加 `.sb3/.tess` 文件导入、
      单文件 HTML 播放器导出、作品库一键播放）
- [x] D5 删除 `apps/host/ohos`（2026-12-01 整目录 `apps/host` 删除）
- [x] D6 清理 `apps/host` 引用：workspace/锁/脚本/CI/eslint/文档；
      `apps/` 只剩 `ui` 与 `desktop`
- [ ] D7 真机验证：Tauri HAP 安装、启动、IPC、素材/项目 已在模拟器通过；
      **真实 BLE 外设需真机与硬件**（模拟器无蓝牙，只走桥 simulate）

### 阶段 R6：切换与注销

- [x] 编辑器生产包切到自研核心；生产构建**不含任何 `vendor/scratch**
      模块**（2026-12-01 `vendor/scratch` 已删除）
- [ ] `docs/engine-rewrite.md` 登记：E9「scratch-vm 降级为测试
      oracle」、E10 起逐个模块的删除记录
- [x] `vendor/scratch/` 删除；播放端切到 Rust 播放器（HAP 48MB，含全量素材）
- [ ] 兼容矩阵/差分测试随 vendor 删除退役；金标准 fixtures 保留，
      CI 回归需重新设计

## 实施状态与验证证据

> 2026-11-30。功能侧进度见 [P3-features（已归档）](../plans/archive/P3-features-2026-12.md)。

| 阶段                 | 状态                    | 说明                                                                                                                                                                                                                                                       |
| -------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI / 壳骨架          | ✅（2026-11-30）        | `apps/ui`：Vue 3.5 + TS + Vite，typecheck/build 通过；`apps/desktop`（无 `src-tauri`）`cargo check` 与 debug 构建通过；正式壳 + Vue UI + wasm 运行时在鸿蒙模拟器跑通（IPC + 舞台渲染）                                                                     |
| Vue 舞台（示例作品） | ✅（2026-11-30）        | 示例 `.sb3` 资产随 UI 提供；`CoreSession`（`renderer: true`）驱动拍，Canvas2D 按帧画舞台/角色/气泡/画笔；绿旗/停止/角色列表/步数与线程                                                                                                                     |
| D 宿主迁移与删壳     | 基本完成                | D2/D4/D1 与 HTML 导出已验证；**D5/D6 已删除 `apps/host`**，`apps/` 只剩 `ui` + `desktop`。剩 D3 BLE/Link 接入新壳、发布 CI/签名迁移                                                                                                                        |
| R0 技术验证          | ✅                      | 模型 + 代表 opcode + 调度器 + 逐拍差分；原生 0.137µs/步，wasm 5 万步 13.7ms                                                                                                                                                                                |
| R1 模型与积木数据桥  | ✅（变量/注释事件待补） | XML↔积木、影子块、mutation、事件增量；迁移期桥，S2 由 Rust 积木引擎取代                                                                                                                                                                                    |
| R2 调度与编译        | ✅ 主体                 | 单执行体、帽子重启/忽略、克隆上限、广播并等待、边沿帽子、发光数据                                                                                                                                                                                          |
| R3 原语移植          | **146/146**             | 全部 opcode 已通；像素级 `touchingcolor`/`coloristouchingcolor` 经 Canvas2D 离屏场景 + 遮罩侦测，模拟器脚本验证                                                                                                                                            |
| R4 wasm 出口与门面   | 主体                    | C ABI、帧 v10、`CoreSession`、Rust 显示列表/命中、`VmFacade`、属性面板原位补丁（位置/大小/方向/显示/造型，不重载）；积木拖拽/脚本编辑仍重载                                                                                                                |
| R5 扩展宿主          | 核心完成                | 宿主回调 + JSON + 超时/异常；真实扩展 `getInfo()`/`util` 适配与第三方加载未做                                                                                                                                                                              |
| S 剩余模块 Rust 重写 | 部分                    | `paint`（RGBA/线条/矩形/椭圆/填充/橡皮/撤销）、`audio-engine`（WAV 解码/重采样/混音，worklet 内 Rust wasm 混音）、`svg`（resvg 固有尺寸 + 栅格化，画板/皮肤共用）、`assets`/`project`/`render`/`blocks` 已建立；剩 S5 storage/parser/l10n 与 S6 独立播放器 |
| R6 切换与注销        | ✅（2026-12-01）        | `vendor/scratch`（868 MB）与 `packages/app`/`state`/`ui` 旧 React 层已删除；差分/品牌测试与生成器一并移除；新 UI/引擎不依赖 scratch-vm                                                                                                                     |

```text
pnpm test    exit 0
  cargo      53 + 2（wasm ABI）
  runtime    70（差分/金标准/wasm 端到端）
pnpm lint    exit 0；cargo clippy -D warnings 干净
```

- Rust 约 7.8k 行；wasm 产物约 580KB；帧协议 v10。
- 过程中修掉的真实语义问题：菜单块误判、JSON 键序、广播漏克隆体、
  `pen clear` 误建状态、同名帽子并行、差分快照 `effects` 引用别名。

---

## Tauri-OHOS 验证记录（2026-11-30）

**环境**

- macOS 27（arm64）、OHOS command-line-tools 26.0.0、Node 24、Rust 1.99。
- Tauri CLI **2.11.4**（`feat/open-harmony` 分支构建）；运行时依赖 pin 到
  社区 fork：`Darkatse/tauri`（`ed12183`）、`Darkatse/wry`（`2eebde3`）、
  `Darkatse/tao`（`a6f06b5`）、`LeenHawk/openharmony-ability`（`c5f0a45`）。
- 真机 HAD-W32（HarmonyOS，API 26）处于锁屏；模拟器 MateBook Pro
  （HarmonyOS 7.0.0，pc_all_arm）。

**步骤**

1. 克隆 `feat/open-harmony`，构建 OHOS 版 `cargo-tauri`。
2. 最小 Tauri 项目（静态页面 + 一个 `ping` command），`ohos init`。
3. 手工补依赖：`tauri` / `tauri-build` 指到分支，`wry`/`tao`/
   `openharmony-ability` 用社区 fork；`ohrs` 用 `cargo install ohrs`。
4. 复用现有 `dev` 签名证书，`compatibleSdkVersion 26.0.0`，构建 HAP。
5. 真机与模拟器分别 `bm install -r -d` 安装并 `aa start`。

**结果**

- ✅ **构建**：HAP 成功产出并签名（debug，~10.9MB）。
- ✅ **真机安装**：`install bundle successfully`。
- ⚠️ **真机启动**：锁屏无法解锁，`aa start` 返回“developer mode 无法自动
  解锁”，运行时未验证。
- ✅ **模拟器**：安装、启动成功；窗口显示 `Tesslo OHOS Probe`；
  `__TAURI_INTERNALS__` 存在；`invoke('ping')` 返回
  **`pong-from-rust`**（WebView ↔ Rust IPC 真跑通）。

**遇到的坑（均已绕过）**

- 官方实验分支依赖链已断：wry 需要 `openharmony-ability` 的 `webview`
  特性，上游已移除；必须 pin 社区 fork。
- `cargo tauri ohos build` 在 macOS 上硬编码找 DevEco Studio 的 `ohpm`；
  需把命令行工具放进 PATH，并装 `ohrs`。
- hvigor 插件会调用 `cargo tauri ohos dev-eco-studio-script`（需要 dev
  server）；本次改为“CLI 编 Rust + 手工 hvigor 去掉该插件”完成打包。
- 同 bundle 已有更高版本应用，安装需 `bm install -r -d`。
- 模板应用名显示为 `label`（上游模板 bug）。

**结论**

- Tauri-OHOS **可以**承载 WebView + Rust IPC，作为壳/前端路线成立。
- 但它**不是稳定平台**：依赖 fork、构建链要 patch、真机启动还没验证；
  不能写进对外承诺。
- 按维护者决定：**删除 `apps/host/ohos`，`apps/` 只保留 `ui` 与
  `desktop`**。删除动作放在 D5，前置是 D1–D4 把素材/项目/BLE/权限迁到
  Rust + Tauri；否则会缺宿主能力。

### 复核（2026-11-30 晚：扁平化后的 `apps/desktop`）

`apps/desktop` 去掉 `src-tauri` 层级后重新走了一遍鸿蒙链路，跑的不再是
探针，而是正式壳 + Vue UI + wasm 运行时：

- **工程**：`apps/desktop/gen/ohos`（Tauri-OHOS 生成物，随仓库提交；
  `build-profile.json5` 含本机签名材料，已 gitignore）。
  包名 `com.tesslo.desktop`；签名由 `devecocli signature generate` 生成。
- **构建**：`pnpm build:ui`（Vite + 同步 wasm）→
  `pnpm build:desktop:ohos`（`ohrs build --arch arm64 --release` →
  复制 `.so` → `hvigorw assembleHap`）。**不再调用
  `cargo tauri ohos build`**：它把 `ohpm`/`hvigorw` 的路径硬编码到
  DevEco Studio，不认 command-line-tools。
- **必须开 `custom-protocol`**：没有这个 feature 时 Tauri 走 `devUrl`
  （`http://localhost:5173`），安装包打开后是错误页；打包脚本固定加
  `--features custom-protocol`。
- **模拟器**：`devecocli emulator start "MateBook Pro"`（2in1，
  HarmonyOS 7.0.0 / API 26，`127.0.0.1:5555`）；HAP 6MB。
  `hdc install -r` + `aa start` 后：
    - Vue UI 正常装载（Tesslo 顶栏、舞台、角色列表）；
    - `invoke('host_info')` 返回 `0.1.0` / 协议 `v1`，WebView ↔ Rust IPC
      正常；
    - wasm 核心加载示例作品并运行：角色按 `motion_movesteps` 移动、
      `motion_ifonedgebounce` 反弹、`motion_turnright` 转向，侧栏步数
      持续增长（1692 步 / 2 线程），Canvas2D 按帧绘制角色与旋转；
      另一条脚本反复 `play sound until done`，帧 v10 的声音命令经宿主
      WebAudio 解码并播放（侧栏"声音 9"），命令/解码/调度链路在 ArkWeb
      里真实跑通。

        ![鸿蒙模拟器上的 Tesslo：Vue 舞台 + Rust wasm 运行时](assets/p3-ohos-emulator-2026-11-30.jpg)

- **S1 前半（2026-11-30 复核）**：渲染决策迁到 `packages/render`，
  wasm 每拍产出显示列表，页面 `CanvasRenderer` 只按序 `drawImage`；
  命中测试也走 `tesslo_hit_test`。模拟器上打开示例作品，角色/旋转/
  气泡/声音全部正常（步数 1443 / 线程 2 / 声音 8）。

    ![鸿蒙模拟器：Rust 显示列表渲染](assets/p3-ohos-rust-render-2026-11-30.jpg)

- **S2 只读积木工作区（2026-11-30 复核）**：编辑器新增“舞台 / 积木”切换；
  积木视图由 `packages/blocks` 排布、经 wasm 显示列表交给 Vue SVG 绘制。
  模拟器上 Sprite1 的两段脚本（移动/反弹/转向、播放声音等待/等待）正确
  显示，C 形块嵌套与槽位值可见。

    ![鸿蒙模拟器：只读积木工作区](assets/p3-ohos-blocks-2026-11-30.jpg)

- **S2 交互第一版（2026-11-30 复核）**：调色板点击添加积木（自动放到
  画布最低点下方）、拖动整段脚本改坐标、空白处拖动平移。模拟器上用
  鼠标拖拽验证：新增“移动 10 步”→ 拖到右侧 → 保存 → 强杀重启 →
  重开积木视图，积木仍在右侧。触摸长按会被系统当成选字（已加
  `user-select: none`，需下一次构建复验）。

    ![积木调色板、脚本拖动与持久化](assets/p3-ohos-blocks-drag-2026-11-30.jpg)

- **S2 吸附插入（2026-11-30 复核）**：Rust 布局额外产出连接点（脚本
  末尾 + 空 C 嘴部），拖动时 36px 内吸附并高亮；松手后写
  `next`/`parent`/`SUBSTACK`，拒绝帽子块与成环。模拟器上把独立的
  “移动 10 步”拖进“重复执行”嘴部 → 保存 → 强杀重启 → 重开，积木
  仍在循环体内（缩进、位于“右转 15 度”之后）；顺手把第二段脚本拖开
  避免重叠。

    ![吸附插入到重复执行嘴部并持久化](assets/p3-ohos-blocks-snap-2026-11-30.jpg)

- **S2 删除与撤销（2026-11-30 复核）**：布局给每个元素带积木 ID；
  点击积木出现虚线框与“拆出/删除”，删除时把后继顶替进父块的
  `next` 或 `SUBSTACK`（嘴部第一块删除后，后面的块仍在嘴里），
  所有编辑进 50 步撤销栈。模拟器上删掉循环体第一块“播放声音”→
  “等待 0.2 秒”顶到嘴部首行 → 点“撤销”完整恢复。

    ![删除嘴部积木后后继顶替、撤销可恢复](assets/p3-ohos-blocks-delete-2026-11-30.jpg)

- **S2 变量与声音菜单（2026-11-30 复核）**：调色板改为分类标签；
  “变量”分类一键新建全局变量（自动命名 变量1/变量2），并生成
  设值/增加/显示/隐藏四种积木；“声音”分类用角色第一个声音生成菜单
  影子块。模拟器上新建变量 → 添加“将 变量1 设为 0” → 保存 → 强杀
  重启 → 重开“变量”分类，变量仍在。

    ![调色板变量分类与变量积木](assets/p3-ohos-blocks-variables-2026-11-30.jpg)

- **S2 输入槽编辑（2026-11-30 复核）**：布局给槽位附带输入名、类型
  （字面量/菜单/报告器）与字面量类型；点击槽位弹出编辑条：数字用
  ±1/±10 步进（也可键入），菜单用下拉选择（声音/造型），报告器提示
  暂不支持。模拟器上点“移动 10 步”的 10 → +1 两次变 12 → 保存 →
  强杀重启 → 重开仍是“移动 12 步”。

    ![点击槽位步进编辑并持久化](assets/p3-ohos-blocks-slot-2026-11-30.jpg)

- **S2 报告器嵌套（2026-11-30 复核）**：侦测/运算/变量分类新增报告器
  （x/y 坐标、计时器、加减乘除、随机数、比较、变量值）；点选后出现
  “点击输入槽插入”提示，点字面量槽即作为该输入的子积木写入，槽位
  显示报告器表达式。模拟器上把“x 坐标”插进“移动 12 步”→ 保存 →
  强杀重启 → 重开仍是“移动 x 坐标 步”。

    ![报告器嵌套进输入槽并持久化](assets/p3-ohos-blocks-reporter-2026-11-30.jpg)

- **S2 报告器编辑（2026-11-30 复核）**：选中积木后工具栏下方出现该
  积木的槽位大按钮（“STEPS：x 坐标”），点开报告器面板：显示报告器
  类型与参数行（起点/终点等，±1 步进），可“取出”恢复空字面量。
  模拟器上选中“移动”积木 → 点 STEPS 槽位按钮 → 面板显示
  “报告器：x 坐标 / 没有可编辑参数” → 取出后槽位清空、运行停止。
  参数行步进在桌面浏览器验证（随机数 1 到 10 → +1 → 1 到 11）。

    ![报告器面板与取出](assets/p3-ohos-blocks-reporter-edit-2026-11-30.jpg)

- **画笔诊断与 Canvas2D 重放（2026-12-01）**：工具栏显示“笔画数 + 最后
  一条命令”；模拟器实测 `扩展 pen`、累计 2000+ 条命令，最后一条为
  `dot d=1.0 c=0,0,1,1 (0,0)`——引擎/画笔状态正常，但当前挂载的
  Sprite1 只发“点”命令、没有位移笔画，说明测试挂到了不移动的脚本上。
  Canvas2D 改为在主画布重放命令历史（绕开 ArkWeb 离屏画布合成黑箱），
  桌面 --disable-webgl 下仍能画出完整圆环。核心集成测试加强为“落笔 +
  移动必须产生 Line 命令”，通过——说明引擎能产线段。模拟器只看到
  (0,0) 圆点，最可能是画笔挂在了不移动的目标/脚本上；Cat 行触摸选中
  也不稳定，轨迹复验继续挂起。排查发现角色行点不中的根因是**触摸 x 坐标
  一直点在舞台区**（侧栏从 x≈1120 开始，之前用了 800 左右）；改到
  x≈2400 后成功选中 Cat。但 Cat 是空目标（没有积木），画笔实际挂在隐藏
  的 Sprite1 上；诊断行显示 `点击 Cat#2 · 当前 Cat` 可确认选择。
  改用干净项目复验成功：新建作品（空名字自动生成时间名）→ 画笔分类
  添加“落笔” → 选中 → “插入到…” → 点“移动 10 步” → 绿旗。模拟器
  舞台出现蓝色圆环，工具栏 `笔画 1458 · line d=1.0 c=0,0,1,1 (40,-53)`，
  Canvas2D 主画布重放正常。之前失败是旧工程画笔挂载点/触摸 x 坐标
  （侧栏在 x≈2400）问题。

    ![模拟器画笔轨迹](assets/p3-ohos-pen-trail-2026-12-01.jpg)

    ![红色画笔轨迹](assets/p3-ohos-pen-color-2026-12-01.jpg)

    持续验证：保存并重开工程后蓝圈重新绘制（笔画 632）；再插入
    “将笔的粗细设为 4”后轨迹变粗（`line d=4.0`，笔画 1798），说明画笔
    状态/参数与 Canvas2D 重放都在模拟器上生效。

    颜色块复验时发现 **`pen_setPenColorToColor` 根本没有实现**（只进了
    调色板/布局，原语分发缺失）。补上 RGB→HSV 转换与分发、单测后，
    模拟器轨迹变为红色粗圆环：`line d=4.0 c=1,0,0,1`。

- **R4 原位补丁：拖动不重启（2026-12-01）**：核心新增
  `Runtime::set_target_position`，wasm 导出 `tesslo_patch_position`；
  舞台拖动落点不再 `reload`，而是写工程 JSON 后原地补丁运行时。模拟器
  复验：停止状态下拖动角色，X/Y 变为 121/38，步数保持 6798、线程 2
  （若整包重载会归零），运行期间拖动也不会打断脚本。

    ![拖动前：X/Y=0，步数 6798](assets/p3-ohos-patch-drag-before-2026-12-01.jpg)
    ![拖动后：X/Y=121/38，步数仍 6798](assets/p3-ohos-patch-drag-after-2026-12-01.jpg)

- **舞台背景原位切换 + 选中舞台修复（2026-12-01）**：
  `set_target_property` 允许舞台使用 `costume`（其余字段仍拒绝）。
  另外发现角色列表同时绑定 `@click` 与 `@pointerup`：点 Stage 时
  `pointerup` 先选中舞台、按钮从 2 行变 1 行导致列表上移，随后的
  `click` 落到别的角色，舞台永远选不中。移除多余的 `pointerup` 后
  Stage 可选中，+背景 打开 85 项背景库；模拟器选中 Stage 并添加 Arctic
  背景成功（画笔层保留），wasm 单测覆盖背景切换后的 `costumeMd5`。

    ![模拟器：选中 Stage 并添加 Arctic 背景](assets/p3-ohos-stage-backdrop-2026-12-01.jpg)

    背景下拉复验：点下拉箭头展开 backdrop1/Arctic，选 backdrop1 后舞台
    立即从 Arctic 切回原背景（画笔层与角色保留，未重载），并触发
    “已自动保存 02:51:39”。

    ![模拟器：原位切回 backdrop1](assets/p3-ohos-backdrop-switch-2026-12-01.jpg)

- **快照时间修正（2026-12-01）**：快照写入时把 `updated_at` 设为备份
  时刻（原先复制旧 meta，历史列表显示上一版时间），UI 用
  `toLocaleString('zh-CN')` 显示本地时间。模拟器验证：保存 02:43:46 后
  历史首条即 **2026/12/1 02:43:46**，与“已保存”提示一致。

    ![模拟器：历史时间与保存一致](assets/p3-ohos-history-time-2026-12-01.jpg)

- **自动保存（2026-12-01）**：编辑器改动后 1.5 秒防抖写入项目库（仅
  可保存的项目），工具栏显示“已自动保存 HH:MM:SS”；手动保存会取消
  待执行的自动保存。模拟器验证：编辑后出现“已自动保存 02:40:54”。
  注意：项目库快照的 `updated_at` 记录的是上一版时间，历史列表里最新
  一条会显示上一次保存时刻。

    ![模拟器：已自动保存](assets/p3-ohos-autosave-2026-12-01.jpg)

- **历史版本恢复（2026-12-01）**：编辑器“历史”列出项目库快照（每次
  保存自动生成），点“恢复”读回快照并重建编辑器。模拟器验证：保存两次
  → 历史列表 10 条 → 恢复一条后工具栏显示“已恢复历史版本”。

    ![模拟器：历史版本列表](assets/p3-ohos-history-list-2026-12-01.jpg)
    ![模拟器：恢复历史版本](assets/p3-ohos-history-restore-2026-12-01.jpg)

- **S6 独立 HTML 播放器导出（2026-12-01）**：编辑器头部“HTML”把当前
  工程导出为**单文件、离线**播放器：内联应用 bundle/CSS、核心 wasm、
  工程 JSON 与全部素材 dataURL；启动时 `__TESSLO_EMBED__` 走嵌入播放
  模式（无退出按钮）。桌面构建版导出后直接用 `file://` 打开验证可运行
  （4.4 MB demo）；模拟器点“HTML”显示“已导出 HTML”，文件写入项目
  `exports/`。导出需要构建版页面（开发服务器无法内联 bundle）。

    ![模拟器：已导出 HTML](assets/p3-ohos-html-export-2026-12-01.jpg)
    ![离线打开导出的播放器](assets/p3-standalone-html-player-2026-12-01.png)

- **作品库搜索与排序（2026-12-01）**：作品库新增“搜索作品”和排序
  下拉（最近更新/名称），与收藏筛选叠加。模拟器验证：排序切到“名称”
  后卡片顺序改变（demo-import / import / origin-root / touching-color…）。
  搜索复验：`uitest inputText` 写入 “demo” 后按 Enter（keyEvent 2054）
  触发提交，列表只剩 `demo-import` 与 `demo-import (2)`。

    ![模拟器：按名称排序](assets/p3-ohos-library-sort-2026-12-01.jpg)
    ![模拟器：搜索 demo](assets/p3-ohos-library-search-2026-12-01.jpg)

- **作品库收藏筛选（2026-12-01）**：作品库新增“只看收藏/显示全部”，
  按 `favorite` 过滤卡片，空状态区分“还没有收藏的作品”。模拟器验证：
  收藏“示例作品” → 只看收藏 → 仅剩该卡片；按钮切换为“显示全部”。

    ![模拟器：只看收藏](assets/p3-ohos-favorites-filter-2026-12-01.jpg)

- **Scratch 3 界面布局复刻（2026-12-01）**：按 scratch-gui 的
  `gui.css/stage.css/stage-header.css/sprite-selector.css` 重排编辑器：
  3rem 紫色菜单栏、左侧代码/造型/声音 tab + 分类栏/调色板/工作区、
  右侧 480×360 舞台 + 角色信息/角色卡片/添加按钮，移除“舞台/积木”
  视图切换；舞台支持全屏。细节清单见 `docs/plans/UI-scratch-parity.md`。

- **D3 起步：Rust Link 协议核心（2026-12-01）**：新增
  `packages/link-engine`（Rust）：
    - JSON-RPC 2.0 请求/响应与错误码
    - `discover` / `connect` / `disconnect` 会话状态机
    - `BleAdapter` trait + `FakeAdapter`（无硬件可测）
    - 单测：发现/连接/断开、未知方法、坏 JSON、namePrefix 过滤
    - WebSocket 服务 `Server::start`：回环监听、逐连接会话、JSON-RPC
      往返；已在测试中真实握手并收到 `Fake micro:bit`
    - Tauri 命令 `link_discover` + UI“设备”面板（经 platform-adapter，
      组件不直接调 Tauri）；当前注入 `FakeAdapter`，模拟器验证显示
      “发现 1 个设备 / Fake micro:bit / -42 dBm”。另有 `link_connect`
      命令与“连接”按钮，模拟器点击后显示“已连接：1 个服务”
    - **原生 OHOS BLE 桥**：从 git 历史恢复 ArkTS `BleTcpBridge`（TCP
      行式 JSON，20113），生成工程 `gen/ohos` 内启动；模拟器/
      `productModel === 'emulator'` 时走内置模拟外设，真机走
      `@ohos.bluetooth.ble`；`module.json5` 增加 ACCESS_BLUETOOTH 权限。
    - Rust `OhosBleAdapter` 连 20113，实现 scan/connect/getServices；
      Tauri 在 OHOS 目标注入该适配器，其他平台用 FakeAdapter。
      模拟器验证：设备面板发现 **BBC micro:bit / LEGO WeDo 2.0**（模拟
      外设），连接 micro:bit 显示 **已连接：1 个服务**。真实蓝牙硬件仍需
      真机复验。

- **`.tess` 导入（2026-12-01）**：作品库导入支持 `.sb3/.tess`；`.tess`
  用 `readTess` 还原工程与素材，再走同一套指纹去重/建项目流程。模拟器
  验证：推送 `demo.tess` → 选择文件 → 指纹命中已有 `demo-import`，
  直接打开并运行（未重复建项目）。同时把设计令牌从已删除的
  `packages/app` 复制到 `apps/ui/src/styles/tokens.css`，修复删除旧包后
  的 CSS 构建。

    ![模拟器：导入 .tess](assets/p3-ohos-tess-import-2026-12-01.jpg)

    ![模拟器：设备面板发现 Fake micro:bit](assets/p3-ohos-link-devices-2026-12-01.jpg)
    ![模拟器：连接 Fake 设备](assets/p3-ohos-link-connect-2026-12-01.jpg)
    ![模拟器：ArkTS BLE 桥发现模拟外设](assets/p3-ohos-ble-bridge-scan-2026-12-01.jpg)
    ![模拟器：通过 ArkTS 桥连接 micro:bit](assets/p3-ohos-ble-bridge-connect-2026-12-01.jpg)

- **R6 删除 vendor/scratch（2026-12-01）**：在 D5 删除 `apps/host` 后，
  又删除 `vendor/scratch`（868 MB）、`packages/app`/`state`/`ui` 旧
  React 产品层、依赖官方 VM 的差分/模糊/品牌测试与 `build-gold` 生成器；
  pnpm workspace/eslint/tsconfig/脚本同步清理。新 UI 只依赖
  `formats`/`platform-adapter`/`runtime`。删除后 `pnpm test`、`pnpm
  lint`、`build:ui`、HAP 构建安装、模拟器启动均通过。金标准 fixtures
  保留在 `tests/gold/`，但生成器已随官方 VM 删除。

    ![模拟器：删除 vendor 后启动](assets/p3-after-vendor-delete-2026-12-01.jpg)

- **D5/D6 删除旧壳（2026-12-01）**：`apps/host`（926 MB，含 ohos/
  android/ios）整体删除，`apps/` 只剩 `ui` 与 `desktop`；pnpm
  workspace/锁文件移除 host，删除 `build:hap`/`build:web`/`build:player`/
  `dev:ohos`/`build:link:csharp`/`build:compat-deps` 等旧脚本、旧
  `ohos-hap.yml` 与两个只测旧壳的单测；`ohos-common` 路径改到
  `apps/desktop/gen/ohos`，coding-rules 的宿主层说明改为 Tauri。
  删除后 `pnpm test`、`pnpm build:ui`、`build-desktop-ohos`、HAP 安装
  启动均通过。旧代码保留在 git 历史（tag `pre-d5-host-delete`）。
  **遗留**：D3 BLE/Link 与发布签名/CI 仍需迁到新壳。

- **R6 素材元数据固化（2026-12-01）**：`sprites/backdrops/costumes/sounds`
  四份清单复制到 `packages/assets/library-meta/`，`sync-media-library`
  改读这里。把 `vendor/scratch/.../libraries` 临时移走后重新同步仍得到
  341/85/896/354，选择器本地显示 896 项，媒体库构建已不依赖 vendor。
  vendor 其余引用只在兼容测试与旧 host，删除留待 D5/D6。

- **作品库一键播放（2026-12-01）**：作品卡片新增 ▶，点按后打开作品
  并直接进入整屏播放器。模拟器验证：作品库点示例作品 ▶ → 播放器
  打开并运行。

    ![模拟器：作品卡片播放按钮](assets/p3-ohos-library-play-2026-12-01.jpg)
    ![模拟器：一键进入播放器](assets/p3-ohos-library-play-view-2026-12-01.jpg)

- **S6 独立播放器视图（2026-12-01）**：编辑器头部新增“播放”，打开
  整屏 `PlayerView`（深色背景、16:9 容器内 4:3 舞台、绿旗/停止/退出），
  复用同一个 `Player`/Rust 运行时，不渲染编辑器面板。模拟器验证：
  “播放”打开后舞台居中显示并运行，“退出”返回编辑器；打开播放器时
  编辑器运行时会暂停（退出后显示“已停止”），不再双运行时叠加。

    ![模拟器：整屏播放器](assets/p3-ohos-player-view-2026-12-01.jpg)
    ![模拟器：退出后编辑器已停止](assets/p3-ohos-player-pause-2026-12-01.jpg)

- **声音试听（2026-12-01）**：属性栏声音列表改为可点整行按钮，调用
  `AudioPlayer` 播放并延迟刷新统计。侧栏按钮改为 2×2 网格，声音列表
  独占整行。桌面复验：停止后点 `Meow ▸`，统计“声音”3→4；模拟器复验：
  点按后显示“已试听 Meow”。

    ![模拟器：声音列表可点](assets/p3-ohos-sound-preview-2026-12-01.jpg)

- **D1 声音库（2026-12-01）**：素材同步加入 **354 个声音**（`sounds.json`），
  选择器新增“添加声音”模式（搜索 + 计数）；角色属性栏显示当前声音
  列表。模拟器验证：声音选择器显示 **354 项**，选中 A Bass 后声音列表
  变为 `声音 2 Meow A Bass`。素材总量 65 MB，HAP 48 MB。

    ![模拟器：声音库 354 项](assets/p3-ohos-sound-library-2026-12-01.jpg)
    ![模拟器：添加 A Bass](assets/p3-ohos-sound-added-2026-12-01.jpg)

- **D1 完整素材库（2026-12-01）**：`sync-media-library` 不再挑精选子集，
  改为全量 341 角色 / 85 背景 / 896 造型（44 MB，HAP 由 9 MB 增至
  33 MB）；素材选择器加搜索框与条目计数，缩略图懒加载。模拟器验证：
  添加造型选择器显示 **896 项**，选中 Arrow1-a 后立即成为当前造型并
  显示在舞台；此前只暴露 8 个造型。

    ![模拟器：完整造型库 896 项](assets/p3-ohos-full-library-2026-12-01.jpg)
    ![模拟器：从完整库添加 Arrow1-a](assets/p3-ohos-full-library-added-2026-12-01.jpg)

- **加速模式开关（2026-12-01）**：工具栏新增 ⚡ 按钮，调用
  `tesslo_set_turbo`；激活时按钮高亮。模拟器上运行 demo 后点 ⚡ 显示
  高亮，步数持续增长（关闭重绘让出）。工具栏状态文案保持单行可达。

    ![模拟器：加速模式高亮](assets/p3-ohos-turbo-2026-12-01.jpg)

- **R4 属性补丁（2026-12-01）**：扩展为
  `Runtime::set_target_property` / `tesslo_patch_target`，支持
  `x/y/size/direction/visible/costume`；属性面板的坐标、方向、大小、
  显示、造型切换改为写工程 + 原地补丁，并立即 `drawOnce` 刷新画面。
  模拟器复验：停止后取消“显示”，猫立即消失，步数仍 1116、线程 2
  （未重载）；切到 costume2 后舞台造型立即变化（wasm 单测断言
  `costumeMd5`）。

    ![模拟器：取消显示原位生效](assets/p3-ohos-patch-visible-2026-12-01.jpg)
    ![模拟器：切换造型原位生效](assets/p3-ohos-patch-costume-2026-12-01.jpg)

- **作品封面缩略图（2026-12-01）**：保存时从舞台画布生成 160×120 PNG
  dataURI，经 `project_save` 写入 `tesslo.json`；`ProjectStore::list`
  原先硬编码 `thumbnail: None`，已改为读取每个工程元数据。作品库卡片
  显示封面，模拟器保存“示例作品”后卡片出现舞台缩略图。

    ![模拟器：作品库封面](assets/p3-ohos-thumbnails-2026-12-01.jpg)

- **R3 补齐最后 2 个 opcode：颜色侦测（2026-12-01）**：
    - 核心：`sensing_touchingcolor` / `sensing_coloristouchingcolor`
      解析 `#rrggbb`/整数颜色，经 `Flags.color_probe` 回调宿主
    - wasm：导入 `tesslo_host_touching_color` / `tesslo_host_color_touching`
    - 运行时：`CoreSessionOptions.colorProbe` 接到渲染器
    - Canvas2D：离屏场景（排除目标）+ 目标轮廓遮罩，逐像素按 RGB 容差比较；
      WebGL 暂返回 false（ArkWeb 无 WebGL，实际回退 Canvas2D）
    - 单测：颜色解析/probe 调用；wasm 构建通过
      模拟器验证：导入“红色背景 + 猫 + 若碰到红色则大小设为 50”的 sb3，
      绿旗后猫变为 50% 大小（步数 1），证明像素侦测命中。

        ![模拟器：碰到颜色后缩小](assets/p3-ohos-touching-color-2026-12-01.jpg)

- **S5 Rust SVG 栅格化（2026-12-01）**：新增 `packages/svg`（resvg 0.45 /
  tiny-skia）：等比 contain 到目标画布，含单测；wasm 导出
  `tesslo_svg_rasterize` 与像素指针，`CoreSession.rasterizeSvg` 拷贝 RGBA。
  画板的 SVG 回填与**舞台皮肤**都已改为 Rust 栅格化：`ProjectSkins`
  对 SVG 调 `rasterizeSvg`，结果贴到离屏 canvas 作为皮肤；失败才回退
  WebView Image。服装物理尺寸按旋转中心×2 估算。模拟器
  验证：cat SVG → 画板（Rust 输出整只猫）→ 加红线 → 保存为 PNG 造型，
  舞台显示。核心 wasm 因 resvg 增大到约 3.1 MB。

    ![模拟器：Rust 栅格化 SVG 后进画板](assets/p3-ohos-svg-rust-2026-12-01.jpg)

    ![舞台皮肤由 Rust 栅格化 SVG](assets/p3-rust-svg-skins-2026-12-01.png)

- **S3 SVG 造型进画板（2026-12-01）**：当前造型为 SVG 时，先由 WebView
  栅格化回填画板（标题仍是“画板”，保存为**新 PNG 造型**）；PNG 才走
  覆盖编辑。模拟器验证：新项目的 cat SVG → 画板回填整只猫 → 加红线 →
  保存为“画板造型”，舞台显示猫 + 红线。Rust 侧 SVG 栅格化（S5）仍未做，
  这里只是复用 WebView 解码。

    ![模拟器：SVG 回填画板并保存为新造型](assets/p3-ohos-paint-svg-2026-12-01.jpg)

- **D4 .sb3 导入（2026-12-01）**：作品库新增“导入 .sb3”，走 `sb3ToTess`
  （formats）→ `host.create` + 逐个 `writeAsset` → 打开新工程。模拟器上
  系统文件选择器打开 → Downloads 双击 `import.sb3`（标准根目录
  project.json）→ 自动创建并打开新作品，舞台显示导入的猫；非法语料
  （`origin.sb3` 带 `origin/` 前缀）会显示 “sb3 missing project.json”。

    ![模拟器：导入 sb3 后打开](assets/p3-ohos-sb3-import-2026-12-01.jpg)

    资源复验：导入的 `origin-root.sb3` 含 2 个造型，切换 costume2 后舞台
    造型立即变化；舞台/角色属性、素材写入均正常（该样例无脚本，因此
    步数/声音统计为 0）。

    ![模拟器：导入作品的 costume2](assets/p3-ohos-sb3-costume-2026-12-01.jpg)

    重复导入：首次导入同名会自动加后缀 `demo-import (2)`；随后按
    `fingerprintProject` **内容指纹去重**，同一内容再导入直接打开已有工程
    （标题仍为 `demo-import`，不会再建 `(3)`），步数/声音/Rust 解码正常。

    ![模拟器：重复导入自动加后缀](assets/p3-ohos-sb3-dedup-2026-12-01.jpg)

    ![模拟器：指纹命中直接打开已有工程](assets/p3-ohos-sb3-fingerprint-2026-12-01.jpg)

    带脚本/声音的复验：用内置 demo 的 project.json + 素材重新打包为
    `demo-import.sb3` 导入 → 自动运行（步数 1548、线程 2、声音 8、
    `Rust 解码 1`），角色移动/播放正常，说明导入工程的脚本与声音素材
    完整可用。

    ![模拟器：导入 demo 后自动运行](assets/p3-ohos-sb3-running-2026-12-01.jpg)

- **S3 编辑已有造型（2026-12-01）**：当前造型是 PNG 时，打开“画板”会
  回填其像素并显示“编辑造型”；保存覆盖同一素材名，同时刷新 `AssetCache`
  避免继续用旧图。模拟器验证：画板造型（红色矩形）→ 编辑加一条红线 →
  保存 → 舞台同一造型立即更新。

    ![模拟器：编辑已有画板造型](assets/p3-ohos-paint-edit-2026-12-01.jpg)

- **S3 画板工具（2026-12-01）**：新增画笔/橡皮/矩形/椭圆/油漆桶/撤销
  （Rust 侧 12 步快照）；工具按钮与颜色/粗细同一工具栏。桌面验证矩形 +
  油漆桶填充。模拟器复验：加高角色头部按钮触摸区后，画板入口稳定；
  选“矩形”拖出方块 → “油漆桶”填充 → 保存为造型，舞台显示红色方块
  （新“画板造型”）。撤销核心单测覆盖；模拟器上因矩形本身已实心，
  撤销填充看不出差异，待用两笔不同图形复验。

    ![桌面画板工具：矩形与填充](assets/p3-paint-tools-desktop-2026-12-01.png)

    ![模拟器：矩形工具保存为造型](assets/p3-ohos-paint-rect-2026-12-01.jpg)

    ![模拟器：橡皮擦出透明缺口](assets/p3-ohos-paint-eraser-2026-12-01.jpg)

    ![撤销前：两条线](assets/p3-ohos-paint-undo-before-2026-12-01.jpg)
    ![撤销后：只剩第一条](assets/p3-ohos-paint-undo-after-2026-12-01.jpg)

- **S4 AudioWorklet 输出（2026-12-01）**：新增 `public/audio/tesslo-player-
  worklet.js`（音频线程混音：重采样、音高、音量、声像、循环），
  `AudioPlayer` 在用户手势后尝试 `audioWorklet.addModule`；成功则 PCM
  经 worklet 输出，失败回退原有 BufferSource。工具栏显示
  `Rust 解码 N · 音频 worklet|web`。进一步新增 `packages/audio-wasm`
  （43 KB）：worklet 内 `WebAssembly.instantiate` 加载 Rust mixer，
  `tesslo_audio_play/mix/stop_all` 完成重采样、音高、音量、声像与循环；
  wasm 加载失败时 worklet 回退 JS 混音。工具栏区分
  `音频 worklet+rs` / `worklet` / `web`。桌面与鸿蒙模拟器实测均为
  **`worklet+rs`**（ArkWeb 支持 AudioWorklet 内 WebAssembly），声音
  统计正常。

    ![模拟器：音频 worklet](assets/p3-ohos-audio-worklet-2026-12-01.jpg)

    ![模拟器：worklet 内 Rust 混音](assets/p3-ohos-rust-mixer-2026-12-01.jpg)

- **S3 画板首个闭环（2026-12-01）**：Rust 画布接 wasm（新建/清空/线条/
  矩形/椭圆/油漆桶/像素），Vue 侧新增“画板”弹窗：颜色、粗细、清空、
  笔刷预览由 wasm 光栅输出；保存时导出 PNG、以 32 位十六进制素材名写入
  宿主，追加“画板造型”并设为当前造型。模拟器上画红线 → 保存为造型 →
  舞台立即显示该造型（`画板造型` 出现在造型下拉框）。

    ![模拟器画板造型](assets/p3-ohos-paint-costume-2026-12-01.jpg)

- **S3 起步：Rust 画布核心（2026-12-01）**：新增 `packages/paint`：
    - RGBA 直通 alpha 画布、source-over 混合
    - 圆头线条/圆点、矩形、椭圆、油漆桶（连通区域）
    - 4 个单测（线条像素、裁剪、油漆桶边界、半透明/清空）
      尚未接 wasm 与 Vue 画板。

- **S4 起步：Rust 音频引擎（2026-12-01）**：新增 `packages/audio-engine`：
    - WAV 解码：PCM 8/16/24/32 位、IEEE float32、mono/stereo
    - 线性重采样到输出采样率
    - 双声道软件混音、循环、音量、停止
    - 4 个单测（解码、非 WAVE、混音夹紧、重采样）
      已接 wasm 与宿主：核心导出 `tesslo_wav_*` ABI，`CoreSession.decodeWav`
      拷贝交错 f32；`AudioPlayer` 对 `.wav` 用 Rust 解码后构造 AudioBuffer，
      `.mp3` 仍回退 `decodeAudioData`（输出仍是 WebAudio，后续换 AudioWorklet）。
      桌面与鸿蒙模拟器均显示 `Rust 解码 1`，声音统计正常。

        ![模拟器 Rust 解码 WAV](assets/p3-ohos-rust-audio-2026-12-01.jpg)

- **按钮式接入（2026-12-01）**：选中独立脚本后工具栏出现“插入到…”，
  进入目标选择模式（顶部提示），点任意目标积木即把脚本插到它前面；
  不再依赖小目标拖拽。桌面验证：画笔“落笔”→ 插入到移动积木前 → 绿旗
  后出现画笔轨迹。模拟器上按钮尚未复验（本轮触摸坐标仍不稳定）。

    ![按钮式插入画笔积木并画出轨迹](assets/p3-insert-button-pen-2026-12-01.png)

- **画笔积木进调色板（2026-12-01 复核）**：新增“画笔”分类（全部擦除/
  落笔/抬笔/图章/颜色/粗细），布局补 9 个 pen opcode 文案；添加画笔
  积木时自动给项目 `extensions` 加 `pen`，核心据此产生画笔命令。新增
  `pen_extension_emits_stroke_commands` 集成测试（落笔 + 移动 → 帧里
  有笔画命令）。模拟器上画笔分类与七个入口可见，应用运行正常。

    ![画笔分类积木](assets/p3-ohos-pen-palette-2026-12-01.jpg)

    桌面端到端验证：把“落笔”吸附进“重复执行”嘴部 → 绿旗 → 角色移动
    轨迹被画成蓝色圆环（WebGL 画笔层纹理 + 核心 pen 命令）；也可用
    “插入到…”按钮接入。模拟器上画笔分类可见，但触摸拖拽/目标选择
    仍不稳定，暂未跑出笔迹。

    ![桌面端到端画笔轨迹](assets/p3-pen-drawing-desktop-2026-12-01.png)

- **舞台拖拽角色（2026-12-01 复核）**：在舞台上按住角色拖动，渲染器用
  targetId 临时坐标**实时预览**（不动核心状态）；松手把落点写入工程
  `x/y` 并重载。模拟器上拖动 Cat 时角色跟随指针移动，松手后停在落点
  （状态“已停止”、步数归零）；保存 → 重启 → 重开位置保留。拖拽不改变
  朝向/造型，只做整角色移动。

    ![模拟器上拖拽角色实时跟随](assets/p3-ohos-stage-drag-live-2026-12-01.jpg)

- **渲染后端状态（2026-12-01 复核）**：舞台工具栏直接显示当前渲染后端；
  模拟器上显示“运行中 · canvas2d”，桌面 WebGL 时显示 webgl。

    ![工具栏显示 canvas2d 回退](assets/p3-ohos-renderer-badge-2026-12-01.jpg)

- **遗留积木进调色板（2026-12-01 复核）**：控制分类新增“重复执行直到
  不成立”“运行一次”，与计数器三件套一起在模拟器复验可见；应用仍以
  canvas2d 回退运行。

    ![控制分类中的遗留控制积木](assets/p3-ohos-legacy-palette-2026-12-01.jpg)

- **计数器进调色板（2026-12-01 复核）**：模拟器打开积木视图 → 控制
  分类，三个计数器积木显示在“等待直到”之后；应用仍以 canvas2d 回退
  正常运行。

    ![控制分类中的计数器积木](assets/p3-ohos-counter-palette-2026-12-01.jpg)

- **S1 后半：WebGL 后端（2026-11-30）**：`WebGLRenderer` 消费 Rust
  显示列表：按 md5ext 缓存纹理、3×3 矩阵变换、透明度/亮度 uniform、
  画笔层上传为纹理插在舞台与角色间、气泡画在 2D 覆盖层；WebGL 不可用
  时自动回退 Canvas2D，状态栏显示当前后端。桌面 Chromium 验证渲染正确
  （猫正立、方向 90）；**鸿蒙模拟器 ArkWeb 无法创建 WebGL/WebGL2 上下文，
  回退 canvas2d**，应用功能正常。像素级碰到颜色仍需 WebGL 像素缓冲，
  但 ArkWeb 当前不具备。

    ![桌面 WebGL 后端](assets/p3-webgl-desktop-2026-11-30.png)

- **S2 中间插入（2026-11-30）**：拖动脚本时，若指针落在另一段脚本
  的积木上，显示橙色插入线；松手把目标积木（及后续链）接到被拖脚本
  末尾，支持顶层脚本、普通 next 链与 C 形 SUBSTACK，拒绝帽子块与
  成环。桌面 Chromium 验证：新增“移动 10 步”拖到“碰到边缘就反弹”
  上 → 插入线出现 → 松手后顺序变为“移动 / 新移动 / 碰边 / 右转”。
  模拟器上因小目标触摸命中不稳定，尚未复验此条。

    ![拖动脚本到积木上：插入线](assets/p3-blocks-insert-before-2026-11-30.png)

- **D1 精选素材库（2026-11-30 复核）**：离线素材镜像从
  `apps/host/ohos/assets/fetched` 移到 `packages/assets/library`，构建时
  生成 12 角色/8 背景/8 造型的精选库（2.4MB）；编辑器“+ 角色 / + 背景 /
    - 造型”打开选择器，选中后素材写进项目、工程 JSON 追加目标/造型并
      重载舞台。模拟器上添加 Cat → 保存 → 重启 → 重开，Cat 与其造型仍在
      （投影证明素材确实落盘）。

        ![添加角色并持久化](assets/p3-ohos-add-sprite-2026-11-30.jpg)

- **编辑链路第一批（2026-11-30 复核）**：编辑器侧栏选中角色后可改
  名字/造型/X/Y/方向/大小/显示；改动写回工程 JSON 并重载核心立即
  反映到舞台。模拟器上关闭“显示”→ 保存 → 强杀重启 → 重开作品，
  角色仍隐藏、复选框仍为关。数值输入在模拟器上受 `uinput -t`
  注入限制，浏览器里已验证（X 0 → 150）。

    ![编辑器属性面板（隐藏状态已持久化）](assets/p3-ohos-editor-2026-11-30.jpg)

- **D4 导出（2026-11-30 复核）**：打开作品 → 点“导出”，页面用
  `@tesslo/formats` 组 `.sb3`（project.json + 全部素材 + tesslo.json），
  Rust 命令写到 `projects/<id>/exports/<名字>-<时间戳>.sb3`；侧栏显示
  完整路径。系统选择器与“下载”目录还没接，先落到沙箱。

    ![导出 .sb3 到项目目录](assets/p3-ohos-export-2026-11-30.jpg)

- **D2 项目库（2026-11-30 复核）**：模拟器上首次启动自动放入示例作品；
  作品库路径 `/data/storage/el2/base/haps/entry/files/projects`（Tauri
  的 `app_data_dir()` 在 OHOS 返回 unknown path，按沙箱约定回退，见
  `apps/desktop/src/projects.rs`）。点击作品 → `project_read` +
  `project_asset` 装配皮肤/声音 → 舞台运行；点保存后顶栏显示“已保存”，
  强杀重启后作品仍在且时间戳更新、没有重复播种，说明 Rust 侧注册表与
  原子写生效。

    ![作品库（保存并重启后）](assets/p3-ohos-library-2026-11-30.jpg)

- **发现的问题**：
    - ArkWeb 的 WebView 在本窗口形态下不派发
      `requestAnimationFrame`；播放循环改为 `setTimeout(16ms)` 驱动（帧率
      由核心 `stepTime` 决定，不依赖 vsync）。桌面浏览器不受影响。
    - `motion_ifonedgebounce` 当时**尚未实现**；随后补齐（R3 第二批），
      示例作品改为“移动 + 碰到边缘就反弹 + 转向”，在模拟器上验证角色
      始终留在舞台内（步数 1110、线程 1，截图确认）。边缘反弹依赖宿主
      回填的造型尺寸，页面在加载后调用 `tesslo_set_costume_size`。

### 复核结论

- 扁平化布局（`apps/ui` + `apps/desktop`，无 `src-tauri`）在鸿蒙模拟器
  上**端到端成立**：壳、UI、wasm 引擎、渲染都在真实 ArkWeb 里跑起来了。
- 下一步的硬缺口按依赖顺序：D1/D2 宿主服务（素材/项目）→ R3 剩余原语
  → S1 Rust 渲染器 → Vue 面板。
