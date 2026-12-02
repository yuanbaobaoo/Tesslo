# UI 对标过程记录（2026-12，归档）

> 本文件是**归档记录**，只作追溯用，不描述当前状态。
> 覆盖时间段：2026-12-01 起。内容原文搬移自现行清单，其中的代码路径
> 按记录当时的仓库书写，可能与当前仓库不一致；截图路径按归档位置改为
> `../plans/assets/`，其余为原文。
> 现行的 Scratch 3 界面复刻清单见
> [../plans/UI-scratch-parity.md](../plans/UI-scratch-parity.md)。

## 本轮修复的真机问题（2026-12-01）

- **询问并等待提交**（真机复验：问题 → 注入“小明” → 气泡显示“小明”）：
    - 空回答 `tesslo_alloc(0)` 返回空指针被当作失败 → 空串也唤醒线程
      （`packages/runtime/src/wasm/session.ts`）。
    - `looks_sayforsecs` / `looks_thinkforsecs` 官方输入名是 `TEXT`，引擎只读
      `MESSAGE` 导致气泡显示 0 → 编译器优先 `TEXT`、回退 `MESSAGE`。
    - 编辑器气泡覆盖画布缺定位规则被裁掉 → `.scratch-stage .stage-panel__overlay`。
- **兼容性**：编辑器产出侧（调色板 / `packages/blocks` 布局 / 槽位标签）改为官方
  `TEXT`，导出 `.sb3` 在官方 Scratch 里“说 … 秒”不再丢文本；布局与编译器对旧
  工程的 `MESSAGE` 回退。
- **菜单项点不到**：全局 `pointerdown` 先把 `v-if` 弹层卸载 → 菜单内部按下不关，
  菜单项各自显式关闭；顺带修好“再点触发按钮无法关闭”。
- **真机事实**：渲染后端为 **webgl**（模拟器只能 canvas2d）；文本注入
  `uitest uiInput inputText <x> <y> <text>` + `keyEvent 2054`（Enter）；Esc 用
  `keyEvent 2070`。
- **“重复执行”形状**：`control_forever` 改为 `Shape::COpen`，不再产出全宽底栏和
  尾部连接点（Scratch 里 forever 没有 `nextStatement`）；显示列表新增元素种类
  `c-open-foot`（ABI kind 5，已重建 wasm）。此前所有 C 形块都带底栏，右侧那段
  “重复执行”的底栏伸到块右边，看起来像 C 形画错。
- **新建作品模板**：示例 `project.json` 两段脚本改为并排（`hat` 0,0；`hatSound`
  300,0，对齐原型）。此前第二段在 y=200 紧贴第一段，第一段加一块积木就压进
  “重复执行”的嘴里。只影响新建作品与全新播种，设备上已有的作品坐标不变。

![浏览器：重复执行无底栏，两段脚本并排](../plans/assets/ui-scratch-forever-2026-12-01.png)
![真机：同上](../plans/assets/ui-scratch-forever-device-2026-12-01.jpg)

![真机：询问回答后气泡](../plans/assets/ui-scratch-ask-answer-device-2026-12-01.jpg)
