# P2：触屏交互

> 优先级 2 · 规模 S–M · 前置：无（P1 已交付，2026-11-24） · 可与任何迭代并行
> · 2026-11-24 重锚定：原"现状与锚点"与"技术设计"是按旧版引擎写的，
>   已按仓库现有代码重写；下列读码结论尚未经真机验证

## 目标

把鼠标优先的编辑器改造为平板优先：**单指（不接鼠标）完成
"拖积木 → 插入 → 改参数 → 运行"全部核心操作**，体验流畅到儿童
能独立上手。

## 现状与锚点（2026-11-24 按代码核对）

- 目标设备 tablet / 2in1
  （`apps/host/ohos/entry/src/main/module.json5` 的 `deviceTypes`）。
- **引擎是新一代，不是 Blockly fork**：`scratch-blocks` 2.1.19 是
  TypeScript 库，依赖 `blockly` ^12.4.1（实装 12.5.1）；gui / vm /
  render 为 13.7.4-svg（`packages/engine/scratch/*/package.json`）。
- **长按菜单已内置**：Blockly 对触摸 / 笔的按下在 750ms 后弹出上下文
  菜单（`Blockly.Touch.longStart` → `handleRightClick`）。积木菜单含
  复制 / 删除 / 添加注释；工作区空白处的菜单含撤销 / 重做。
- **捏合缩放已开启**：gui 的工作区默认项里 `zoom.pinch: true`、
  `zoom.wheel: true`、`move.wheel: true`
  （`scratch-gui/src/containers/blocks.jsx` 的 `Blocks.defaultOptions`）。
- **命中阈值不是工作区选项**：写死在 `scratch-blocks/src/index.ts` 的
  `inject()`，每次注入都覆盖全局 `Blockly.config`——`dragRadius = 3`
  （Blockly 默认 5；指针位移超过该像素数即开始拖拽。flyout 内用的是
  另一项 `flyoutDragRadius`，未被覆盖）、`snapRadius = 48`、
  `connectingSnapRadius = 68`、`currentConnectionPreference = 20`、
  `bumpDelay = 0`。调参必须改引擎源码。
- **撤销 / 重做没有可见入口**：引擎菜单栏的 Edit 菜单只有"恢复已删除
  项"和 Turbo 模式，本就不含撤销 / 重做；P1 又用 `menuBarHidden`
  隐藏了整个菜单栏，`WorkbenchNav` 只有 设置 / 保存 / 导出 / 关于。
  触屏下唯一的入口是长按工作区空白处 → 菜单里的撤销 / 重做。撤销栈
  按角色隔离，切换角色时清空
  （`scratch-gui/src/containers/blocks.jsx` 的 `onWorkspaceUpdate`）。
  引擎主出口未暴露撤销 / 重做能力，产品层目前无法主动触发。
- **P1 隐藏菜单栏的副作用**：Turbo 模式开关与"恢复刚删除的角色 /
  造型 / 声音"均不可达——二者的唯一入口在被隐藏的 Edit 菜单
  （`scratch-gui/src/components/menu-bar/menu-bar.jsx`）。
- 其他触摸相关现状：工作区 `touch-action: none`
  （`scratch-blocks/src/css.ts`）；触摸设备上滚动条加粗为 14px；
  palette（flyout）在 scratch-blocks 源码中未见触摸动量滚动实现。

## 技术设计

改动分两层：产品层 UI，以及引擎嵌入面的扩充（绞杀者原则：引擎内只
做嵌入面扩充，并登记 `docs/engine-rewrite.md`）。

1. **`TESSLO_TOUCH` 开关**：所有改动挂在同一个行为开关后，独立模块、
   可整体摘除。原方案用它来"控制与上游的 diff"——架构 v4 起已无上游
   同步管道，这个理由不再成立；开关只为"可摘除性"验收与同一构建上的
   前 / 后对照而保留。建议做成产品层运行时开关（经 `EditorPane`
   透传到引擎；关闭时不传任何触屏参数，引擎保持默认行为），而非
   编译期常量——后者没法在同一份构建上复测摸底指标。
