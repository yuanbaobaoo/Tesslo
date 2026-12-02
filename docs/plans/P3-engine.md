# P3（引擎）：Rust 自研运行引擎架构

> 优先级 3 的引擎分册，与 [P3-features.md](P3-features.md) 并列。
> · 方向已定（2026-11-30）：Rust 作后端，前端 **Vue 3 + TS**，壳统一
> **Tauri**；页面内运行时用 wasm32，宿主能力由 Tauri 宿主内嵌的
> Rust 核心提供。**不再保留 ArkTS 业务壳。**
> · 当前布局：`apps/` 是 Tauri 应用根（Rust 壳在 `apps/src`，Cargo.toml /
> tauri.conf.json 在这一层），前端在 `apps/ui`，鸿蒙宿主工程在 `apps/ohos`
> （ArkTS + hvigor，手工维护）；旧 ArkTS 业务壳 `apps/host` 已删除。宿主
> 能力（素材/项目）在 Rust 壳，BLE 走 `apps/ohos` 的 ArkTS 桥。
> · 代码是方案验证实现（spike）：wasm 出口已落地；Tauri-OHOS 已在
> 鸿蒙模拟器跑通（见"验证记录"）。
> · 功能侧（Git、积木与代码）见 [P3-features.md](P3-features.md)。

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

## 目标

1. **自研运行引擎（Rust）**：Tesslo 自己拥有"把 .sb3 跑起来"的全部
   实现——项目模型、线程、调度、编译执行、事件、扩展宿主；核心用
   Rust 写：wasm32 跑在 WebView 页面内，原生核心链接进 Tauri 宿主；
   scratch-vm 不再是运行时依赖。
2. **兼容官方文件与技术路线**：`.sb3` / `project.json` 结构、官方
   opcode 语义、扩展 `getInfo()` ABI、表现语义；兼容性由**兼容契约 +
   官方引擎作裁判**保证。
3. **全部 Scratch 模块 Rust 重写**：vm、渲染器、积木引擎、画板、音频、
   素材/格式、内置扩展；`vendor/scratch` 只作迁移参考，R6 删除。
4. **前端 UI 统一 Vue 3 + TypeScript，壳统一 Tauri**（含鸿蒙
   Tauri-OHOS 实验分支）；一份 Web UI、一套壳。
5. **宿主服务全部迁到 Tauri + Rust**：素材、项目、BLE/Scratch Link、
   权限与文件对话框不再依赖 ArkTS 壳；`apps/` 只保留 `ui` 与 `desktop`。
6. **全平台一致、无 GC 热路径**：鸿蒙（手机/平板/PC）+ Windows /
   macOS / Linux；一份 `core`、一份 Web UI；原生 CLI 供 headless
   差分与基准。

## 现状与锚点

### 引擎栈的规模事实（2026-11-30 按代码统计）

这些数字决定"自研"该画在哪条线上、工作量落在哪里。

| 项                       | 数字                                                                                              | 出处                                |
| ------------------------ | ------------------------------------------------------------------------------------------------- | ----------------------------------- |
| scratch-vm 源码          | **35,574 行**（不含测试）                                                                         | `vendor/scratch/scratch-vm/src`     |
| 其中 engine 层           | 7,400（`runtime` 2,725 / `blocks` 1,373 / `execute` 581 / `thread` 404 / `sequencer` 361 / 其余） | 同上                                |
| 其中原语实现             | 2,504（`blocks/*.js`，**146 个已注册 opcode**，按 `getPrimitives()` 统计）                        | 同上                                |
| 其中扩展                 | 13,611（**13 个扩展目录**）                                                                       | `src/extensions`                    |
| 其中序列化               | 4,865（sb3 / sb2 / 素材）                                                                         | `src/serialization`                 |
| 其中 io / sprites / util | 1,217 / 1,319 / 1,348                                                                             | 同上                                |
| 积木类型                 | 176（含影子块与菜单块）；与原语 146 的差 = 无原语的影子/菜单块                                    | `scratch-blocks/src/blocks/*.ts`    |
| GUI 对 VM 的公开面       | **58 个成员**（`vm.*`，含 `on/emit/addListener/removeListener` 等）                               | `scratch-gui/src/containers         | components` |
| 渲染器                   | 5,163 行，**零 runtime 引用**：构造只吃 `canvas`，全部是方法调用                                  | `scratch-render/src/RenderWebGL.js` |
| 格式层                   | **已独立**：`.sb3` 读写走 JSZip + `project.json`，不经 VM                                         | `packages/formats/src/sb3.ts`       |
| 兼容测试基准             | **已在用官方引擎**：`scratch-vm/dist/node` 作语义裁判                                             | `tests/compat-matrix.test.ts`       |

三条结论直接决定方案：

1. **格式层已经是我们自己的**，自研运行时不用碰文件格式，只碰运行语义。
2. **渲染器与运行时零耦合**：这给了替换边界，但**渲染器仍要 Rust
   重写**（S1），不把它留成 JS。
3. **要自研的是 engine 层 + 原语 + 渲染器 + 积木/画板/音频**；第三方
   JS 扩展保留官方 ABI（用户内容），内置扩展 Rust 重写；sb2 放弃。

### 必须复刻的执行规格（原"引擎事实"）

自研之后，这些不再是"要嵌入的机制"，而是**规格**：每一条都要在新
运行时里成立，并由差分测试守着。

- **节拍**：默认每秒 60 次，兼容模式 30 次（`currentStepTime` 随之
  变化）。每个节拍依次做：清掉被停掉的线程 → 触发边沿激活的帽子 →
  跑监视器 → 推进所有线程 → 更新脚本发光 → 渲染。
- **线程推进**：一次一步——取出当前块，调用它的原语，再决定让出还是
  继续。一拍里留给线程推进的时间是 **75% × 节拍长度**
  （`sequencer.js` 的 `WORK_TIME`）。
- **让出**：只要有积木请求了重绘（运动、外观类都会请求），这一轮就
  提前结束，turbo / warp 除外。
- **循环**：`重复执行` 的循环体每跑完一轮，都会让出到下一个节拍
  （`scratch3_control.js` 注释原话 "Only execute once per frame"）。
- **warp**：500ms 内不因重绘让出（`Sequencer.WARP_TIME`）。
- **停止可发生在任意两步之间**：`停止 全部脚本 / 这个脚本 / 这个角色
  的其他脚本` 会随时终止线程。
- **控制流是解释器级的**：repeat / repeatUntil / repeatWhile / forEach
  / forever / waitUntil / if / ifElse / stop 靠线程栈帧与循环计数器
  实现，不是普通函数调用。
- **原语是现成的纯函数形态**：每块积木的叶子行为是 `(args, util)`
  函数，由 `runtime.getOpcodeFunction(opcode)` 取得，与"怎么走到这块
  积木"无关——**这是可以逐个搬过来的**。
- **弱类型语义锚点在 `Cast`**（`src/util/cast.js`）：`toNumber` /
  `toString` / `toBoolean` / `compare`。积木"()+()"是
  `Cast.toNumber(a) + Cast.toNumber(b)`（数值相加），字符串拼接是
  另一个积木"连接"。
- **发光信号不够细**：scratch-vm 只发 `SCRIPT_GLOW_ON/OFF`（整段脚本、
  仅当前编辑的角色），`BLOCK_GLOW_*` 从未发出。自研运行时的"步"天然
  带块 ID，逐块高亮是免费得到的。
- **扩展可以在运行时定义**：官方扩展走 `getInfo()` 返回 blocks 数组，
  每个 opcode 一个方法。第三方扩展同一套 ABI。
- **广播是变量，不是独立表**：官方把广播消息存成舞台 `variables` 里
  `type: "broadcast_msg"` 的变量；广播名匹配**大小写不敏感**；舞台的
  `broadcasts` 注册表缺失时，广播不会启动任何脚本（差分测试踩过）。
