# P3 进度与待办（滚动更新）

> **归档说明**：本文件是 P3 执行期的进度与待办快照（更新至 2026-12-01），
> 只作追溯用，不代表当前状态。现行文档见 [架构](../architecture.md)、
> [引擎架构](../architecture-engine.md) 与 [构建与打包](../build.md)。

> 详细设计与验收口径见 [引擎架构](../architecture-engine.md)。本文件只记录“现在到哪了、
> 下一步做什么”，避免长文档里翻找。

## 已完成（按主题）

- **引擎**：144/146 opcode；仅缺像素级碰到颜色
  （`sensing_touchingcolor` / `sensing_coloristouchingcolor`）。
  含 Scratch 2 遗留控制、计数器、全局变量报告器修复、`[12, 名字, ID]` 输入。
- **积木编辑器**：Rust 布局 → wasm 显示列表 → Vue SVG；调色板分类
  （运动/外观/事件/控制/声音/变量/侦测/运算）；拖动整段脚本、末尾/嘴部
  吸附、中间插入；选中删除/拆出、50 步撤销；变量新建与读写积木；
  声音菜单影子块；槽位编辑（±1/±10、菜单下拉）；报告器嵌套与参数编辑。
- **项目与素材**：Rust 项目库（create/read/save/rename/duplicate/delete/
  favorite/assets/snapshots）；`.sb3` 导出到项目 `exports/`；精选素材库
  12 角色/8 背景/8 造型；添加角色/背景/造型并写回项目。
- **渲染**：Canvas2D 后端；WebGL 后端（桌面可用，纹理/变换/亮度/画笔
  纹理/气泡叠层）；WebGL 不可用自动回退并在工具栏显示后端。
- **宿主**：Tauri + 鸿蒙模拟器跑通；`apps/`（Tauri 应用根，Rust 壳在
  `apps/src`，鸿蒙宿主工程 `apps/ohos`）；
  HAP 构建脚本、签名、安装流程固化。

## 模拟器验证（截至 2026-12-01）

- 作品库：新建/打开/保存/重启持久化；添加角色/背景；导出 `.sb3`；变量与
  槽位编辑持久化；吸附插入/删除/撤销；控制分类（含遗留积木与计数器）可见。
- 渲染：ArkWeb 上 `webgl`/`webgl2` 均创建失败，回退 `canvas2d`，功能正常。
- 常用命令：
    ```bash
    export OHOS_NDK_HOME=<sdk>/default/openharmony
    pnpm build:ui
    pnpm build:ohos
    hdc -t 127.0.0.1:5555 install -r apps/ohos/entry/build/default/outputs/default/entry-default-signed.hap
    hdc -t 127.0.0.1:5555 shell aa force-stop com.tesslo.desktop
    hdc -t 127.0.0.1:5555 shell aa start -b com.tesslo.desktop -a EntryAbility
    ```

## 待办（优先级从高到低）

1. **像素级碰到颜色**：ArkWeb 无 WebGL，需 Canvas2D `getImageData` 路径
   或原生 GL；先做“角色 vs 舞台背景颜色”的最小闭环。
2. **S3 画板**：Rust 画笔工具模型 + Vue 画板/造型编辑器，接项目造型写回。
3. **S4 Rust 音频**：解码/音效/混音进 `packages/audio-engine`，页面只输出 PCM。
4. **S5 素材格式/SVG 栅格化**：Rust SVG → RGBA，减少 WebView 渲染差异。
5. **S6 独立播放器导出**：复用 wasm 核心 + Canvas 渲染，导出 HTML/包。
6. **D1 收尾**：完整素材库按需浏览（当前只内嵌精选 2.4MB）。
7. **D3 BLE/Link**：`packages/link-engine` 替换 20113/20111。
8. **D5/D6**：删除 `apps/host/ohos` 与全部引用，`apps/` 只留 `ui` + `desktop`。
9. **R6**：生产包去 `vendor/scratch` 并注销登记。

## 已知风险

- 触摸小目标命中不稳定：已给“选中积木后的槽位大按钮”，拖拽目标仍需
  更精确的触摸映射/更大吸附区。
- WebGL 仅在桌面验证；OHOS 真机/模拟器均未启用，像素缓冲方案需绕开。
- 所有编辑仍是“重载式”刷新（改属性/积木后重建运行时），正式版应做 patch ABI。