2. **撤销 / 重做悬浮按钮**（提到首位：它是功能缺口，不只是可达性
   优化）：gui 层右下角悬浮组，目标 ≥ 48px。现有令牌
   `--t-touch-target` 是 2.5rem / 40px 的栏内紧凑尺寸
   （`packages/app/src/ui/tokens.css`），悬浮组需另加令牌。引擎主出口
   补一个撤销 / 重做入口与可用态（可用态取自工作区 undo 栈长度），
   登记 `engine-rewrite.md`。
3. **命中与拖拽阈值调参**：`scratch-blocks` 的 `inject()` 增加可覆盖
   入口（默认值不变），gui 经嵌入面透传。`Blockly.config` 是全局量，
   所有工作区一并生效。仍是"先调参后改码"，但不是纯配置——属引擎
   改动，逐项真机验证。
4. **双指平移 / 捏合缩放**：捏合已内置，先验证；双指平移是否与单指
   拖积木 / 拖空白滚动冲突，真机结论出来后再决定补不补。
5. **长按上下文菜单**：已内置（750ms），先验证手感。750ms 是 Blockly
   常量，如需缩短则在 `scratch-blocks` 层覆盖 `Touch.longStart`。
   scratch-blocks 未给积木设置 `helpUrl`，菜单里不会有"帮助"项，是否
   补做由验证结论定。
6. **palette 触摸滚动**：动量滚动 + 分区吸顶，验证后缺失再补。

后续滚动清单（不单列迭代，按价值逐项捡起）：磁性吸附预览增强、
拖到角落删除区、参数专用软键盘（数字/角度/颜色）、积木多选手势、
舞台手势（双击绿旗全屏）、压感笔（2in1）、Turbo 模式与"恢复已删除
项"的触屏入口。

## 任务拆解

- [ ] 真机摸底：录屏 10 个核心操作，产出痛点清单与量化基线
      （误触次数 / 完成时长），改造前后对照；同时逐项核对上文读码
      结论——长按菜单、捏合、双指平移、`dragRadius = 3` 的手感、
      ArkWeb 把触摸派发成哪种指针事件
- [ ] `TESSLO_TOUCH` 开关骨架（产品层透传 + 引擎嵌入面入口）
- [ ] 撤销 / 重做悬浮按钮（引擎主出口补入口；Turbo 模式与"恢复已
      删除项"的入口一并评估）
- [ ] 命中与拖拽阈值调参（引擎改动：`inject()` 可覆盖 + 透传；登记
      `engine-rewrite.md`，跑兼容回归，逐项真机验证）
- [ ] 双指平移 / 捏合缩放真机验证（已内置，缺失再补）
- [ ] 长按上下文菜单真机验证（已内置，750ms；必要时缩短）
- [ ] palette 动量滚动（验证后缺失再补）
- [ ] 儿童可用性测试：5 名真实用户 15 分钟独立完成 3 积木程序
- [ ] 摸底指标复测，量化改进写入本文件

## 验收标准

- [ ] 单指完成核心流程全程不碰鼠标，无明显误触
- [ ] 撤销 / 重做有可见入口，单指可达
- [ ] 5 名儿童 15 分钟内独立完成一个 3 积木程序（观察记录存档）
- [ ] 关闭 `TESSLO_TOUCH` 后行为与现状一致（可摘除性）

## 风险与备注

- 手感是迭代出来的：每项改动必须真机验证，"能点"不算完成
- 长按菜单依赖 ArkWeb 把触摸派发为 `pointerType: "touch"`；若被派发
  成鼠标事件，长按菜单不会出现——摸底时首先确认这一点
- 引擎改动（阈值入口、撤销入口）没有触摸行为的自动化回归：兼容回归
  目前只覆盖格式往返与加载，以真机清单为准
- 与 P3 双视图共用面板 / 软键盘类 UI 基建，也共用"引擎嵌入面扩充 +
  登记"的改法（E6 / E7 先例）

## 开工前待定

- 开关形态：运行时开关（建议）还是编译期常量
- 面板 / 悬浮 UI 基建放哪：现状在 `packages/app/src/ui/`（tokens.css、
  dialog、toast、icons），编码规范要求所有自研 UI 用它的令牌；架构
  文档写的是 `packages/ui`（tesslo-ui，eslint 已预留且不允许依赖任何
  内部包）。建议先留在 `packages/app/src/ui`。P3 面板是同一个问题，
  两边定一次