- **warp 内的等待**：官方 `wait` 在 warp 里是"同一拍内空转直到计时结束"，
  核心侧按拍让出（状态等价、时序不同）。差分暂不覆盖 warp + wait 的组合。
- **边沿触发帽子**：每拍在推进线程**之前**求值；谓词看到的是**上一拍**的
  `currentMSecs`（官方 `stepThreads` 才更新时钟）；只有"假 → 真"才起线程
  （首次为真也算上升沿）；同一帽子的线程还在跑时不重启。
- **工程 XML 与运行时 XML 的差异**：官方 `blocks.toXML()` 对 C 形分支也
  输出 `<value>`，而 Blockly 的工程 XML 用 `<statement>`；桥按后者输出，
  比对时归一化。影子块在 XML 里是独立节点，sb3 里压缩成原始值数组。
- **JSON 键序必须保留**：`serde_json` 默认用 BTreeMap 解析对象，键会按
  字典序进入 `IndexMap`，导致"绿旗脚本的启动顺序"变成字母序（官方按
  project.json 的书写顺序启动线程）。必须开 `preserve_order` feature。
- **广播要对每个目标各起一条线程**：广播帽子在**克隆体**上也会触发；
  只按 `program.target_id` 启动会漏掉克隆体（官方 `allScriptsByOpcodeDo`
  遍历 executableTargets）。
- **询问并等待是全局问答**：官方 `askAndWait` 返回 Promise，回答前线程一直
  挂起；无头运行时两侧都永远不继续，因此差分一致。回答由宿主通过
  `tesslo_answer` 注入，`sensing_answer` 读最近一次回答（默认空串）。
- **按键帽子由宿主注入**：`tesslo_key(键名)` 先启动匹配该键的帽子、
  再启动 `any` 帽子（官方 `KEY_PRESSED` 的两步顺序）；键名由宿主归一化
  （`space` / `left` / `up` / 单字符大写）。
- **点击帽子由宿主注入**：`tesslo_click(目标 ID)` 在指定目标上启动
  `event_whenthisspriteclicked` / `event_whenstageclicked`，命令行走
  `--click tick:目标`；点击类帽子同样属于"重启已有线程"。
- **背景切换帽子**：官方 `_setBackdrop` 在切换后总会
  `startHats('event_whenbackdropswitchesto', {BACKDROP: 新名字})`（即使
  名字没变），且该帽子属于"重启已有线程"一类。
- **同名帽子不会并行**：官方 `startHats` 对已有线程按帽子元数据处理——
  绿旗/点击/广播接收是**重启**已有线程，按键/克隆启动/边沿是**忽略**；
  同一拍连发两次广播时，接收脚本只跑一次。之前的实现会并行起两条线程。
- **`pen clear` 不创建画笔状态**：官方 `clear` 只清画布，不调
  `_getPenState`；所以没画过笔的目标清空后状态仍是"未初始化"。
- **差分快照要深拷贝可变状态**：官方的 `effects` 是原地修改的对象，
  快照按引用保存会让**先前帧**也看到最终值（曾因此产生假差异）。
- **画笔状态惰性初始化**：官方 `_getPenState` 在第一次用画笔积木时才给
  目标挂状态；粗细 clamp 1..1200，色相 `wrapClamp(0,100)`——注意官方
  `wrapClamp` 的范围是 `max-min+1`（101），所以 150 环绕到 **49** 而不是
  50；饱和度/亮度/透明度 `clamp(0,100)`。作品没启用 `pen` 扩展时积木不生效。
- **画笔绘制是"命令流"而不是状态**：核心每拍产出点/线/清空命令，
  `pen down` 立即在当前位置点一个点（官方 `penPoint`），落笔期间每条
  位置变更的指令产出一条线段；宿主按序画到共享画笔皮肤上。
- **旋转风格只影响绘制**：官方 `_getRenderedDirectionAndScale`——任意旋转用
  原方向；左右翻转固定 90° 且 direction<0 时 X 缩放置负；不旋转固定 90°。
  模型里存官方三种字符串，帧里编成 0/1/2。
- **克隆体插在源角色"身后"**：官方 `createClone` 会
  `goBehindOther(cloneTarget)`，克隆体占用源角色的执行位置、源角色上移一位；
  删除克隆体要从执行顺序里移除。
- **帽子按执行顺序的反向启动**：官方 `allScriptsByOpcodeDo` 从
  `executableTargets` 末尾往前遍历，所以"层序靠前"的先跑；`go to front`
  是把目标移到 `executableTargets` **末尾**。
- **层序积木的 opcode 是 `looks_goforwardbackwardlayers`**（不是
  `...backward`），且 `FRONT_BACK`/`FORWARD_BACKWARD` 与 `'front'/'forward'`
  是**精确比较**（不走大小写归一）。
- **无头差分的输入设备要显式置零**：官方 VM 不灌数据时 `sensing_mousex`
  返回 `undefined`（不是 0），必须 `postIOData('mouse', {x:240,y:180,...})`
  把舞台坐标对齐到 (0,0)，`keyboard` 置 none。
- **`sensing_of` 的 PROPERTY 是下拉字段，OBJECT 才是菜单输入**：把
  PROPERTY 也当输入找会永远拿到 0。
- **菜单块是影子块，opcode 命名不可靠**：`looks_costume`、`looks_backdrops`
  根本没有 `menu` 后缀，而 `control_create_clone_of_menu`、
  `event_whengreaterthanmenu` 有。按"shadow + 有字段"识别菜单块，取第一个
  字段当字面量——否则 `切换造型` 会读到 0，把造型切到最后一个。
  （这是随机差分首跑抓到的真 bug。）
- **自定义积木**：`procedures_definition` 的 `next` 才是过程体；参数签名在
  影子块 `procedures_prototype` 的 `mutation` 里（`proccode` / `argumentids`
  / `argumentnames` / `warp`，数组是字符串化 JSON）。参数报告器按**参数名**
  在最近的有参数表的栈帧里取，取不到给空串。
- **克隆体**：官方 `makeClone` 复制属性与**本地变量 / 列表**（同 ID、
  按值深拷贝），全局变量留在舞台上、克隆体靠查找回退共享；绿旗
  `stopAll` 销毁全部克隆体；上限 300。差分快照因此要按**目标序号**
  比对——克隆体与原角色同名。
- **线程启动顺序 = 顶层积木插入顺序**：官方 `getScripts` 按解析顺序
  返回脚本，广播新起的线程在**同一拍内**就会被推进。核心侧用
  `IndexMap` 保序复刻（2026-11-30）。
- **宿主与页面**：WebView 页面没有设置内容安全策略；编码规范 §6 禁止
  产品代码使用 `eval` / `Function`，加载编译产物需要补一条说明。
- **语料不够用**：`tests/corpus/` 的 24 个官方固定件是格式边界样本，
  不是覆盖九类积木的示例项目。
- **行为金测已补**：29 个差分用例的官方逐拍快照固化在 `tests/gold/`
  （每例 20 拍），`tests/gold.test.ts` 不依赖官方 VM 即可回归；
  重新生成用 `node scripts/build-gold.ts`。长尾语义仍靠实时差分
  （`tests/runtime-diff.test.ts`）。语料仍不足（见上）。
- **可以拿 TS 编译器当校验器**：产品层全部是 TypeScript（strict），
  TypeScript ^5.8 已是开发依赖（实装 5.9.3）。
- **可用的测试裁判是官方的**：`tests/compat-matrix.test.ts` 已经在
  node 里跑 `scratch-vm` 的 dist。同一套装配可以升级为"逐拍差分"的
  裁判，比"和我们自己昨天的实现比"更权威。

## 需求口径

### 引擎（维护者口径，2026-11-30）

- **可以自研运行引擎，抛弃 scratch 那一套执行栈。** 优先级不是约束，
  维护者已授权。
- **必须兼容官方版本文件与技术路线。** 这里的"技术路线"指 Scratch 的
  公开契约，不指它的代码：
    - 文件：`.sb3` / `project.json` 结构、素材按 `md5.ext` 内容寻址；
    - 积木：官方 opcode 集合与语义、影子块与菜单块、自定义积木 mutation；
    - 扩展：官方 `getInfo()` ABI、第三方扩展可加载、外设走 Scratch Link；
    - 表现：舞台画面、造型与特效、声音、监视器的可见行为。
- **凡 Tesslo 私有内容必须可降级**：官方 Scratch 打开时不得崩溃，未知
  积木显示为灰块，作品仍可运行与保存。

## 谁做什么

| 事情                                                    | 谁做                                                                         |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 运行作品（模型 / 线程 / 调度 / 编译 / 原语 / 扩展宿主） | Tesslo 自研运行时（Rust）                                                    |
| 官方 `.sb3` 兼容性裁判                                  | 官方 `scratch-vm`（仅测试环境）                                              |
| 前端 UI（编辑器、播放器界面）                           | `apps/ui`：Vue 3 + TS + Vite                                                 |
| 积木编辑、画板、WebGL 渲染                              | Rust 重写（`block-engine` / `paint-engine` / `render`）；Vue UI 只做壳与面板 |

## 技术设计：自研运行引擎（Rust）

### 为什么是 Rust，以及它跑在哪

- **核心用 Rust 写**：模型、线程、调度、编译、原语、扩展宿主，全部在
  `packages/core` 里；前端 UI 由 `apps/ui`（Vue 3 + TS）编写，
  壳是 Tauri。
- **双出口（2026-11-30 决定）**：
    - **wasm32**：跑在 ArkWeb 的 WebAssembly 里，供页面内运行时（编辑器
      预览、播放器页面）。它与渲染器、积木 UI 在同一个 JS 上下文，
      **跨边界的是每拍的帧数据，不是每个积木**；各平台共用同一份 wasm。
    - **Tauri 宿主**：原生 `core` 直接链接进 Tauri（桌面与鸿蒙同构），
      经 Tauri command 提供项目读写、素材、导出、缩略图、后台任务；
      页面内不逐拍调用，tick 仍走 wasm。
    - **原生 CLI**（`tesslo-trace` / `bench`）：headless 差分与基准。
- **为什么不是"只有 wasm"**：文件/导出/后台需要原生能力；经 Tauri
  command 暴露，页面内 tick 仍走 wasm，避免每拍 IPC。两者共用 `core`。
- **wasm 出口用 C ABI**（`extern "C"` 导出 + 手写内存视图 + 版本化的
  帧协议），不引 `wasm-bindgen`：少一条工具链依赖，ABI 可测、可回溯。
- **Tauri command 的边界与线程模型**见 ADR-012；页面内运行时坚持 wasm。

### 全量 Rust 重写清单

**原则（2026-11-30 维护者指令）：Scratch 的模块全部用 Rust 重写。**
Vue UI 只做前端界面，不再加载上游 Scratch 的 JS 模块（测试裁判
除外）。

| 上游模块（`vendor/scratch`） | Rust 归属                      | 说明                                           |
| ---------------------------- | ------------------------------ | ---------------------------------------------- |
| `scratch-vm`                 | `packages/core`（已有）        | 模型 / 调度 / 编译 / 原语 / 扩展宿主           |
| `scratch-parser`             | `core::project`                | `.sb3` / `project.json` 校验与加载             |
| `scratch-storage`            | `packages/assets`              | 素材寻址、缓存、md5                            |
| `scratch-svg-renderer`       | `packages/assets::svg`         | SVG 解析 / 栅格化                              |
| `scratch-render`             | `packages/render`              | drawable / skin / effects / pen / WebGL        |
| `scratch-blocks`             | `packages/block-engine`        | 积木模型、布局、吸附、序列化；UI 由 Vue 绘制   |
| `scratch-paint`              | `packages/paint-engine`        | 位图 / 矢量编辑操作；UI 由 Vue                 |
| `scratch-audio`              | `packages/audio-engine`        | 解码 / 音效 / 调度；输出经 WebAudio 或 OHAudio |
| `scratch-l10n`               | `core::l10n`                   | 消息目录数据 + 加载                            |
| `scratch-render-fonts`       | `packages/assets`              | 字体数据                                       |
| `scratch-gui`                | **不迁移**                     | 由 `apps/ui`（Vue）重写 UI，不再用上游 GUI     |
| `scratch-link`（C#）         | `packages/link-engine`（后续） | BLE 协议与服务，Rust 重写                      |

边界：

- **第三方 JS 扩展**按官方策略处理（显式加载、独立 Worker、官方
  API 子集、网络保留），只替换宿主实现，不迁移上游加载器。
- **官方内置扩展**（pen / music / …）改为 Rust 实现。
- **官方 `scratch-vm`** 仅测试裁判，不进生产包。
- **迁移期** `vendor/scratch` 只作规格参考与回归对照，R6 结束时删除。

### 兼容契约（五条，可验收）

1. **文件**：`.sb3` 与 `project.json` 双向；素材 `md5.ext`；Tesslo 私有
   数据只以可选成员（`tesslo.json`）或在官方忽略的位置携带。
2. **积木**：官方 opcode 集合与语义逐条对齐；影子块、下拉菜单、动态
   菜单、自定义积木（mutation / proccode）齐全。
3. **扩展**：官方 `getInfo()` ABI；第三方单文件扩展可加载；外设扩展
   经 Scratch Link（20111）走原有协议。**内置扩展全部 Rust 重写**；
   第三方 JS 扩展通过接入接口按官方 ABI 加载。
4. **表现**：造型切换、四类特效、图层顺序、尺寸与旋转中心、画笔、
   克隆体可见性、声音调度、监视器——由视觉与行为回归守。
5. **降级**：任何 Tesslo 私有积木，在官方 Scratch 里必须表现为"未知
   积木"（灰块），加载不崩、可运行其余部分、可保存。

裁判：**官方 `scratch-vm` 的 node dist**，只在测试环境存在，不进生产包。
它已经是仓库里现成的兼容矩阵装配（`tests/compat-matrix.test.ts`）。

### 分层与包

```text
apps/
├─ ui/               # Vue 3 + TS + Vite 的唯一前端
└─ desktop/          # Tauri 2.x 壳；Cargo.toml / tauri.conf.json /
                     # src/ / capabilities/ 直接在这一层（无 src-tauri）
packages/
├─ core/             # [已有] 引擎：模型 / value / 编译 / 调度 / 原语 / 扩展宿主
├─ core-wasm/        # [已有] wasm 出口：C ABI、帧协议
├─ render/           # [待建] Rust 渲染器：drawable/skin/effects/pen/WebGL
├─ block-engine/     # [待建] 积木模型、布局、吸附、序列化（UI 无关）
├─ paint-engine/     # [待建] 画板引擎：位图 / 矢量操作
├─ audio-engine/     # [待建] 音频：解码 / 音效 / 调度
├─ assets/           # [待建] 素材寻址 / 缓存 / SVG 栅格化 / 字体
├─ runtime/          # TS 胶水：会话、帧解码、宿主桥
├─ codegen/ merge/ formats/ state/ app/ platform-adapter/
vendor/scratch/      # 迁移期规格参考，R6 后删除（不进生产包）
```

依赖规则（延续架构 §4，CI 强制）：

```text
app → state / ui / formats / codegen / platform-adapter
packages/runtime(TS) → wasm 核心（唯一引擎入口）
block-engine / paint-engine / render / audio-engine → 不依赖 UI 框架
core 不依赖 JS；渲染/音频的输出经薄绑定交给 WebView 或系统 API
vendor/scratch 仅测试与对照；生产构建必须排除
```

新包要注册三处（与既有包一致）：eslint boundaries（element / allow /
files 匹配）、`typecheck:product`、`test:product`；Rust 侧是
`cargo fmt --check` / `cargo clippy -D warnings` / `cargo test`。

### 目录布局

- **`packages/` 本身就是 Cargo 工作区根**：`packages/Cargo.toml`、
  `packages/Cargo.lock`；成员随重写推进增加 `core-wasm`、`core-napi`、
  `render`、`block-engine`、`paint-engine`、`audio-engine`、`assets`。
- `rust-toolchain.toml` 留在仓库根，工具链对整个仓库生效。
- **Scratch 兼容源码整体移到 `vendor/scratch/*`**：只作迁移期规格参考
  与回归对照，R6 结束时删除；生产构建不得包含其中任何模块。
- 原则：产品代码在 `packages/`，临时兼容代码在 `vendor/`，不把引擎源码
  长期留在产品目录里。

### 数据面：核心与 JS 的边界

边界只走两条通道，避免逐积木跨界：

- **上行（JS → 核心）**：加载项目、编辑操作（积木 / 角色 / 变量 / 造型
  的增删改）、输入事件、扩展回调的返回值。编辑是低频的。
- **下行（核心 → JS）**：每拍一帧增量。
    - 目标状态：`(targetId, x, y, direction, scale, visible, costume,
      effects…)`
    - 监视器值与当前运行的线程数
    - 发光块 ID（逐块高亮，比上游的整段发光更细）
    - 扩展请求：本拍需要 JS 做的事（画笔、声音、外设、说话气泡）
- **内存**：状态全部由核心持有；JS 只读帧缓冲（定长头部 + 顺序字段，
  `DataView` 直读，不反序列化 JSON）。JS 不持有目标对象，只持有稳定 ID。
- **协议**：v1 的布局写在 `packages/core/src/frame.rs`，字段只增不删；
  解码侧先校验 magic/version，错版本直接报错。
- **编辑回写**：积木编辑器每次改动 → 结构 patch → 核心只重编译受影响的
  脚本，不整项目重建。

### ABI 与帧协议

- **wasm 出口**：手写 `extern "C"` 导出（`tesslo_load` / `tick` /
  `capture_frame` / `answer` / `click` / `key` / `stop_all` …），不引
  `wasm-bindgen`；字符串 UTF-8，调用方分配/释放，错误用返回码 + 错误文本，
  不把 panic 跨边界。
- **帧协议 v10**：`magic + version + 目标状态 + 变量/气泡/造型/effects/
  layer/rotationStyle/pen + 本拍画笔命令 + 运行中线程（含 glowBlock）+
  本拍声音命令`。
  每拍全量快照，增量在 TS 适配层算；全量便于回放与差分。
- **Tauri command**（宿主侧）：`load_project` / `export_html` / 文件与
  素材操作；页面内运行时走 wasm，不走 command 逐拍调用。
- **2026-11-30 追加的 ABI**：`tesslo_load_with_renderer`（声明宿主已接
  渲染器，尺寸类积木才生效）、`tesslo_mouse(x, y, down)`、
  `tesslo_set_timezone(min)`、`tesslo_set_costume_size(md5ext, w, h)`
  （宿主解码造型后回填，边缘反弹/包围盒/碰到目标依赖它）。帧协议
  v10 在帧尾追加声音命令；v9 及以前字段不变。
- **积木布局 ABI（2026-11-30）**：`tesslo_blocks_layout(blocksJson)` +
  `tesslo_blocks_ptr/len` 输出积木显示列表（块/文本/槽位 + 坐标 + 颜色 +
  字号）；不依赖运行时，编辑期可随时重排。
- **渲染 ABI（2026-11-30）**：`tesslo_skin_register(md5ext, id, w, h,
  rx, ry, resolution)` / `tesslo_skin_clear` 登记皮肤几何；
  `tesslo_render_build` + `tesslo_render_ptr/len` 产出显示列表（目标 ID、
  皮肤、舞台标记、坐标、角度、缩放、透明度、亮度）；`tesslo_hit_test`
    - `tesslo_hit_ptr/len` 返回命中目标。几何全在 Rust，宿主只执行绘制。

### 原生出口（Tauri 宿主）

- 原生 `core` 与 Tauri 宿主同进程（桌面 / 鸿蒙同构），经 Tauri command
  暴露：项目读写、素材、导出、缩略图、后台任务。
- **页面内不逐拍调用 command**：tick 在 WebView 的 wasm 里；帧不经 IPC。
- 重活（导出、批量素材）在 Rust 侧异步执行，完成后回调；不阻塞 UI。
- 帧字节在 wasm 内消费；导出等大数据用流式写盘，不长期持有内存。
- 播放器同样走 Tauri 宿主 + wasm 运行时，不另设 NAPI 路径。

### 执行模型

- **一步 = 一次原语调用**。控制积木（if / repeat）本身不单独计步；
  循环的"让出点"沿规格（非 warp 每轮让出）。**步的精确边界以官方
  sequencer 为裁判，用差分测试钉死**，不在设计文档里臆断。
- **线程是核心侧的状态机，不是 JS 调用栈**。线程持有：起始块、目标、
  状态、warp 计时器、让出原因；推进到让出点或结束，并把最后执行的
  块 ID 写进帧里供发光。

    ```rust
    // 核心内部：推进一个线程到让出点或结束
    enum StepOutcome {
        // 让出到下一拍，或让出本轮
        Yielded,
        // 线程（脚本）结束
        Done,
    }
    ```

- **方言积木全部在核心内执行**：编译器把脚本图编成执行体（枚举 +
  特化函数），叶子调原语，控制流是核心自己的状态机。没有 JS 生成器，
  也就没有原方案"async 与 generator 两种形态"的分裂。
- **自由代码是唯一的外部线程**（C3 落地）：执行体在 JS 里，核心通过
  `resume_external_thread(id)` 回调推它一步，JS 侧在 `await step()`
  处让出。它共用同一个调度器与同一套步计数，但**只在含代码积木的
  作品里存在**。
- **单路径执行**：不保留"解释器兜底"。
    - 编译失败的脚本降级为**通用调用形态**：`call('opcode', ...)` 逐个
      原语走同一条调度路径，仍是执行体的一部分，不是第二个执行器。
    - 好处是砍掉一条永久维护的第二执行路径；代价是没有"自研运行时的
      旧实现"当基准。基准换成**官方引擎**——比自己的旧实现更权威，也
      更不容易被"两边一起错"掩盖。
    - 这条是相对 11-25 版的**实质改变**：原方案"解释器保留"作废。

### 调度器规格

按 `_step` 的顺序逐条实现，逐条由差分测试守：

| #   | 规则                                                        | 出处                  |
| --- | ----------------------------------------------------------- | --------------------- |
| 1   | 一拍 = `currentStepTime`（60Hz 或 30Hz）                    | `runtime.js`          |
| 2   | 拍内顺序：清停 → 边沿帽子 → 监视器 → 推进线程 → 发光 → 渲染 | `runtime._step`       |
| 3   | 线程推进预算 ≤ 75% × `currentStepTime`                      | `sequencer.WORK_TIME` |
| 4   | 任一积木请求重绘 → 本轮结束（warp 除外）                    | `sequencer`           |
| 5   | 非 warp 循环每轮让出                                        | `scratch3_control`    |
| 6   | warp 内 500ms 不因重绘让出，超时让出                        | `sequencer.WARP_TIME` |
| 7   | 三种停止在任意两步之间生效                                  | `runtime/thread`      |
| 8   | 克隆体继承脚本与状态，上限 300                              | `runtime`             |
| 9   | 广播并等待：等所有接收线程结束                              | `runtime`             |
| 10  | 计时类（wait / glide / say n 秒）用线程内计时器，不阻塞     | 各原语                |
| 11  | 监视器在拍内固定时点刷新                                    | `runtime`             |
| 12  | 发光按块上报（自研后比上游更细）                            | 本方案                |

时钟必须可注入：差分测试给两侧同一个"每拍前进 `stepTime`、拍内不变"
的假时钟；预算判定用可替换的 `TickClock`，保证一拍只跑一轮线程。

### 渲染（Rust 重写）

- **渲染器逻辑全部在 Rust**：drawable 生命周期、图层顺序、皮肤、七项
  图形效果、画笔（pen skin）、舞台快照，全部由 `packages/render` 实现。
- **GPU 调用**：wasm 出口经 WebGL（薄 JS 绑定）；原生出口经 OHOS
  OpenGL ES / EGL。渲染决策在 Rust，WebView 只提供上下文与调用桥。
- **跨边界**：核心仍只产出帧；渲染器消费帧并在 Rust 内维护 drawable
  账本，不再把账本放在 JS。
- **输入**：命中测试由 Rust 渲染器计算（几何在渲染器里），结果用于
  `tesslo_click`。
- **替换目标**：删除 `scratch-render` 依赖；视觉回归基线在 S1 建立。

### 壳与 WebView 集成（全平台）

- **加载**：Vue 构建产物与 wasm 打进 HAP rawfile，Tauri WebView 加载；
  `WebAssembly.instantiate` 初始化运行时。
- **渲染**：`packages/render`（Rust）；wasm 经 WebGL 薄绑定绘制，Tauri 宿主的 WebView 只提供画布与生命周期。
- **输入**：命中测试在 JS（渲染器几何）完成后调 `tesslo_click`；键盘事件
  归一化为 Scratch 键名后调 `tesslo_key`。
- **生命周期**：前后台切换由 Tauri 宿主控制 tick；恢复时传入当前时钟；
  崩溃恢复由壳负责，核心不持有全局资源。
- **权限**：wasm 无文件/网络权限；素材与文件能力由宿主服务提供，保持
  现有权限模型（`CUSTOM_SANDBOX` + `READ_WRITE_USER_FILE`）。

### 跨平台壳与前端 UI

**目标平台**：鸿蒙（手机/平板/PC）、Windows、macOS、Linux；浏览器只作
开发调试。

**前端 UI：一份 Vue 3 + TypeScript 应用，多壳承载。**

- **技术栈（2026-11-30 决定）：Vue 3.5.x（最新稳定）+ TypeScript +
  Vite**；Composition API、`<script setup lang="ts">`、严格 TS。Vue 4
  尚未发布（当前只有 3.6 RC），代码按 3.x 写，保留升级路径。
- 业务 UI 放在 **`apps/ui`**，Vite 产出静态资源；Tauri（桌面 / 鸿蒙
  实验分支）与 ArkWeb 回退壳都加载同一份产物。
- 现有 React / `scratch-gui` 只作**迁移参考**，不进入新 UI；功能对齐后
  随 `vendor/scratch` 一起删除。
- **状态**：Pinia；**路由**：只有设置/关于等少量页面，编辑器主界面不
  强行路由化；**i18n**：vue-i18n；**样式**：复用 `packages/app/src/ui`
  的设计令牌（CSS 变量），组件重写。
- **边界**：组件不直接 import `@tauri-apps/api`；所有壳能力经
  `platform-adapter`（新增 `desktop` 实现，内部用 Tauri API）。运行时
  经 `@tesslo/runtime` 门面访问 wasm；积木引擎 / 渲染器 / 画板 / 音频
  的 Rust 输出挂在 Vue 管理的 `<canvas>` 上。
- **目录**（建议）：

    ```text
    apps/ui/
    ├─ src/app/          # 启动、布局、主题
    ├─ src/features/     # 舞台、积木、角色、造型、声音、代码视图、设置
    ├─ src/stores/       # Pinia
    ├─ src/platform/     # platform-adapter 的 Vue 注入
    ├─ src/components/   # 通用组件
    └─ src/i18n/
    ```

- **测试**：Vitest + Vue Test Utils；端到端用 Tauri WebDriver / Playwright；
  视觉回归按 WebView 引擎留基线。
- **当前骨架（2026-11-30）**：`apps/ui` 已可 `typecheck` / `build`；
  Tauri 桌面骨架在 `apps/desktop`，`cargo check` 与 debug 构建通过；
  Tauri-OHOS 探针已在模拟器跑通。
- **迁移**：新 UI 是绿地重写，按面板逐步替换；旧 React UI 在功能对齐前
  保留为回退，R6 之后删除。两套 UI 不同时维护业务逻辑，逻辑都在
  Rust/TS 域包。

**壳矩阵**

| 平台           | WebView            | 壳                     | 原生桥                         |
| -------------- | ------------------ | ---------------------- | ------------------------------ |
| Windows        | WebView2           | **Tauri 2.x**          | Tauri command（Rust 原生核心） |
| macOS          | WKWebView          | **Tauri 2.x**          | Tauri command                  |
| Linux          | WebKitGTK          | **Tauri 2.x**          | Tauri command                  |
| 鸿蒙           | ArkWeb             | Tauri OHOS（实验分支） | Tauri command                  |
| 浏览器（开发） | Chromium / Firefox | 无                     | 内存适配或本地服务             |

- **桌面三系统用 Tauri 2.x**：同一套 Rust 壳代码、系统 WebView、安装器；
  不引 Electron（与 Rust 后端重复且体积大）。
- 版本策略：桌面锁 Tauri 2.x 稳定版；鸿蒙 spike 锁 `feat/open-harmony`
  分支的 tauri/wry/tao 提交，不与桌面混用同一份锁文件。
- 壳能力优先用自有 command + `platform-adapter`，不深依赖 Tauri 插件
  （dialog/fs/updater 等在 OHOS 分支的可用性未验证）。
- **鸿蒙是唯一不确定项**，见下。

**Tauri 对鸿蒙的支持现状（2026-11-30 调研）**

- **官方主线不支持**：`tauri-apps/tauri` 的 `dev`（2.13）里
  `tauri-runtime-wry` 只有 Windows / macOS / Linux / Android 等 target
  依赖，没有 OHOS；官方文档的“desktop + mobile”也不含鸿蒙。
- **实验分支存在**：`tauri` / `wry` / `tao` 有 `feat/open-harmony` 分支，
  提供 `cargo tauri ohos init`，WebView 层接 ArkWeb。分支最后一次提交
  是 2026-07-30；相关 PR 仍在往该分支合并（如 #15237），但**没有并入
  主线**；跟踪 issue #7287 从 2023 年开到现在仍未关闭。
- **社区在动**：2026-04 有把 Tauri 接到 OpenHarmony 的工程实践；有实验
  项目用该分支打出未签名 HAP（只测过模拟器），也有鸿蒙 PC 真机跑通的
  记录（tauri 2.8.x / wry 0.55 / tao 0.35）；npm 上有 CLI 的 OHOS 移植
  （`@ohos-ports/tauri-apps-cli-openharmony-arm64`，2.12.4-beta）。
- **结论**：桌面三系统可以正式采用 Tauri；**鸿蒙只能作为受控 spike**，
  不能当成已支持平台写进承诺。分支落后主线、未签名 HAP、插件生态
  （dialog/fs/updater 等）在 OHOS 的可用性都要逐项验证。

来源：[issue #7287](https://github.com/tauri-apps/tauri/issues/7287)、
[feat/open-harmony 分支](https://github.com/tauri-apps/tauri/tree/feat/open-harmony)、
[wry 分支](https://github.com/tauri-apps/wry/tree/feat/open-harmony)、
[OHOS init PR](https://github.com/tauri-apps/tauri/pull/15237)、
[Eclipse 社区实践](https://newsroom.eclipse.org/eclipse-newsletter/2026/april/bridging-ecosystem-divide-bringing-ionic-and-tauri-openharmony)、
[TauriTavern OHOS 说明](https://github.com/darkatse/tauritavern/blob/fff9af0333be97697be2313981699ab0ce35c236/docs/OpenHarmonyDevelopment.md)。

**决定（ADR-010）**

- 桌面三系统：Tauri 2.x，正式采用。
- 鸿蒙：**只用 Tauri OHOS 实验分支**，不再保留 ArkTS 壳。
  `apps/host/ohos` 删除；其宿主服务按下表迁走。
- 所有平台共用同一份 Web UI 与壳契约；Tauri 分支只换宿主，不改 UI。

**宿主服务迁移清单（删 `apps/host/ohos` 的前提）**

| 现有能力（ArkTS 壳）                            | 迁移目标                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------- |
| 素材服务 20114（`rawfile/static/fetched`）      | `packages/assets` + Tauri custom protocol；不再起 HTTP 服务       |
| 项目服务 `ProjectServer.ets`（工作区读写/快照） | Rust 项目服务 + Tauri command；`platform-adapter` 的 desktop 实现 |
| BLE 桥 20113 + C# Scratch Link 20111            | `packages/link-engine`（Rust，见 S5/后续）；协议不变              |
| 权限 `WebPermissionHandler`、外链、下载         | Tauri capabilities + command；`platform-adapter` 统一出口         |
| `web/` 的 webpack 打包                          | `apps/ui` 的 Vite 构建（已完成骨架）                              |
| 签名、`AppScope`、`entry`、hvigor 脚本          | Tauri `gen/ohos` + DevEco 签名配置                                |
| 播放器/导出入口                                 | Tauri 路由 + Rust 导出命令                                        |

**Rust 后端怎么放**

- 页面内运行时：wasm（与平台无关），各平台同一份。
- 宿主能力：原生 `core` 直接链接进 Tauri 宿主（桌面与 OHOS 分支同构），
  用 Tauri command 暴露；经 `platform-adapter` 暴露给 UI。
- **不把每拍 tick 放到桌面 IPC**：延迟与序列化不可接受；tick 留在
  WebView 内的 wasm。

**WebView 差异是主要风险**

- 三个引擎（Chromium / WebKit / WebKitGTK）对 WebGL、WASM、Worker、
  IndexedDB、字体渲染有差异；UI 只用共同子集 + 特性检测。
- CI 矩阵：每平台构建 + 冒烟；视觉回归按引擎分别留基线。
- 第三方扩展 Worker、自由代码、代码编辑器同样按引擎回归。

**打包**

- Web 资源与 wasm 各平台相同；原生库/壳按平台产物；版本握手
  （`protocolVersion`）进壳契约。
- 安装器：msi/msix、dmg（含公证）、AppImage/deb、HAP。

### GUI 门面 `VmFacade`（TS）

GUI 容器（stage / blocks / sprite / costume / sound）现在直接调 `vm`
的 58 个成员。自研运行时**不靠改 GUI** 来落地，而是提供一个门面：

| 组       | 成员（示例）                                                           | 说明                |
| -------- | ---------------------------------------------------------------------- | ------------------- |
| 生命周期 | `start` / `stopAll` / `greenFlag` / `setTurboMode`                     | 驱动核心的拍        |
| 目标     | `editingTarget` / `runtime.targets` / `getTargetById` / `addSprite`    | 增删角色（ID 投影） |
| 编辑     | `refreshWorkspace` / `getBlocksXML` / `setEditingTarget`               | 与积木引擎协作      |
| 资源     | `addCostumeFromLibrary` / `addSound` / `updateSvg` / `updateBitmap`    | 造型与声音          |
| 事件     | `on` / `emit` / `addListener` / `removeListener`                       | `targetsUpdate` 等  |
| 外设     | `scanForPeripheral` / `connectPeripheral` / `getPeripheralIsConnected` | Scratch Link        |
| 扩展     | `extensionManager.loadExtensionURL`                                    | 扩展宿主入口        |

- 58 个成员是**有限、可枚举、可测**的；按组分批实现，每批在真机上
  过一遍对应面板。
- 这是过渡设施：P2 的 chrome 替换推进后，GUI 容器会逐步变成自绘，
  门面随之收窄。
- **不做的事**：不把 `VmFacade` 做成"第二个 scratch-vm"。它只覆盖
  GUI 实际用到的成员，多一个都不加。

### 第三方 JS 扩展：与官方同一套策略

原则：**第三方扩展按 Scratch 官方同一套规则处理**；我们只替换宿主
实现，不改变加载、执行、权限与信任策略。

- **加载入口**：与官方一致——用户从扩展库或 URL 提示显式发起；同一
  ID 重复加载直接拒绝（官方 `isExtensionLoaded` 行为）。
- **执行环境**：**每个扩展一个专用 Web Worker**，`importScripts(url)`；
  暴露的全局与官方一致，只有 `Scratch.ArgumentType` / `BlockType` /
  `TargetType` / `extensions.register`；无 DOM；**网络能力保留**（官方
  Worker 本来就能联网），不加额外沙箱。
- **通信**：异步 dispatch 跨 Worker（块调用 / `getInfo` / `util`）；
  核心不持有 JS 对象；`getInfo()` 是积木视图与代码视图的唯一来源。
- **生命周期**：与官方一致——加载后常驻，没有卸载 API；重载页面或
  应用来重置。
- **信任**：与官方一致，用户显式加载即视为信任；不额外加权限声明或
  警告弹窗（官方没有）。
- **差异只在实现**：宿主由我们实现（不是上游 `extension-worker.js` /
  `extension-manager.js`）；内置扩展 Rust 化。可观察行为对齐官方。

内置扩展（pen / music / 外设类）是另一类：Rust 重写、注册进核心，
不经过 Worker。

### 播放端

- 播放端 = Rust 核心 + Rust 渲染器 + 监视器（Vue UI，Tauri 壳）；不带
  积木编辑器 / 画板 / TS 输出器 / 转译器。
- 现状模板 9.13MiB（上限 10MB，余量很小）。Rust + wasm 预计比
  scratch-vm 小（可裁剪、无 sb2 / 无 cloud / 无 profiler），但要实测
  后才写进预算结论，不预先承诺数字。
- 含代码积木的作品，转译好的 JS 在保存时一并产出，导出时内嵌的就是
  它——播放端不需要转译器。

### 构建、发布与体积

- Cargo 工作区在 `packages/`；`pnpm build:core` / `build:core-wasm` 产出
  原生 `trace` 与 wasm；产物不进 git。
- 双出口 + 全平台 → CI 矩阵：wasm32；原生 `aarch64-unknown-linux-ohos`、
  `x86_64`/`aarch64` 的 Windows / macOS / Linux。鸿蒙的 .so 打包/签名与
  桌面 IPC 壳各自验证。
- 体积预算：wasm 当前 570KB；播放端模板 9.13MiB 已接近上限，wasm 与帧
  解码层要计入，需要重新核算。

### 测试与兼容裁判

- 三层基线：29 个逐拍差分用例、29 份金标准快照、30 个随机种子；
  官方 `scratch-vm` 只在测试环境当裁判，不随产品发布。
- wasm 端到端：二进制帧、点击/按键注入、询问回答、扩展宿主。
- 宿主一致性：wasm 运行时与 Tauri command 的同一操作结果一致（导出/素材等）。

### 迁移与回退

- 功能开关：编辑器/播放器可在官方引擎与自研引擎之间切换。
- 双跑对拍：同一项目跑两套引擎，比对帧（容差：画笔合并、浮点格式）。
- 回退：任一验证门槛不达标，回退官方引擎；自研代码保留为 spike。
- 切换完成后按 D7 登记表注销 `vendor/scratch` 里的对应模块。

### 与官方 Scratch 的长期关系

- 上游代码**只作规格参考**，不合并、不同步（架构 §1.2 既有原则）。
- 兼容性靠三样东西守：兼容矩阵（文件）、差分测试（行为）、视觉回归
  （表现）。
- 上游新增 opcode 或修 bug 时，我方按需跟进；这是自研的固有成本，
  在风险一节明示。
- **自研的直接收益**：新增积木（Tesslo 专属、P4 传感器）不再需要改
  引擎内部代码——在核心注册一个 opcode、在方言表登记一条，积木
  编辑器与代码视图同时获得它。前提是仍守住兼容契约第 5 条：官方
  Scratch 打开时它是灰块，不崩。

## 已定决策

来源一栏：需求 = 维护者提出，建议 = 维护者要求按建议定案。

| 决策                   | 结论                                                                                                                                                                                                        | 来源与理由                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **引擎路线**           | **自研运行引擎，scratch-vm 不再是运行时依赖**                                                                                                                                                               | **需求（11-30）：可以抛弃 scratch 执行栈**                          |
| **兼容底线**           | **.sb3 / project.json、官方 opcode 语义、扩展 ABI、表现语义**                                                                                                                                               | **需求（11-30）：必须兼容官方文件与技术路线**                       |
| **语义实现**           | **原语与 `Cast` 在 Rust 中重写（逐条对照官方语义）**                                                                                                                                                        | **需求（11-30）：全部 Rust；保真靠差分，不靠沿用 JS**               |
| **核心引擎语言与出口** | **Rust；wasm32（WebView 内运行时）+ 原生核心（链接进 Tauri 宿主），原生 CLI 供差分测试**                                                                                                                    | **需求（11-30）：Rust 支持 OHOS；全平台（鸿蒙 + Win/macOS/Linux）** |
| **跨边界数据面**       | **帧级增量，不做逐积木 JS 调用**                                                                                                                                                                            | **建议：避开 wasm 边界开销与调试困难**                              |
| **积木引擎**           | **Rust 重写（`packages/block-engine`）；Vue 只做绘制与输入**                                                                                                                                                | **需求（11-30）：Scratch 模块全部 Rust**                            |
| **执行路径**           | **单路径：编译 + 通用调用形态；不保留解释器兜底**                                                                                                                                                           | **建议：砍掉第二条维护路径；基准改用官方引擎**                      |
| **渲染**               | **Rust 重写（`packages/render`），wasm 经 WebGL / 原生经 GL ES**                                                                                                                                            | **需求（11-30）：Scratch 模块全部 Rust**                            |
| **积木编辑器**         | **Rust 重写（`packages/block-engine`）+ Vue UI**                                                                                                                                                            | **需求（11-30）：Scratch 模块全部 Rust**                            |
| **扩展**               | **内置扩展 Rust 重写；第三方 JS 扩展与官方同一策略（显式加载、每扩展独立 Worker、官方 API 子集、网络保留、无额外沙箱）**                                                                                    | **需求（11-30）：我方模块全部 Rust；第三方按官方规则**              |
| **兼容裁判**           | **官方 scratch-vm（node dist）仅测试环境**                                                                                                                                                                  | **建议：基准比"自己的旧实现"权威**                                  |
| TS 文本                | 是同一 IR 的另一个渲染器，不转译执行                                                                                                                                                                        | 建议：方言部分不必带转译器                                          |
| 包名与目录             | Rust：`core`、`core-wasm`、`render`、`block-engine`、`paint-engine`、`audio-engine`、`assets`（**Cargo 工作区根在 `packages/`**）；TS：`runtime`、`codegen`、`merge`；`vendor/scratch/` 仅迁移参考、R6 删除 | 建议：仓库惯例；11-30：全部 Rust 重写 + `packages` 即 Cargo 目录    |

### 决策记录（ADR）

每条只记一个决策；状态为"提议"的仍待评审，评审后在此改状态。

| #   | 决策                                                                                                     | 状态                                       | 理由                                                            | 推翻条件                                              |
| --- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------- | ----------------------------------------------------- |
| 001 | 引擎语言用 Rust                                                                                          | 已接受（你的指示）                         | Rust 支持 OHOS；wasm 与原生双出口都可行                         | 目标设备上体积/性能/构建不达标                        |
| 002 | 交付形态：wasm + 原生桥双出口，UI 由 Web 技术编写                                                        | **已接受（2026-11-30；11-30 扩为全平台）** | 页面内 tick 走 wasm；文件/导出/后台走原生；单出口都别扭         | 双出口行为漂移无法收敛，或某平台原生桥不可用          |
| 003 | wasm 出口：手写 C ABI + 全量二进制帧                                                                     | 提议                                       | 少一条工具链；帧可回放、可差分                                  | 目标数很大时全量帧内存/带宽不可接受                   |
| 004 | 只跑编译后的执行体                                                                                       | 提议                                       | 每拍不遍历积木图；块 ID 保留给高亮/差分                         | 大型作品启动编译卡顿且无法增量编译                    |
| 005 | 官方 `scratch-vm` 仅作测试裁判                                                                           | 提议                                       | 最权威的兼容基准，不随产品发布                                  | 许可不允许，或官方行为与目标脱节                      |
| 006 | NAPI 绑定（ArkTS 壳时期的历史决策）                                                                      | **已废弃**                                 | 被 ADR-010（只用 Tauri 壳）取代；产品不再走 NAPI                | —                                                     |
| 007 | Scratch 模块全量 Rust 重写，`vendor/scratch` 最终删除                                                    | **已接受（2026-11-30）**                   | 维护者指令：所有 Scratch 模块用 Rust；UI 由 Vue 编写            | 某模块在 Rust 下无法达到行为/性能对等且无替代         |
| 008 | 第三方 JS 扩展与官方同一策略：显式加载、独立 Worker、官方 API 子集、网络保留、无额外沙箱；只替换宿主实现 | **已接受（2026-11-30）**                   | 维护者要求与 Scratch 官方处理规则一致                           | 官方策略本身变化，或 OHOS/ArkWeb 的 Worker 能力不成立 |
| 009 | 全平台：一份 Web UI + 多壳                                                                               | **已接受（2026-11-30）**                   | 业务 UI 不按平台重写；壳只做窗口/权限/文件/生命周期             | ArkWeb 与桌面 WebView 差异大到无法共用 UI             |
| 010 | UI/壳统一用 Tauri：桌面三系统正式采用；鸿蒙用 Tauri-OHOS 实验分支，不再保留 ArkTS 壳                     | **已接受（2026-11-30）**                   | 维护者要求只保留 Tauri 壳；鸿蒙尚无官方支持，实验分支待真机验证 | Tauri-OHOS 在真机上不可用，且无可行补丁               |
| 011 | 前端 UI 用 Vue 3.5 + TypeScript + Vite（Vue 4 发布后再评估）                                             | **已接受（2026-11-30）**                   | 一份 Web UI 跨平台；Vue 3 稳定、生态成熟                        | Vue 4 迁移收益显著且风险可控                          |
| 012 | Tauri-OHOS 验证通过（模拟器），实验分支 + 社区 fork 可用；真机仅完成安装                                 | **验证记录，待真机启动**                   | 构建链需 fork/patch，不能当稳定平台                             | 真机启动/IPC 失败，或上游长期不接收                   |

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

> 2026-11-30。功能侧进度见 [P3-features.md](P3-features.md)。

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

## 验收标准

自研运行引擎：

- [ ] 生产包不含任何 `vendor/scratch` 模块（vm / render / blocks /
      paint / audio / storage / svg-renderer / parser / gui / l10n）；
      `vendor/scratch/` 已删除；`engine-rewrite.md` 有登记
- [ ] 全部语料 + 随机程序：自研运行时与官方 `scratch-vm` **逐拍一致**
      （状态向量全等，拍数上限在 C1 里定义）
- [ ] `.sb3` 兼容矩阵不减项：官方引擎加载 Tesslo 产物、Tesslo 加载
      官方语料，双向通过
- [ ] 九类积木 + pen 扩展在新运行时下行为正确（真机手工清单）
- [ ] 渲染器、积木引擎、画板、音频均为 Rust 实现，且分别达到
      视觉/交互/音频对等
- [ ] 内置扩展全部 Rust 化；第三方 JS 扩展按官方策略可加载（显式
      URL/库、独立 Worker、官方 API 子集），且生产包不含上游扩展加载器
- [ ] 核心是 Rust：`cargo fmt --check`、`cargo clippy -D warnings`、
      `cargo test` 全绿；核心不依赖 JS 运行时
- [ ] wasm32 产物经 `WebAssembly.instantiate` 加载，帧协议版本可校验；
      产物体积入档
- [ ] 舞台视觉回归：关键帧截图与基线在阈值内
- [ ] 帧率不低于现状（同设备、同作品对照）
- [ ] 播放端模板体积不劣于现状（9.13MiB），实测数据入档
- [ ] 前端：`apps/ui`（Vue 3 + TS）覆盖全部面板；组件不直接依赖 Tauri
      API；旧 React UI 在 R6 前删除
- [ ] 全平台：Windows/macOS/Linux 用 Tauri 出正式版；鸿蒙用 Tauri-OHOS
      出 HAP；同一份 Web UI 与 wasm；壳契约版本握手通过
- [ ] **`apps/` 下只有 `ui` 与 `desktop`**；`apps/host` 删除，仓库中
      没有 `apps/host` 的构建/脚本/文档引用
- [ ] 宿主能力对等：素材、项目读写、BLE/Link、权限、导出、播放器均由
      Tauri + Rust 提供
- [ ] 鸿蒙 Tauri HAP 在真机完成安装、启动与 IPC 验证
- [ ] 三引擎（Chromium / WebKit / WebKitGTK）冒烟与视觉回归各自通过

## 风险与备注

- **Rust + wasm 是双构建链。** 仓库从"pnpm 一条链"变成"pnpm + cargo"，
  CI 与本机都得装 Rust 与 `wasm32-unknown-unknown`（本机已装，含
  `aarch64-unknown-linux-ohos`）。代价换来的是核心可跨三壳复用、热路径
  无 GC。团队需要能读 Rust。
- **跨边界调试比纯 JS 难。** wasm 里的 panic 与栈在 JS 侧信息有限；
  缓解：语义测试全部跑原生 CLI（`cargo test` + 差分），wasm 只验通路
  与帧协议，核心对外只暴露少量 ABI，panic 用 `catch_unwind` 转错误码。
- **帧协议是新的兼容面。** 核心与 JS 的帧布局一旦发布就要版本化演进，
  否则播放端与编辑器会错配。协议带版本号，解码侧先校验再读。
- **wasm 内存与对象生命周期。** JS 不持有目标对象、只持有 ID；核心
  负责句柄生命周期，禁止把裸指针存进 JS。所有导出函数都检查边界。
- **数值一致性**：Rust 的 `f64` 与 JS 的 `number` 同为 IEEE754 双精度，
  但 `f32` 使用要克制（坐标与计时全用 `f64`），避免与官方 vm 出现
  末位差异把差分测试搅浑。
- **自研运行时的最大成本是"语义长尾"，不是代码量。** 代码量看得见
  （约 12k 行要写/搬，其中 2.5k 是机械移植）；看不见的是时序细节：
  循环、warp、三种停止、重绘让出、计时类积木、克隆体、自定义积木
  递归、广播并等待……每一条都可能有一处对不上。唯一的防线是差分
  测试：**差分装配必须与调度器骨架同时落地**。
- **没有第二条执行路径兜底。** 原方案保留解释器作回退，本版改为单
  路径。好处是不用永久维护两份语义；代价是自研运行时出 bug 时没有
  "退回旧实现"的开关。缓解：版本内保留"降级到通用调用形态"，并让
  CI 的差分测试成为发布门槛。
- **第三方扩展与官方同策略 = 同样没有进程级隔离**：独立 Worker 只隔离
  DOM 与主线程崩溃，不隔离网络与本地能力；安全边界是"用户显式加载"，
  这一点与官方一致，不额外承诺。
- **积木引擎/数据桥是最容易被低估的一块。** 1,373 行、与编辑器强
  耦合、影子块与 mutation 的边角多。它出问题表现为"编辑器里看着对、
  存下来就变样"，比运行时崩溃更难查。建议 R1 就上回环测试。
- **渲染契约的隐式假设。** 虽然零耦合，但 drawable 生命周期、图层
  顺序、皮肤失效时机都有隐含约定；真机上偶发"画面不刷新"这类问题
  会很难定位。视觉回归基线要在 R4 之前建。
- **扩展的外设路径**依赖 Scratch Link（20111）与 BLE 桥（20113），
  协议现状不动；但扩展宿主换代后，peripheral 会话管理要重新对接。
- **上游只作规格参考 = 自担语义演进。** Scratch 官方新增 opcode 或
  修正行为时，我方按需跟进；这是自研的固有成本，接受。
- **移植代码维持 AGPL**，与仓库许可一致；完全自研模块仍按仓库统一
  许可，不另设。
- **UI 绿地重写**：Vue 3 不继承 scratch-gui 的 React 组件，所有面板与
  交互要重做；只能复用设计令牌与交互规格。工作量按面板拆，先舞台/
  积木/角色，再造型/声音/代码视图。
- **Tauri 的鸿蒙支持不在主线**：`feat/open-harmony` 分支落后、未签名
  HAP、插件生态未验证；只能当 spike，不能写进对外承诺。桌面三系统
  不受影响。
- **跨平台 WebView 差异**：WebView2 / WKWebView / WebKitGTK 对 WebGL、
  WASM、Worker、字体与输入行为不一致；共用 UI 的前提是只用共同子集并
  按引擎跑视觉回归。
- **壳契约漂移**：鸿蒙 ArkTS 与桌面 IPC 两套实现容易长歪；契约版本化 +
  每平台冒烟测试是防线。
- **渲染器重写是图形学工作量**：drawable/skin/特效/画笔之外，字体、
  SVG 栅格化、着色器与纹理生命周期都要对等；GPU 路径分 wasm-WebGL 与
  原生 GL 两条，需各自回归。
- **积木引擎重写是交互工作量**：布局、吸附、折叠、拖拽、影子块、
  右键菜单、撤销栈都要重做；ArkTS/ArkWeb 只做呈现，交互状态机在 Rust。
- **画板与音频的长尾**：位图/矢量工具、编解码与音效调度，行为对等
  比 API 对等难；需要逐工具回归与真机音频测试。

## 后续清单

明确不在 P3 引擎侧做、日后按价值再捡的：

- 渲染器自研（架构 §13.1 的 T3），边界已由帧增量与渲染适配层预留。
- 把运行循环放到原生 `.so`（本方案只保留原生 CLI 与将来的重计算模块）。
- wasm SIMD / 多线程：等真实性能瓶颈出现再评估。
- 积木编辑器 / 画板自研（同 T3）。

## 开工前仍待定

- **差分测试的验收刻度**："逐拍一致"要落到可执行的判定——拍数上限、
  状态向量的字段清单、浮点容差（建议：位置与大小取容差，其余全等）。
  定完写进验收标准。
- **首发扩展清单**：pen / music 必做；video sensing / text2speech /
  translate 视真机条件；外设类按设备能力。R5 前定。
- **帧协议的字段与版本策略**：R4 前定。先给"目标状态 + 监视器 + 发光 +
  扩展请求"四段，版本号放在头部，字段只增不删。
